// The integration check: before a candidate is integrated, the log of its run
// is checked against the flow, the candidate and the policy of the base.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { POLICY_PATH, prReview } from '../src/flows/pr-review.ts';
import { answerDecision } from '../src/kernel/run.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { defaultPolicy, POLICY_FILE } from './helpers/repository.ts';
import { broken, eventsIn, feature, person, scene } from './helpers/scene.ts';
import type { Scene } from './helpers/scene.ts';

/** A scene whose run a person has approved. */
async function approved(change = feature, policy: Record<string, unknown> = {}, names = { candidate: 'change', base: 'main' }): Promise<Scene> {
  const made = scene(change, policy, names);
  if ((await made.steps()) === 'waiting') {
    answerDecision(made.run, person);
    await made.steps();
  }
  return made;
}

function check({ repository, file }: Scene, names = { candidate: 'change', base: 'main' }) {
  return checkIntegration({ repository: repository.directory, flow: prReview, log: file, policy: POLICY_PATH, ...names });
}

/** Rewrites one line of a log, as someone with access to the file could. */
function rewrite(file: string, seq: number, change: (event: Record<string, unknown>) => void): void {
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  const entry = JSON.parse(lines[seq] ?? '');
  change(entry.event);
  lines[seq] = JSON.stringify(entry);
  writeFileSync(file, lines.join('\n') + '\n');
}

test('a run that was approved for the candidate lets it be integrated', async () => {
  const made = await approved();

  const result = check(made);

  assert.deepEqual(result.problems, []);
  assert.equal(result.state, 'approved');
  assert.deepEqual(result.binding, { candidate: made.candidate, policyVersion: eventsIn(made.file)[1]?.policyVersion });
});

test('a run that still waits for the judge does not', async () => {
  const made = scene(feature);
  await made.steps();

  assert.deepEqual(check(made).problems, ['The run has not ended. It is in state "deciding"']);
});

test('a run that ended as rejected or stopped does not', async () => {
  const rejected = await approved(broken);
  const stopped = scene(feature);
  await stopped.steps(() => 'done');

  assert.deepEqual(check(rejected).problems, ['The run ended as "rejected", not as "approved"']);
  assert.deepEqual(check(stopped).problems, ['The run ended as "stopped", not as "approved"']);
});

test('a candidate that changed after the run was approved is not the one that was approved', async () => {
  const made = await approved();
  made.repository.write('src/feature.txt', 'newer\n');
  const later = made.repository.commit('Later change');

  assert.deepEqual(check(made).problems, [`candidate: the run was accepted for "${made.candidate}", and what is integrated is "${later}"`]);
});

test('a policy that changed on the base since the run voids the approval', async () => {
  const made = await approved();
  made.repository.git('switch', '--quiet', 'main');
  made.repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, attempts: 5 }));
  made.repository.commit('Change the policy');

  const [problem, ...more] = check(made).problems;

  assert.match(problem ?? '', /^policyVersion: the run was accepted for ".+", and what is integrated is ".+"$/);
  assert.deepEqual(more, []);
});

test('a base that moved without a change to the policy does not void the approval', async () => {
  const made = await approved();
  made.repository.git('switch', '--quiet', 'main');
  made.repository.write('docs/unrelated.txt', 'text\n');
  made.repository.commit('Unrelated change on the base');

  assert.deepEqual(check(made).problems, []);
});

test('a run that a worker made against a base of its own is not accepted for the real base', async () => {
  // The worker makes a base with a policy that asks nobody and checks nothing,
  // and runs the flow against it. The run ends as approved.
  const made = scene((repository) => {
    repository.git('switch', '--quiet', '--create', 'own-base', 'main');
    repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, checks: [], approval: { mode: 'auto', judges: [] } }));
    repository.commit('Loosen the policy');
    repository.git('switch', '--quiet', 'change');
    repository.write('value.txt', 'broken\n');
  }, {}, { candidate: 'change', base: 'own-base' });
  assert.equal(await made.steps(), 'done');
  assert.equal(made.run.snapshot().value, 'approved');

  const [problem] = check(made).problems;

  assert.match(problem ?? '', /^policyVersion: the run was accepted for /);
});

test('a log that says something else about the repository than the repository does is found', async () => {
  const policy = await approved();
  rewrite(policy.file, 1, (event) => ((event.policy as { attempts: number }).attempts = 9));
  const files = await approved();
  rewrite(files.file, 1, (event) => (event.files = []));
  const version = await approved();
  rewrite(version.file, 1, (event) => (event.policyVersion = '0000000000000000000000000000000000000000'));

  assert.deepEqual(check(policy).problems, ['Entry 1: the policy is not what the recorded base holds']);
  // The judge's answer holds the files and the policy version it was given for, so these two no longer replay.
  assert.match(check(files).problems[0] ?? '', /The log does not replay. Entry 4: the answer is not for the decision request/);
  assert.match(check(version).problems[0] ?? '', /The log does not replay. Entry 4: the answer is not for the decision request/);
});

test('a log with a step removed, an answer changed or a failed check turned into a pass is found', async () => {
  const removed = await approved();
  const lines = readFileSync(removed.file, 'utf8').trimEnd().split('\n');
  writeFileSync(removed.file, [...lines.slice(0, 3), ...lines.slice(4)].join('\n') + '\n');

  const answer = await approved();
  rewrite(answer.file, 4, (event) => (event.by = { kind: 'agent', name: 'reviewer-2' }));

  const failed = await approved(broken);
  rewrite(failed.file, 3, (event) => ((event.results as { exitCode: number }[])[0]!.exitCode = 0));

  assert.match(check(removed).problems[0] ?? '', /^.*line 4: expected seq 3, found 4/);
  assert.match(check(answer).problems[0] ?? '', /The log does not replay.*does not let an agent answer/);
  // The check then passed in the log, so the run needs a judge's answer that the log does not hold.
  assert.deepEqual(check(failed).problems, ['The run has not ended. It is in state "deciding"']);
});

test('a missing log, an unknown name or a base without a policy is a problem, not a pass', async () => {
  const made = await approved();

  assert.match(check({ ...made, file: `${made.file}.missing` }).problems[0] ?? '', /The log does not replay.*the log is empty/);
  assert.deepEqual(check(made, { candidate: 'no-such-branch', base: 'main' }).problems, [`"no-such-branch" names no commit in ${made.repository.directory}`]);
  made.repository.git('switch', '--quiet', '--orphan', 'empty');
  made.repository.write('readme.txt', 'empty\n');
  made.repository.git('add', 'readme.txt');
  made.repository.git('commit', '--quiet', '--message', 'Empty base');
  assert.match(check(made, { candidate: 'change', base: 'empty' }).problems[0] ?? '', /holds no policy at \.automa\/policies\/pr-review\.json/);
});
