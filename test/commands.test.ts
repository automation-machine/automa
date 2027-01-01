// The commands a person uses: start a run, see what it waits on, answer, and
// check a candidate. The reviewer is a stand-in for an agent harness.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { answer, check, resume, runs, show, start, UsageError } from '../src/commands.ts';
import type { Context } from '../src/commands.ts';
import { readLog } from '../src/kernel/log.ts';
import { EventRefused } from '../src/kernel/run.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';

const fake = [process.execPath, fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url))];
const reviewer = { harness: 'claude-code', name: 'reviewer-1', model: 'claude-sonnet-5-6', command: [...fake, 'claude'] };

afterEach(() => delete process.env.FAKE_HARNESS);

/** A repository with a candidate on `change`, and a place where the commands print. */
function project(workers: Record<string, unknown> | null = { format: 1, roles: { reviewer } }, change = 'new\n') {
  const repository: Repository = newRepository();
  repository.git('config', 'user.name', 'Ada Lovelace');
  if (workers !== null) {
    repository.write('.automa/workers.json', JSON.stringify(workers));
    repository.commit('Say who reviews');
  }
  repository.git('switch', '--quiet', '--create', 'change');
  repository.write('src/feature.txt', change);
  repository.commit('Change');
  const lines: string[] = [];
  const context: Context = { repository: repository.directory, print: (line) => lines.push(line) };
  const logs = () => readdirSync(join(repository.directory, '.automa/runs')).filter((file) => file.endsWith('.jsonl'));
  const events = () => readLog(join(repository.directory, '.automa/runs', logs()[0] ?? '')).entries.map((entry) => entry.event);
  return { repository, context, lines, text: () => lines.join('\n'), logs, events };
}

const names = { candidate: 'change', base: 'main' };

test('a run is started, reviewed by the agent of the role, and waits with a request a person can read', async () => {
  const { context, text, events } = project();

  assert.equal(await start(context, 'pr-review', names), 0);

  assert.match(text(), /^Started run [0-9a-f-]{36} of the flow pr-review\./);
  assert.match(text(), /Decision needed: Approve the review of change/);
  assert.match(text(), /\n  review:\n(    .*\n)*    summary: Reviewed by the fake harness\.\n    findings: none\n/);
  assert.match(text(), /\n      - name: value\n(        .*\n)*        exitCode: 0\n/);
  assert.equal(text().includes('{'), false);
  assert.match(text(), /Risks: none listed\./);
  assert.match(text(), /\nChanges:\n  diff --git a\/src\/feature\.txt b\/src\/feature\.txt\n(  .*\n)*  \+new\n/);
  assert.match(text(), /Recommendation: approve\./);
  assert.match(text(), /\n  approve: .*\n    \+ Every required check passed: value\.\n    \+ .*\n    - One reviewer has read the changes/);
  assert.match(text(), /Answer with: automa answer [0-9a-f-]{36} --option <approve\|reject> --reason "<why>"/);
  assert.deepEqual(events()[3]?.worker, { name: 'reviewer-1', harness: 'claude-code', model: 'claude-sonnet-5-6' });
});

test('the runs are listed with where each stands, and the request can be shown again', async () => {
  const { context, lines, text } = project();
  assert.equal(runs(context), 0);
  assert.match(text(), /There are no runs/);
  await start(context, 'pr-review', names);
  lines.length = 0;

  assert.equal(runs(context), 0);
  assert.match(text(), /^[0-9a-f-]{36}  pr-review  "deciding"  waits for a decision: Approve the review of change  reported cost \$0\.25$/);

  lines.length = 0;
  assert.equal(show(context, undefined), 0);
  assert.match(text(), /Decision needed: Approve the review of change/);
});

test('a person answers, the approval is published on this computer, and the candidate passes the integration check', async () => {
  const { repository, context, lines, text, events } = project();
  await start(context, 'pr-review', names);
  lines.length = 0;

  assert.equal(await answer(context, undefined, { option: 'approve', reason: 'It does what it says.' }), 0);

  assert.match(text(), /^Recorded the answer "approve" by Ada Lovelace\. The name is declared and not verified\.\nThe run ended as approved\.\nCommit \.automa\/runs\/[0-9a-f-]{36}\.jsonl on the branch the work is integrated into, so the integration check can read it\.$/);
  const answered = events().find((event) => event.type === 'decision.answered');
  assert.deepEqual(answered?.by, { kind: 'person', name: 'Ada Lovelace', recognized: { how: 'declared', from: 'git' } });
  assert.equal(answered?.through, 'automa answer');
  const published = events().at(-1);
  assert.equal(published?.type, 'decision.published');
  assert.equal(existsSync(String(published?.reference).slice('local:'.length)), true);
  assert.equal(repository.git('status', '--porcelain'), '?? .automa/runs/');

  lines.length = 0;
  assert.equal(check(context, { base: 'main' }), 1);
  repository.commit('Record the run');
  lines.length = 0;
  assert.equal(check(context, { base: 'main' }), 0);
  assert.match(text(), /The candidate may be integrated\.$/);
});

test('a rejection ends the run, and the command says so with its exit code', async () => {
  const { context, lines, text } = project();
  await start(context, 'pr-review', names);
  lines.length = 0;

  assert.equal(await answer(context, undefined, { option: 'reject', reason: 'Not wanted.', by: 'Grace' }), 1);

  assert.match(text(), /Recorded the answer "reject" by Grace\. The name is declared and not verified\.\nThe run ended as rejected\./);
});

test('an answer the request does not allow is refused, and the run still waits', async () => {
  const { context, events } = project();
  await start(context, 'pr-review', names);

  await assert.rejects(answer(context, undefined, { option: 'merge', reason: 'Ship it.' }), EventRefused);
  await assert.rejects(answer(context, undefined, { option: 'approve' }), UsageError);

  assert.equal(events().some((event) => event.type === 'decision.answered'), false);
});

test('a role without a worker is a fault the command explains, and the run is taken up when it is repaired', async () => {
  const { repository, context, lines, text } = project(null);

  assert.equal(await start(context, 'pr-review', names), 1);
  assert.match(text(), /The run stopped with a fault in state "reviewing": No worker takes the role "reviewer"\nSay which agent takes each role that is named, in \.automa\/workers\.json\.\nWhen the fault is gone, take the run up with: automa resume [0-9a-f-]{36}$/);

  lines.length = 0;
  runs(context);
  assert.match(text(), /"reviewing"  has not ended, last event recorded \d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);

  repository.write('.automa/workers.json', JSON.stringify({ format: 1, roles: { reviewer } }));
  lines.length = 0;
  assert.equal(await resume(context, undefined), 0);
  assert.match(text(), /Decision needed/);
});

test('a workers file that is not valid is a fault that names what is wrong', async () => {
  const { context, text } = project({ format: 1, roles: { reviewer: { harness: 'opencode' } } });

  assert.equal(await start(context, 'pr-review', names), 1);

  assert.match(text(), /\.automa\/workers\.json is not valid\./);
  assert.match(text(), /model/);
});

test('a flow that does not exist or an input the flow does not define starts nothing', async () => {
  const { context, logs } = project();

  await assert.rejects(start(context, 'release', names), /Name a flow to start\. Automa has: pr-review, change, inbox, intake, place\./);
  await assert.rejects(start(context, 'pr-review', { candidate: 'change' }), /The input is not valid: base: /);
  await assert.rejects(start(context, 'pr-review', { ...names, force: 'yes' }), /The input is not valid/);

  assert.deepEqual(logs(), []);
});

test('a run is named by the start of its identifier, and must be named when several have not ended', async () => {
  const { context, lines, logs } = project();
  await start(context, 'pr-review', names);
  await start(context, 'pr-review', names);
  const [first = ''] = logs();

  assert.throws(() => show(context, undefined), /More than one run has not ended/);
  assert.throws(() => show(context, 'zzz'), /No run starts with "zzz"/);
  assert.throws(() => show(context, ''), /More than one run starts with ""/);
  lines.length = 0;
  assert.equal(show(context, first.slice(0, 13)), 0);
  assert.match(lines.join('\n'), new RegExp(`automa answer ${first.replace('.jsonl', '')} `));
});

test('the command line passes its arguments on and exits with the code of the command', () => {
  const { repository } = project();
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const automa = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: repository.directory, encoding: 'utf8' });

  const started = automa('start', 'pr-review', '--candidate', 'change', '--base=main');
  assert.equal(started.status, 0, started.stderr);
  assert.match(started.stdout, /Decision needed: Approve the review of change/);

  const refused = automa('answer', '--option', 'merge', '--reason', 'Ship it.');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^Refused: "decision\.answered" is not valid: option: expected one of the options of the request/);

  const answered = automa('answer', '--option', 'approve', '--reason', 'It does what it says.');
  assert.equal(answered.status, 0, answered.stderr);
  assert.match(answered.stdout, /The run ended as approved\./);

  assert.equal(automa().status, 2);
  assert.equal(automa('start').status, 2);
  assert.equal(automa('check', '--base').status, 2);
  assert.match(automa('runs').stdout, /"approved"  ended/);
  assert.match(readFileSync(cli, 'utf8'), /automa <command>/);
});

test('a person is shown the start of long changes, and how to read the rest', async () => {
  const { context, text } = project(undefined, Array.from({ length: 300 }, (_, index) => `line ${index + 1}\n`).join(''));

  await start(context, 'pr-review', names);

  assert.match(text(), /\n  \+line 194\n  \[106 more lines\. Read them all with: git --attr-source=[0-9a-f]{40} diff --no-ext-diff --no-textconv --no-color --find-renames [0-9a-f]{40}\.\.\.[0-9a-f]{40} -- \. ":\(exclude\)\.automa\/runs"\]\n/);
});

test('text of a candidate or a log cannot control the terminal through any command', () => {
  const { repository } = project();
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  repository.write('.automa/runs/forged.jsonl', `{"seq":0,"at":"2026-12-25T10:00:00.000Z","event":{"type":"run.started","flow":"\\u001b[2Khidden"}}\n`);

  const { stdout } = spawnSync(process.execPath, [cli, 'runs'], { cwd: repository.directory, encoding: 'utf8' });

  assert.match(stdout, /<U\+001B>\[2Khidden/);
  assert.equal(stdout.includes('\u001b'), false);
});

test('a run that stops on a failed task prints what went wrong, not the code of the reason', async () => {
  const { context, text } = project();
  process.env.FAKE_HARNESS = 'refuses';

  assert.equal(await start(context, 'pr-review', names), 1);

  assert.match(text(), /The run ended as stopped\.\nThe last task failed: Claude Code did not finish the task/);
  assert.equal(/^(invalid-result|worker-failed|other-input)$/m.test(text()), false);
});

test('a log that names something else than commits gets no command printed for a person to copy', async () => {
  const { repository, context, lines, logs } = project();
  await start(context, 'pr-review', names);
  const file = join(repository.directory, '.automa/runs', logs()[0] ?? '');
  const [, recorded] = readLog(file).entries;
  // As a forged log would: a name a shell reads as a second command, everywhere the log holds the commit.
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll(String(recorded?.event.candidate), 'x; echo owned'));
  lines.length = 0;

  try { show(context, undefined); } catch { /* a log that no longer replays is refused, which is as good */ }

  assert.equal(lines.join('\n').includes('diff --no-ext-diff'), false);
});

test('a cost of less than a cent is shown as what it is, not as nothing', async () => {
  const { repository, context, lines, logs } = project();
  await start(context, 'pr-review', names);
  const file = join(repository.directory, '.automa/runs', logs()[0] ?? '');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"cost":0.25', '"cost":0.000974'));
  lines.length = 0;

  runs(context);

  assert.match(lines.join('\n'), /reported cost \$0\.0010$/);
});
