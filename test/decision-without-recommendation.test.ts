// A decision request without a recommendation: the runtime has nothing to
// recommend from, so a judge is asked whatever the mode is.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from 'xstate';
import { z } from 'zod';
import { defineFlow, effects } from '../src/kernel/flow.ts';
import { openLog } from '../src/kernel/log.ts';
import { startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { checkAnswered, readRequest } from '../src/kernel/decision.ts';
import type { DecisionRequest } from '../src/kernel/decision.ts';

const request: DecisionRequest = {
  point: 'suggestion',
  title: 'Decide the suggestion',
  question: 'Should the project act on it?',
  options: [
    { id: 'accept', label: 'Accept', effect: 'It is accepted.', for: ['A worker met it.'], against: ['It costs work.'] },
    { id: 'reject', label: 'Reject', effect: 'It is rejected.', for: ['Nothing changes.'], against: ['It may be met again.'] },
  ],
  evidence: {},
  risks: [],
  recommendation: null,
  binding: {},
  mode: 'auto',
  judges: ['person'],
};

test('a decision request may say that the runtime recommends nothing', () => {
  assert.equal(readRequest(request).ok, true);
  assert.deepEqual(readRequest({ ...request, recommendation: undefined }), { ok: false, issues: ['recommendation: expected one of the options and a reason, or null'] });
});

test('a policy does not decide a request without a recommendation, and a person does', () => {
  const answer = { request, option: 'accept', through: 'test', reason: 'Yes.' };

  assert.deepEqual(checkAnswered({ ...answer, by: { kind: 'policy', name: 'auto' } }), { ok: false, issues: ['by: a policy does not decide a request without a recommendation'] });
  assert.equal(checkAnswered({ ...answer, by: { kind: 'person', name: 'Ada' } }).ok, true);
});

test('a run in auto mode waits for a judge when the request has no recommendation', async () => {
  const flow = defineFlow({
    machine: setup({ actions: { ...effects } }).createMachine({
      id: 'unadvised',
      version: '1',
      initial: 'deciding',
      states: {
        deciding: { entry: { type: 'decision', params: () => request }, on: { 'decision.answered': 'done' } },
        done: { type: 'final' },
      },
    }),
    input: z.strictObject({}),
    events: {},
    accepted: { state: 'done', binding: () => ({}) },
  });
  const file = join(mkdtempSync(join(tmpdir(), 'automa-unadvised-')), 'run.jsonl');
  const run = startRun(flow, openLog(file), {}, 'run-1');

  assert.equal(await runSteps(run, { workers: {} }), 'waiting');
  assert.equal(run.snapshot().value, 'deciding');
});
