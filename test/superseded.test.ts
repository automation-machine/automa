// The list of runs, when a later review has decided the candidate of a review
// that still waits.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
// Runs of these tests are started and decided in a real order in time.
import './helpers/clock.ts';
import { answer, resume, runs, show, UsageError } from '../src/commands.ts';
import type { Context } from '../src/commands.ts';
import { prReview } from '../src/flows/pr-review.ts';
import type { Answer } from '../src/kernel/decision.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import type { Worker, WorkerTask } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { inOrder } from '../src/runtime/order.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import { BOTH_ORDERS, HIGH, LOW, renamed, timed } from './helpers/logs.ts';
import { honest, person, typesIn } from './helpers/scene.ts';
import { newRepository } from './helpers/repository.ts';

const faulty = (task: WorkerTask) => ({ ...honest(task), findings: [{ severity: 'fault', file: 'src/feature.txt', text: 'Wrong.' }] });
const rejection: Answer = { ...person, option: 'reject' };

/** A repository with a candidate on `change`, and reviews of whatever a test commits. */
function project(policy: Record<string, unknown> = {}) {
  const repository = newRepository(policy);
  const host = simulatedHost();
  const lines: string[] = [];
  const context: Context = { repository: repository.directory, print: (line) => lines.push(line) };

  /** Commits a file under src/ only, so the logs stay in the working tree when the branch is switched. */
  const commit = (path: string, text: string, ...options: string[]) => {
    repository.write(path, text);
    repository.git('add', path);
    repository.git('commit', '--quiet', '--message', `Write ${path}`, ...options);
    return repository.git('rev-parse', 'HEAD');
  };
  const branch = (name: string, from?: string) => repository.git('switch', '--quiet', '--create', name, ...(from === undefined ? [] : [from]));

  /** Starts a review and takes its steps until it waits or ends. */
  async function review(candidate = 'change', reviewer: Worker = honest, base = 'main') {
    const { id, file } = newRunLog(repository.directory);
    const run = startRun(prReview, openLog(file), { candidate, base }, id);
    const steps = () => runSteps(run, { workers: { reviewer }, performers: performers(repository.directory, { local: host }) });
    await steps();
    const decide = async (given: Answer = person) => {
      answerDecision(run, given);
      await steps();
    };
    return { id, file, run, steps, decide };
  }

  /** The line `automa runs` prints for a run. */
  const listed = (id: string) => {
    lines.length = 0;
    runs(context);
    return lines.find((line) => line.startsWith(id)) ?? '';
  };

  branch('change');
  const candidate = commit('src/feature.txt', 'new\n');
  return { repository, context, lines, text: () => lines.join('\n'), commit, branch, review, listed, candidate };
}

const superseded = (by: { id: string }) => new RegExp(`  "deciding"  superseded by the run ${by.id}(  |$)`);
const waits = /  "deciding"  waits for a decision: Approve the review of /;

for (const [who, option] of [['person', 'approve'], ['person', 'reject'], ['agent', 'approve'], ['agent', 'reject']] as const) {
  test(`RUNS-001: a waiting review is superseded when a later one is decided as ${option} by the ${who}`, async () => {
    const { review, listed } = project({ approval: { mode: 'ask', judges: ['person', 'agent'] } });
    const old = await review('change', faulty);
    assert.match(listed(old.id), waits);

    const later = await review();
    await later.decide({ ...person, option, by: { kind: who, name: 'Judge' } });

    assert.match(listed(old.id), superseded(later));
    assert.doesNotMatch(listed(old.id), /waits for a decision/);
  });
}

test('RUNS-001: an approval by the policy supersedes a waiting review', async () => {
  const { review, listed } = project({ approval: { mode: 'auto', judges: ['person'] } });
  const old = await review('change', faulty);

  const later = await review();
  assert.equal(later.run.snapshot().value, 'approved');

  assert.match(listed(old.id), superseded(later));
});

test('RUNS-001: a waiting review is superseded by a decided one that was started in the same millisecond, whatever the two are named', async () => {
  for (const [waiting, deciding] of BOTH_ORDERS) {
    const { repository, review, listed } = project();
    const old = await review('change', faulty);
    const other = await review();
    await other.decide();
    renamed(repository.directory, old.id, waiting);
    renamed(repository.directory, other.id, deciding);
    timed(repository.directory, waiting, '2026-01-01T00:00:00.000Z');
    timed(repository.directory, deciding, '2026-01-01T00:00:00.000Z');

    assert.match(listed(waiting), superseded({ id: deciding }));
    assert.doesNotMatch(listed(waiting), /waits for a decision/);
  }
});

test('RUNS-002: a corrected candidate with another name supersedes the review of the one it contains', async () => {
  const { review, listed, branch, commit } = project();
  const old = await review('change', faulty);
  branch('corrected');
  commit('src/feature.txt', 'corrected\n');

  const later = await review('corrected');
  await later.decide();

  assert.match(listed(old.id), superseded(later));
});

test('RUNS-002: the same name for an amended or an unrelated commit connects nothing', async () => {
  const { review, listed, branch, commit } = project();
  const old = await review('HEAD', faulty);

  commit('src/feature.txt', 'amended\n', '--amend');
  await (await review('HEAD')).decide();
  assert.match(listed(old.id), waits);

  branch('other', 'main');
  commit('src/other.txt', 'other\n');
  await (await review('HEAD')).decide();
  assert.match(listed(old.id), waits);
});

test('RUNS-002: a later review that did not record every commit of the earlier one does not supersede it', async () => {
  const { review, listed, commit, candidate } = project();
  commit('src/second.txt', 'second\n');
  const old = await review('change', faulty);

  // Against the first commit as base, the later run is asked about the second one only.
  const later = await review('change', honest, candidate);
  await later.decide();

  assert.match(listed(old.id), waits);
});

test('RUNS-003: a review decided before it was started does not supersede a waiting review', async () => {
  const { review, listed } = project();
  await (await review()).decide();

  const old = await review('change', faulty);

  assert.match(listed(old.id), waits);
});

test('RUNS-003: a later review that is open, stopped, failed on a check or unreadable decides nothing', async () => {
  const { review, listed, branch, commit } = project();
  const old = await review('change', faulty);

  const open = await review();
  const stopped = await review('change', () => ({}));
  assert.equal(stopped.run.snapshot().value, 'stopped');
  const unreadable = await review();
  await unreadable.decide();
  appendFileSync(unreadable.file, 'not an entry\n');
  branch('broken');
  commit('value.txt', 'broken\n');
  const failed = await review('broken');
  assert.equal(failed.run.snapshot().value, 'rejected');

  assert.match(listed(old.id), waits);
  assert.match(listed(open.id), waits);
});

test('RUNS-003: an approval that no longer applied, followed by a failed check, decides nothing', async () => {
  const { review, listed, commit } = project();
  const old = await review('change', faulty);
  const later = await review();
  commit('value.txt', 'broken\n');

  await later.decide();
  assert.equal(later.run.snapshot().value, 'rejected');

  assert.match(listed(old.id), waits);
});

test('RUNS-004: a command without a name takes the other run, and none when only superseded runs are left', async () => {
  const { context, lines, text, review, branch, commit } = project();
  const old = await review('change', faulty);
  await (await review()).decide();
  branch('other', 'main');
  commit('src/other.txt', 'other\n');
  const other = await review('other');

  lines.length = 0;
  assert.equal(show(context, undefined), 0);
  assert.match(text(), new RegExp(`automa answer ${other.id} `));

  lines.length = 0;
  assert.equal(await resume(context, undefined), 0);
  assert.match(text(), new RegExp(`automa answer ${other.id} `));

  assert.equal(await answer(context, undefined, { option: 'reject', reason: 'Not wanted.', by: 'Ada' }), 1);
  assert.equal(typesIn(other.file).includes('decision.answered'), true);
  assert.equal(typesIn(old.file).includes('decision.answered'), false);

  const none = (error: unknown) => error instanceof UsageError && error.message === 'No run is waiting. Name a run.';
  assert.throws(() => show(context, undefined), none);
  await assert.rejects(resume(context, undefined), none);
  await assert.rejects(answer(context, undefined, { option: 'reject', reason: 'No.', by: 'Ada' }), none);
});

test('RUNS-005: a superseded run that is named is shown and takes an answer', async () => {
  const { context, lines, text, review, listed } = project();
  const old = await review('change', faulty);
  const later = await review();
  await later.decide();
  assert.match(listed(old.id), superseded(later));

  lines.length = 0;
  assert.equal(show(context, old.id), 0);
  assert.match(text(), /Decision needed: Approve the review of change/);

  assert.equal(await answer(context, old.id, { option: 'approve', reason: 'Fine all the same.', by: 'Ada' }), 0);
  assert.match(listed(old.id), /  "approved"  ended/);
});

test('RUNS-006: finding out that a run is superseded changes no log', async () => {
  const { context, review, listed } = project();
  const old = await review('change', faulty);
  const later = await review();
  await later.decide();
  const logs = () => [old.file, later.file].map((file) => readFileSync(file, 'utf8'));
  const before = logs();

  assert.match(listed(old.id), superseded(later));
  assert.throws(() => show(context, undefined), /No run is waiting/);

  assert.deepEqual(logs(), before);
  assert.equal(typesIn(old.file).includes('decision.answered'), false);
});

test('RUNS-007: of two decisions at the same time, that of the run whose name comes first is named', async () => {
  for (const [one, other] of BOTH_ORDERS) {
    const { repository, review, listed } = project();
    const old = await review('change', faulty);
    const later = [await review(), await review()] as const;
    await later[0].decide();
    await later[1].decide();
    renamed(repository.directory, later[0].id, one);
    renamed(repository.directory, later[1].id, other);
    // A time after the start of the waiting review.
    timed(repository.directory, LOW, '2999-01-01T00:00:00.000Z');
    timed(repository.directory, HIGH, '2999-01-01T00:00:00.000Z');

    assert.match(listed(old.id), superseded({ id: LOW }));
  }
});

for (const first of ['first', 'last'] as const) {
  test(`RUNS-007: the run that decided first is named, when its log is read ${first}`, async () => {
    const { review, listed } = project();
    const old = await review('change', faulty);
    // The logs are read in the order of their names.
    const later = [await review(), await review()].sort((one, other) => inOrder(one.id, other.id));
    if (first === 'last') later.reverse();
    const [decidedFirst, decidedSecond] = later;
    assert.ok(decidedFirst && decidedSecond);

    await decidedFirst.decide();
    await decidedSecond.decide();

    assert.match(listed(old.id), superseded(decidedFirst));
  });
}
