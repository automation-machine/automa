// The PR review flow against small Git repositories. The worker is simulated;
// the candidate, the diff and the checks are real.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prReview } from '../src/flows/pr-review.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import type { FlowEvent } from '../src/kernel/log.ts';
import { replay } from '../src/kernel/replay.ts';
import { EventRefused, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { scripted } from '../src/kernel/simulated.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRepository, passingCheck } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';

/** A reviewer that reviews the candidate it was given. */
const honest = (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Looks fine.', findings: [] });

/** A repository with a base on `main` and a candidate on `change`. */
function withChange(change: (repository: Repository) => void): { repository: Repository; base: string; candidate: string } {
  const repository = newRepository();
  const base = repository.git('rev-parse', 'HEAD');
  repository.git('switch', '--quiet', '--create', 'change');
  change(repository);
  return { repository, base, candidate: repository.commit('Change') };
}

function start(repository: Repository, overrides: Record<string, unknown> = {}) {
  // The log is kept outside the repository, so writing it changes no candidate.
  const file = join(mkdtempSync(join(tmpdir(), 'automa-run-')), 'run.jsonl');
  const input = { candidate: 'change', base: 'main', attempts: 2, checks: [passingCheck], ...overrides };
  return { file, run: startRun(prReview, openLog(file), input) };
}

function eventsIn(file: string): FlowEvent[] {
  return readLog(file).entries.map((entry) => entry.event);
}

function typesIn(file: string): string[] {
  return eventsIn(file).map((event) => event.type);
}

test('a candidate that is reviewed and passes its checks reaches the judge', async () => {
  const { repository, base, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);
  const reviewer = scripted(honest);

  const status = await runSteps(run, { workers: { reviewer }, performers: performers(repository.directory) });

  assert.equal(status, 'waiting');
  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'review.returned', 'checks.finished']);
  assert.deepEqual(eventsIn(file)[1], {
    type: 'candidate.recorded',
    candidateName: 'change',
    baseName: 'main',
    candidate,
    base,
    files: ['src/feature.txt'],
  });
  assert.deepEqual(reviewer.tasks[0]?.inputs, { candidate, base, files: ['src/feature.txt'] });
  assert.deepEqual(reviewer.tasks[0]?.permissions, ['read']);
});

test('the evidence names the candidate, the command and the result as the command returned it', async () => {
  const { repository, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);

  await runSteps(run, { workers: { reviewer: scripted(honest) }, performers: performers(repository.directory) });

  const evidence = eventsIn(file)[3];
  assert.equal(evidence?.candidate, candidate);
  assert.equal(evidence?.isolated, false);
  assert.deepEqual(evidence?.results, [
    { name: 'value', command: passingCheck.command, exitCode: 0, timedOut: false, output: 'value.txt says ok\n' },
  ]);
});

test('a worker that reports success while the check fails does not reach the judge', async () => {
  const { repository } = withChange((repo) => repo.write('value.txt', 'broken\n'));
  const { file, run } = start(repository);
  const reviewer = scripted((task: WorkerTask) => ({ ...honest(task), summary: 'All tests pass.' }));

  const status = await runSteps(run, { workers: { reviewer }, performers: performers(repository.directory) });

  assert.equal(status, 'done');
  assert.equal(run.snapshot().value, 'rejected');
  const [result] = eventsIn(file)[3]?.results as { exitCode: number; output: string }[];
  assert.equal(result?.exitCode, 1);
  assert.match(result?.output ?? '', /value.txt says broken/);
  assert.throws(() => run.record({ type: 'judge.approved' }), EventRefused);
});

test('a review of another revision is rejected', async () => {
  const { repository, base, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);
  const reviewer = scripted({ candidate: base, summary: 'Looks fine.', findings: [] }, honest);

  await runSteps(run, { workers: { reviewer }, performers: performers(repository.directory) });

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'task.failed', 'review.returned', 'checks.finished']);
  assert.deepEqual(eventsIn(file)[2], {
    type: 'task.failed',
    role: 'reviewer',
    reason: 'other-input',
    issues: [`candidate: the result names "${base}", and the task was for "${candidate}"`],
  });
});

test('a reviewer that never reviews the candidate stops the run before any check', async () => {
  const { repository, base } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);
  const other = { candidate: base, summary: 'Looks fine.', findings: [] };

  const status = await runSteps(run, { workers: { reviewer: scripted(other, 'done') }, performers: performers(repository.directory) });

  assert.equal(status, 'done');
  assert.equal(run.snapshot().value, 'stopped');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'task.failed', 'task.failed']);
});

test('the checks run on the candidate, not on what lies in the working tree', async () => {
  const { repository } = withChange((repo) => repo.write('value.txt', 'broken\n'));
  // A worker repairs the file without committing it. The candidate is still broken.
  repository.write('value.txt', 'ok\n');
  const { run } = start(repository);

  await runSteps(run, { workers: { reviewer: scripted(honest) }, performers: performers(repository.directory) });

  assert.equal(run.snapshot().value, 'rejected');
});

test('the checks leave the repository as it was', async () => {
  const { repository, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  repository.write('notes.txt', 'not committed\n');
  repository.git('add', 'notes.txt');
  const before = repository.git('status', '--porcelain');
  const { run } = start(repository);

  await runSteps(run, { workers: { reviewer: scripted(honest) }, performers: performers(repository.directory) });

  assert.equal(repository.git('status', '--porcelain'), before);
  assert.equal(repository.git('rev-parse', 'HEAD'), candidate);
});

test('a name that moves after the run recorded it does not change what is tested', async () => {
  const { repository, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);
  const reviewer = scripted((task: WorkerTask) => {
    // While the review is under way, the branch gets a commit that breaks the check.
    repository.write('value.txt', 'broken\n');
    repository.commit('Later change');
    return honest(task);
  });

  await runSteps(run, { workers: { reviewer }, performers: performers(repository.directory) });

  assert.equal(eventsIn(file)[3]?.candidate, candidate);
  assert.equal(run.snapshot().value, 'deciding');
});

test('a check that cannot start or does not finish is a failed check', async () => {
  const { repository } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const missing = { name: 'missing', command: ['automa-no-such-program'], timeoutMs: 30_000 };
  const slow = { name: 'slow', command: [process.execPath, '-e', 'setTimeout(() => {}, 60000)'], timeoutMs: 200 };
  const { file, run } = start(repository, { checks: [missing, slow] });

  await runSteps(run, { workers: { reviewer: scripted(honest) }, performers: performers(repository.directory) });

  assert.equal(run.snapshot().value, 'rejected');
  const results = eventsIn(file)[3]?.results as { exitCode: number | null; timedOut: boolean }[];
  assert.deepEqual(
    results.map(({ exitCode, timedOut }) => ({ exitCode, timedOut })),
    [
      { exitCode: null, timedOut: false },
      { exitCode: null, timedOut: true },
    ],
  );
});

test('the judge cannot be asked before the review and the checks are recorded', async () => {
  const { repository, candidate } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);

  assert.throws(() => run.record({ type: 'judge.approved' }), EventRefused);
  await runSteps(run, { workers: {}, performers: { candidate: performers(repository.directory).candidate! } }).catch(() => {});
  assert.throws(() => run.record({ type: 'judge.approved' }), EventRefused);
  run.record({ type: 'review.returned', candidate, summary: 'Looks fine.', findings: [] });
  assert.throws(() => run.record({ type: 'judge.approved' }), EventRefused);

  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'review.returned']);
  assert.equal(run.snapshot().value, 'testing');
});

test('a name that stands for no commit is a fault, and nothing is recorded', async () => {
  const { repository } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository, { candidate: 'no-such-branch' });

  await assert.rejects(runSteps(run, { workers: {}, performers: performers(repository.directory) }), /"no-such-branch" names no commit/);
  assert.deepEqual(typesIn(file), ['run.started']);
});

test('the run is replayed from its log without the repository, the worker or the checks', async () => {
  const { repository } = withChange((repo) => repo.write('src/feature.txt', 'new\n'));
  const { file, run } = start(repository);
  await runSteps(run, { workers: { reviewer: scripted(honest) }, performers: performers(repository.directory) });
  run.record({ type: 'judge.approved' });

  const { snapshot, decisions } = replay(prReview, readLog(file).entries);

  assert.equal(snapshot.value, 'approved');
  assert.deepEqual(decisions, run.decisions());
  assert.deepEqual(
    decisions.map((decision) => decision.to),
    ['recording', 'reviewing', 'testing', 'deciding', 'approved'],
  );
});
