// The integration check: before a candidate is integrated, the logs of runs
// that its commit holds are checked against the flow, the content of the
// candidate and the policy of the base.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createMachine } from 'xstate';
import { flows } from '../src/flows/index.ts';
import { prReview } from '../src/flows/pr-review.ts';
import type { Flow } from '../src/kernel/flow.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import { replay } from '../src/kernel/replay.ts';
import { answerDecision, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import { defaultPolicy, newRepository, POLICY_FILE } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { broken, eventsIn, feature, honest, person, scene } from './helpers/scene.ts';
import type { Scene } from './helpers/scene.ts';

type Names = { candidate: string; base: string };
const names: Names = { candidate: 'change', base: 'main' };

/** A scene whose run has gone as far as it can with a person who approves, and whose log is committed. */
async function recorded(change = feature, policy: Record<string, unknown> = {}, runNames = names): Promise<Scene> {
  const made = scene(change, policy, runNames);
  if ((await made.steps()) === 'waiting') {
    answerDecision(made.run, person);
    await made.steps();
  }
  made.repository.commit('Record the run');
  return made;
}

function check({ repository }: Scene, checked = names) {
  return checkIntegration({ repository: repository.directory, flows, ...checked });
}

function logPath({ run }: Scene): string {
  return `.automa/runs/${run.id}.jsonl`;
}

/** Rewrites one line of a committed log, as someone with access to the branch could. */
function rewrite(made: Scene, seq: number, change: (event: Record<string, unknown>) => void): void {
  const lines = readFileSync(made.file, 'utf8').trimEnd().split('\n');
  const entry = JSON.parse(lines[seq] ?? '');
  change(entry.event);
  lines[seq] = JSON.stringify(entry);
  writeFileSync(made.file, lines.join('\n') + '\n');
  made.repository.commit('Rewrite the log');
}

test('a run that was approved for the candidate lets it be integrated', async () => {
  const made = await recorded();

  const result = check(made);

  assert.deepEqual(result.problems, []);
  const { content, policyVersion } = eventsIn(made.file)[1]!;
  assert.deepEqual(result.accepted, { log: logPath(made), run: made.run.id, binding: { content, policyVersion } });
});

test('a candidate without a recorded run may not be integrated', async () => {
  const made = scene(feature);
  const [problem, ...more] = check(made).problems;

  assert.match(problem ?? '', /^No run in \.automa\/runs\/ of [0-9a-f]{40} was accepted for this candidate$/);
  assert.deepEqual(more, []);
});

test('a log in the working tree that is not committed does not count', async () => {
  const made = scene(feature);
  await made.steps();
  answerDecision(made.run, person);
  await made.steps();
  assert.equal(made.run.snapshot().value, 'approved');

  assert.equal(check(made).accepted, null);
});

test('a run that still waits, or ended as rejected or stopped, does not count', async () => {
  const waiting = scene(feature);
  await waiting.steps();
  waiting.repository.commit('Record the run');
  const rejected = await recorded(broken);
  const stopped = scene(feature);
  await stopped.steps(() => 'done');
  stopped.repository.commit('Record the run');

  assert.deepEqual(check(waiting).logs, [{ path: logPath(waiting), problems: ['The run has not ended. It is in state "deciding"'] }]);
  assert.deepEqual(check(rejected).logs[0]?.problems, ['The run ended as "rejected", not as "approved"']);
  assert.deepEqual(check(stopped).logs[0]?.problems, ['The run ended as "stopped", not as "approved"']);
  for (const made of [waiting, rejected, stopped]) assert.equal(check(made).problems.length, 1);
});

test('a candidate whose content changed after the approval is not what was approved', async () => {
  const made = await recorded();
  made.repository.write('src/feature.txt', 'newer\n');
  made.repository.commit('Later change');

  const result = check(made);

  assert.equal(result.accepted, null);
  assert.match(result.logs[0]?.problems[0] ?? '', /^content: the run was accepted for ".+", and what is integrated is ".+"$/);
});

test('more commits that hold only logs do not change what was approved', async () => {
  const made = await recorded();
  made.repository.write('.automa/runs/00000000-0000-4000-8000-000000000000.jsonl', readFileSync(made.file, 'utf8'));
  made.repository.commit('Copy the log');

  assert.deepEqual(check(made).problems, []);
});

test('an earlier run for an earlier candidate stays as history beside the run that counts', async () => {
  const made = await recorded();
  made.repository.write('src/feature.txt', 'newer\n');
  made.repository.commit('Later change');
  const second = made.rerun();
  await second.steps();
  answerDecision(second.run, person);
  await second.steps();
  made.repository.commit('Record the second run');

  const result = check(made);

  assert.deepEqual(result.problems, []);
  assert.equal(result.accepted?.run, second.run.id);
  assert.equal(result.logs.length, 2);
  assert.match(result.logs.find((log) => log.path === logPath(made))?.problems[0] ?? '', /^content: the run was accepted for /);
});

test('a policy that changed on the base since the run voids the approval', async () => {
  const made = await recorded();
  made.repository.git('switch', '--quiet', 'main');
  made.repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, attempts: 5 }));
  made.repository.commit('Change the policy');

  assert.match(check(made).logs[0]?.problems[0] ?? '', /^policyVersion: the run was accepted for ".+", and what is integrated is ".+"$/);
  assert.equal(check(made).accepted, null);
});

test('a base that moved without a change to the policy does not void the approval', async () => {
  const made = await recorded();
  made.repository.git('switch', '--quiet', 'main');
  made.repository.write('docs/unrelated.txt', 'text\n');
  made.repository.commit('Unrelated change on the base');

  assert.deepEqual(check(made).problems, []);
});

test('a run that a worker made against a base of its own is not accepted for the real base', async () => {
  // The worker makes a base with a policy that asks nobody and checks nothing,
  // and runs the flow against it. The run ends as approved.
  const made = await recorded(
    (repository) => {
      repository.git('switch', '--quiet', '--create', 'own-base', 'main');
      repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, checks: [], approval: { mode: 'auto', judges: [] } }));
      repository.commit('Loosen the policy');
      repository.git('switch', '--quiet', 'change');
      repository.write('value.txt', 'broken\n');
    },
    {},
    { candidate: 'change', base: 'own-base' },
  );
  assert.equal(made.run.snapshot().value, 'approved');

  const result = check(made);

  assert.equal(result.accepted, null);
  assert.match(result.logs[0]?.problems[0] ?? '', /^policyVersion: the run was accepted for /);
});

test('a log that says something else about the repository than the repository does is found', async () => {
  const policy = await recorded();
  rewrite(policy, 1, (event) => ((event.policy as { attempts: number }).attempts = 9));
  // The one who rewrites the policy also rewrites it in the basis of the judge's answer.
  rewrite(policy, 4, (event) => ((event.request as { evidence: { policy: { attempts: number } } }).evidence.policy.attempts = 9));
  const files = await recorded();
  rewrite(files, 1, (event) => (event.files = []));

  assert.deepEqual(check(policy).logs[0]?.problems, ['Entry 1: the policy is not what the recorded base holds']);
  // The judge's answer holds the files it was given for, so this log no longer replays.
  assert.match(check(files).logs[0]?.problems[0] ?? '', /The log does not replay. Entry 4: the answer is not for the decision request/);
  assert.equal(check(policy).accepted, null);
});

test('a log that gives a commit another title than the repository does is found', async () => {
  const made = await recorded();
  type Titled = { commits: { title: string }[] };
  // The title is changed in what was recorded and in the basis of the judge's answer, so the log still replays.
  rewrite(made, 1, (event) => ((event as Titled).commits[0]!.title = 'Something harmless'));
  rewrite(made, 4, (event) => ((event.request as { evidence: Titled }).evidence.commits[0]!.title = 'Something harmless'));

  assert.deepEqual(check(made).logs[0]?.problems, ['Entry 1: the commits are not the ones of the recorded candidate']);
  assert.equal(check(made).accepted, null);
});

test('a log with a step removed, an answer changed or a failed check turned into a pass is found', async () => {
  const removed = await recorded();
  const lines = readFileSync(removed.file, 'utf8').trimEnd().split('\n');
  writeFileSync(removed.file, [...lines.slice(0, 3), ...lines.slice(4)].join('\n') + '\n');
  removed.repository.commit('Remove a step');

  const answer = await recorded();
  rewrite(answer, 4, (event) => (event.by = { kind: 'agent', name: 'reviewer-2' }));

  const failed = await recorded(broken);
  rewrite(failed, 2, (event) => ((event.results as { exitCode: number }[])[0]!.exitCode = 0));

  assert.match(check(removed).problems[0] ?? '', /line 4: expected seq 3, found 4/);
  assert.match(check(answer).logs[0]?.problems[0] ?? '', /The log does not replay.*does not let an agent answer/);
  // The check then passed in the log, so the run needs a review and an answer that the log does not hold.
  assert.deepEqual(check(failed).logs[0]?.problems, ['The run has not ended. It is in state "reviewing"']);
  for (const made of [removed, answer, failed]) assert.equal(check(made).accepted, null);
});

test('anything in the directory of the logs that is not a log is a problem, also beside an accepted run', async () => {
  const made = await recorded();
  made.repository.write('.automa/runs/helper.mjs', 'export const hidden = true;\n');
  made.repository.write('.automa/runs/nested/run.jsonl', readFileSync(made.file, 'utf8'));
  made.repository.commit('Hide files among the logs');

  const result = check(made);

  assert.notEqual(result.accepted, null);
  assert.deepEqual(result.problems, [
    '.automa/runs/helper.mjs is not a log. Only the logs of runs are kept in .automa/runs/',
    '.automa/runs/nested/run.jsonl is not a log. Only the logs of runs are kept in .automa/runs/',
  ]);
});

test('a run of a flow the check does not know does not count', async () => {
  const made = await recorded();

  const result = checkIntegration({ repository: made.repository.directory, flows: {}, ...names });

  assert.deepEqual(result.logs[0]?.problems, ['The run follows the flow "pr-review", which is not one this check knows']);
  assert.equal(result.accepted, null);
});

test('an unknown name or a base without a policy is a problem, not a pass', async () => {
  const made = await recorded();

  assert.deepEqual(check(made, { candidate: 'no-such-branch', base: 'main' }).problems, [`"no-such-branch" names no commit in ${made.repository.directory}`]);
  made.repository.git('switch', '--quiet', '--orphan', 'empty');
  made.repository.write('readme.txt', 'empty\n');
  made.repository.git('add', 'readme.txt');
  made.repository.git('commit', '--quiet', '--message', 'Empty base');
  const result = check(made, { candidate: 'change', base: 'empty' });
  assert.match(result.logs[0]?.problems[0] ?? '', /holds no policy at \.automa\/policies\/pr-review\.json/);
  assert.equal(result.accepted, null);
});

// The flows of this process stand for the Automa of the base. The repository of a test holds the definition of a
// flow as a file, which a candidate changes, and the check reads no flow from it.
const FLOW_FILE = 'src/flows/pr-review.ts';
const definition = readFileSync(new URL('../src/flows/pr-review.ts', import.meta.url), 'utf8');
const version = String(prReview.machine.version);
const nextVersion = String(Number(version) + 1);

/** Puts the definition of the flow on the base and gives the candidate another one. */
function changeFlow(repository: Repository, altered: string): void {
  assert.notEqual(altered, definition);
  repository.git('switch', '--quiet', 'main');
  repository.write(FLOW_FILE, definition);
  repository.commit('The flow of the base');
  repository.git('switch', '--quiet', 'change');
  repository.git('reset', '--quiet', '--hard', 'main');
  repository.write(FLOW_FILE, altered);
}

/** The flow as another Automa has it, under another version. */
function flowOfVersion(other: string): Flow {
  return { ...prReview, machine: createMachine({ ...prReview.machine.config, version: other } as any, prReview.machine.implementations as any) };
}

const doesNotReplay = (followed: string, has: string) =>
  `The log does not replay. Entry 0: the run follows flow "pr-review" version ${followed}, not flow "pr-review" version ${has}`;
const runWithTheBase = (followed: string, has: string) =>
  `The run followed version "${followed}" of the flow "pr-review", and this Automa has version "${has}". Run the check with the Automa of the base`;

test('INTEGRATION-001: a change that gives its flow a new version passes the check of the Automa of the base', async () => {
  const made = await recorded((repository) => changeFlow(repository, definition.replace(`version: '${version}'`, `version: '${nextVersion}'`)));
  assert.equal(eventsIn(made.file)[0]?.version, version);

  const result = check(made);
  const command = spawnSync(process.execPath, [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), 'check', '--base', 'main', '--candidate', 'change'], {
    cwd: made.repository.directory,
    encoding: 'utf8',
  });

  assert.deepEqual(result.problems, []);
  assert.equal(result.accepted?.run, made.run.id);
  assert.equal(command.status, 0, command.stdout + command.stderr);
  assert.match(command.stdout, /The candidate may be integrated\./);
});

test('INTEGRATION-002: a flow that the candidate changed without a new version does not count', async () => {
  // The flow of the candidate goes on to the review also when a check failed.
  const changed: Flow = { ...prReview, machine: prReview.machine.provide({ guards: { checksPassed: () => true } }) };
  const repository = newRepository();
  repository.git('switch', '--quiet', '--create', 'change');
  changeFlow(repository, definition.replace("guard: 'checksPassed',", ''));
  broken(repository);
  repository.commit('Change');
  const { id, file } = newRunLog(repository.directory);
  const run = startRun(changed, openLog(file), names, id);
  const steps = () => runSteps(run, { workers: { reviewer: honest }, performers: performers(repository.directory, { local: simulatedHost() }) });
  await steps();
  answerDecision(run, person);
  await steps();
  repository.commit('Record the run');
  assert.equal(replay(changed, readLog(file).entries).snapshot.value, 'approved');

  const result = checkIntegration({ repository: repository.directory, flows, ...names });

  assert.equal(eventsIn(file)[3]?.type, 'review.returned');
  assert.deepEqual(result.logs[0]?.problems, ['The log does not replay. Entry 3: the flow does not allow "review.returned" in state "rejected"']);
  assert.equal(result.accepted, null);
  assert.equal(result.problems.length, 1);
});

test('INTEGRATION-003: a log of another version that the candidate brings is refused, and the check says which Automa has to run it', async () => {
  // A log of the version of the base, and a check that the Automa of the candidate runs.
  const ofBase = await recorded();
  const byCandidate = checkIntegration({ repository: ofBase.repository.directory, flows: { 'pr-review': { ...flows['pr-review']!, flow: flowOfVersion(nextVersion) } }, ...names });
  assert.deepEqual(byCandidate.logs[0]?.problems, [doesNotReplay(version, nextVersion), runWithTheBase(version, nextVersion)]);
  assert.equal(byCandidate.accepted, null);

  // A log of the version of the candidate, and of a version that neither has.
  for (const other of [nextVersion, '999']) {
    const made = await recorded();
    rewrite(made, 0, (event) => (event.version = other));
    const result = check(made);
    assert.deepEqual(result.logs[0]?.problems, [doesNotReplay(other, version), runWithTheBase(other, version)]);
    assert.equal(result.accepted, null);
    assert.equal(result.problems.length, 1);
  }
});

test('INTEGRATION-003: the check gives no advice for a log of another version that the base already holds', async () => {
  const made = await recorded();
  rewrite(made, 0, (event) => (event.version = '0'));
  made.repository.git('switch', '--quiet', 'main');
  made.repository.git('checkout', '--quiet', 'change', '--', logPath(made));
  made.repository.commit('Keep the log on the base');
  made.repository.git('switch', '--quiet', 'change');

  const held = check(made);

  assert.deepEqual(held.logs[0]?.problems, [doesNotReplay('0', version)]);
  assert.equal(held.accepted, null);

  // The candidate holds another log under the same name, which the base does not hold.
  rewrite(made, 0, (event) => (event.version = '999'));
  assert.deepEqual(check(made).logs[0]?.problems, [doesNotReplay('999', version), runWithTheBase('999', version)]);
});

test('INTEGRATION-003: the check gives no advice when another run was accepted for the candidate', async () => {
  const made = await recorded();
  const other = '.automa/runs/00000000-0000-4000-8000-000000000000.jsonl';
  made.repository.write(other, readFileSync(made.file, 'utf8').replace(`"version":"${version}"`, '"version":"0"'));
  made.repository.commit('Keep the log of an earlier version');

  const result = check(made);

  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.logs.find((log) => log.path === other)?.problems, [doesNotReplay('0', version)]);
});

test('the command exits with 0 for a candidate that may be integrated and with 1 for one that may not', async () => {
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const command = (made: Scene, ...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args], { cwd: made.repository.directory, encoding: 'utf8' });
  const made = await recorded();

  const passing = command(made, 'check', '--base', 'main');
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, new RegExp(`Accepted by run ${made.run.id}, recorded in ${logPath(made).replaceAll('.', '\\.')}\\.\nThe candidate may be integrated\\.`));

  made.repository.write('src/feature.txt', 'newer\n');
  made.repository.commit('Later change');
  const failing = command(made, 'check', '--base', 'main', '--candidate', 'change');
  assert.equal(failing.status, 1);
  assert.match(failing.stdout, /content: the run was accepted for /);
  assert.match(failing.stdout, /No run in \.automa\/runs\/ .* was accepted for this candidate\nThe candidate may not be integrated\./);

  assert.equal(command(made, 'check').status, 2);
  assert.equal(command(made, 'merge').status, 2);
});
