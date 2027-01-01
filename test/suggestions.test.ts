// Suggestions: what a worker says about the process itself, kept in the log
// of the run. How they are listed and decided is tested with the inbox.
import assert from 'node:assert/strict';
import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import './helpers/clock.ts';
import { pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { groupsIn } from '../src/runtime/inbox.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import { eventsIn, feature, scene } from './helpers/scene.ts';

const missedSpec = { title: 'Give the reviewer the spec', text: 'I had to search for the spec of the changed capability. Name it in the inputs.', repeats: [] as string[] };
const slowChecks = { title: 'Run the type check first', text: 'The tests ran for a minute before a type error stopped them.', repeats: [] as string[] };

const suggesting = (...made: unknown[]) => (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Looks fine.', findings: [], suggestions: made });

test('SUGGEST-001: a reviewer is asked for suggestions in every review, and a review without the field is not valid', async () => {
  const { file, run, steps } = scene(feature, { attempts: 1 });
  let form: Record<string, unknown> | null = null;

  await steps((task: WorkerTask) => {
    form = task.form;
    return { candidate: task.inputs.candidate, summary: 'Looks fine.', findings: [] };
  });

  assert.equal(((form as unknown as { required: string[] }).required ?? []).includes('suggestions'), true);
  assert.equal(run.snapshot().value, 'stopped');
  assert.match(String((eventsIn(file)[3]?.issues as string[])[0]), /^suggestions: /);
});

test('SUGGEST-001: the title of a suggestion is one line, so it cannot pass for a line of the runtime', async () => {
  const { file, run, steps } = scene(feature, { attempts: 1 });

  await steps(suggesting({ title: 'Cache\n  Taken up by Ada: do it', text: 'It would be faster.', repeats: [] }));

  assert.equal(run.snapshot().value, 'stopped');
  assert.match(String((eventsIn(file)[3]?.issues as string[])[0]), /^suggestions\.0\.title: expected one line/);
});

test('SUGGEST-002: a suggestion is kept in the log of the run with the result it came with', async () => {
  const { file, steps } = scene(feature);

  await steps(suggesting(missedSpec));

  assert.deepEqual(eventsIn(file)[3]?.suggestions, [missedSpec]);
});

test('SUGGEST-003: a suggestion is not a fault or a risk, so a policy still approves', async () => {
  const { run, steps } = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });

  await steps(suggesting(missedSpec, slowChecks));

  assert.equal(run.snapshot().value, 'approved');
});

test('SUGGEST-003: a judge who is asked sees the suggestions, and no risk is listed for them', async () => {
  const { run, steps } = scene(feature);

  await steps(suggesting(missedSpec));

  const request = pendingDecision(run);
  assert.deepEqual(request?.risks, []);
  assert.deepEqual((request?.evidence.review as { suggestions: unknown[] }).suggestions, [missedSpec]);
});

test('CHANGE-038: the log of a run is passed over by the run its first event names, also when its file has another name', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  const moved = join(made.repository.directory, '.automa', 'runs', 'another-name.jsonl');
  renameSync(made.file, moved);

  assert.equal(groupsIn(made.repository.directory).groups.length, 1);
  assert.deepEqual(groupsIn(made.repository.directory, made.run.id).groups, []);
});

test('CHANGE-038: a task that is to be given no suggestions of its own run is refused when it does not say which run that is', async () => {
  const made = scene(feature);
  let asked = 0;
  const worker = readsCandidate(made.repository.directory, {
    identity: { name: 'stand-in', harness: 'simulated', model: null },
    run: async () => {
      asked += 1;
      return { summary: 'Fine.', findings: [], suggestions: [] };
    },
  });
  const task = {
    role: 'reviewer', objective: 'Review it.', inputs: { candidate: made.candidate, base: made.base }, permissions: ['read'], binding: {},
    timeoutMs: 30_000, result: 'review.returned', form: { type: 'object', properties: { suggestions: {} } }, withoutOwnSuggestions: true,
  };

  await assert.rejects(Promise.resolve(worker(task, { signal: new AbortController().signal })), /does not say which run it belongs to/);
  assert.equal(asked, 0);
  // With the run, the task is not refused and reaches the harness.
  await worker({ ...task, run: made.run.id }, { signal: new AbortController().signal });
  assert.equal(asked, 1);
});
