// The models a harness reports for a task, from the output of the harness to
// the log of the run. A stand-in program takes the place of the harness.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { setup } from 'xstate';
import { z } from 'zod';
import { claudeCode } from '../src/adapters/claude-code.ts';
import { openCode } from '../src/adapters/opencode.ts';
import { defineFlow, effects } from '../src/kernel/flow.ts';
import type { Task } from '../src/kernel/flow.ts';
import { openLog } from '../src/kernel/log.ts';
import { pendingDecision, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { scripted } from '../src/kernel/simulated.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import type { Harness } from '../src/runtime/workspace.ts';
import { writesChange } from '../src/runtime/writing.ts';
import { newRepository } from './helpers/repository.ts';
import { eventsIn, feature, honest, scene } from './helpers/scene.ts';

const fake = [process.execPath, fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url))];
const claude = (options = {}) => claudeCode({ command: [...fake, 'claude'], ...options });
const opencode = () => openCode({ command: [...fake, 'opencode'], model: 'openrouter/z-ai/glm-5.3' });
const configured = () => claude({ model: 'claude-sonnet-5-6', effort: 'medium' });

/** The models the stand-in for Claude Code says a session used. */
const USED = ['claude-sonnet-5-6-20261101', 'claude-haiku-5-5[1m]'];

afterEach(() => {
  delete process.env.FAKE_HARNESS;
});

/** Has a harness review a candidate, and returns the run and the event of the task. */
async function review(harness: Harness, behavior: string, policy: Record<string, unknown> = { attempts: 1 }) {
  const made = scene(feature, policy);
  process.env.FAKE_HARNESS = behavior;
  await made.steps(readsCandidate(made.repository.directory, harness));
  return { run: made.run, event: eventsIn(made.file)[3] ?? { type: '' } };
}

const writingFlow = defineFlow({
  machine: setup({ types: {} as { context: { from: string }; input: { from: string } }, actions: { ...effects } }).createMachine({
    id: 'write',
    version: '1',
    context: ({ input }) => input,
    initial: 'writing',
    states: {
      writing: {
        entry: {
          type: 'task',
          params: ({ context }): Task => ({
            role: 'implementer',
            objective: 'Make value.txt say fixed.',
            inputs: { from: context.from, branch: 'automa/trial', title: 'Fix the value', protected: [] },
            permissions: ['read', 'write'],
            binding: {},
            timeoutMs: 30_000,
            result: 'work.returned',
          }),
        },
        on: { 'work.returned': 'done', 'task.failed': 'stopped' },
      },
      done: { type: 'final' },
      stopped: { type: 'final' },
    },
  }),
  input: z.strictObject({ from: z.string() }),
  accepted: { state: 'done', binding: () => ({}) },
  events: {
    'work.returned': z.strictObject({
      summary: z.string(),
      findings: z.array(z.unknown()),
      suggestions: z.array(z.unknown()),
      commit: z.string(),
      files: z.array(z.string()),
    }),
  },
});

/** Has a harness write a change, and returns the event of the task. */
async function write(harness: Harness, behavior: string) {
  const repository = newRepository(null);
  const file = join(mkdtempSync(join(tmpdir(), 'automa-models-')), 'run.jsonl');
  process.env.FAKE_HARNESS = behavior;
  const run = startRun(writingFlow, openLog(file), { from: repository.git('rev-parse', 'HEAD') });
  await runSteps(run, { workers: { implementer: writesChange(repository.directory, harness) } });
  return eventsIn(file)[1] ?? { type: '' };
}

test('LOG-008: every model Claude Code reports for a review is recorded as written, beside the configured model, and no judge is told', async () => {
  const named = await review(configured(), 'ok');

  assert.equal(named.event.type, 'review.returned');
  assert.deepEqual(named.event.reportedModels, USED);
  assert.deepEqual(named.event.worker, { name: 'claude-code', harness: 'claude-code', model: 'claude-sonnet-5-6#medium' });
  assert.notEqual(pendingDecision(named.run), null);
  assert.equal(USED.some((model) => JSON.stringify(pendingDecision(named.run)).includes(model)), false);

  const unnamed = await review(claude(), 'ok');

  assert.deepEqual(unnamed.event.reportedModels, USED);
  assert.deepEqual(unnamed.event.worker, { name: 'claude-code', harness: 'claude-code', model: null });
});

test('LOG-008: the models are recorded when the task fails after the report', async () => {
  for (const behavior of ['refuses', 'adds']) {
    const { event } = await review(configured(), behavior);

    assert.equal(event.type, 'task.failed', behavior);
    assert.deepEqual(event.reportedModels, USED, behavior);
  }
});

test('LOG-008: a worker that writes records the models, when it gives a result and when it fails', async () => {
  const returned = await write(configured(), 'edits');

  assert.equal(returned.type, 'work.returned');
  assert.deepEqual(returned.reportedModels, USED);

  const failed = await write(configured(), 'refuses');

  assert.equal(failed.type, 'task.failed');
  assert.deepEqual(failed.reportedModels, USED);
});

test('LOG-009: a harness that reports no model leaves the event saying so, and the configured model is not given as reported', async () => {
  for (const [harness, behavior, type, model] of [
    [opencode(), 'ok', 'review.returned', 'openrouter/z-ai/glm-5.3'],
    [opencode(), 'refuses', 'task.failed', 'openrouter/z-ai/glm-5.3'],
    [configured(), 'text', 'review.returned', 'claude-sonnet-5-6#medium'],
    [configured(), 'crashes', 'task.failed', 'claude-sonnet-5-6#medium'],
  ] as const) {
    const { event } = await review(harness, behavior);

    assert.equal(event.type, type, behavior);
    assert.equal(event.reportedModels, null, behavior);
    assert.equal((event.worker as { model: string }).model, model);
  }
  const written = await write(opencode(), 'edits');
  assert.equal(written.type, 'work.returned');
  assert.equal(written.reportedModels, null);
});

test('LOG-009: a task that was stopped, and a worker without a harness, have no model reported', async () => {
  const stopped = await review(configured(), 'slow', { attempts: 1, reviewTimeoutMs: 500 });

  assert.equal(stopped.event.type, 'task.failed');
  assert.equal(stopped.event.reportedModels, null);

  for (const [worker, type] of [[scripted(honest), 'review.returned'], [scripted('done'), 'task.failed']] as const) {
    const made = scene(feature, { attempts: 1 });
    await made.steps(worker);

    assert.equal(eventsIn(made.file)[3]?.type, type);
    assert.equal(eventsIn(made.file)[3]?.reportedModels, null);
  }
});
