import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assign, createMachine, fromPromise, setup } from 'xstate';
import { z } from 'zod';
import { defineFlow } from '../src/kernel/flow.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import type { FlowEvent, LogEntry } from '../src/kernel/log.ts';
import { replay, ReplayError, runStarted } from '../src/kernel/replay.ts';

// Every effect of this flow fails the test if it runs. A replay must run none.
let effects = 0;
const machine = setup({
  actions: {
    review: () => {
      effects += 1;
      throw new Error('a replay called a worker');
    },
    publish: () => {
      effects += 1;
      throw new Error('a replay ran an action');
    },
  },
  guards: {
    sameCandidate: ({ context, event }) => event.candidate === context.candidate,
  },
}).createMachine({
  id: 'review',
  version: '1',
  context: ({ input }) => ({ candidate: (input as { candidate: string }).candidate, attempts: 0 }),
  initial: 'reviewing',
  states: {
    reviewing: {
      entry: { type: 'review', params: ({ context }: { context: { candidate: string } }) => ({ candidate: context.candidate }) },
      on: {
        'review.returned': [
          { guard: 'sameCandidate', target: 'deciding' },
          { target: 'reviewing', reenter: true, actions: assign({ attempts: ({ context }) => context.attempts + 1 }) },
        ],
      },
    },
    deciding: {
      on: {
        'judge.approved': { target: 'approved', actions: 'publish' },
        'judge.rejected': { target: 'rejected' },
      },
    },
    approved: { type: 'final' },
    rejected: { type: 'final' },
  },
});

const flow = defineFlow({
  machine,
  input: z.strictObject({ candidate: z.string() }),
  accepted: { state: 'approved', binding: (context) => ({ candidate: context.candidate }) },
  events: {
    'review.returned': z.strictObject({ candidate: z.string() }),
    'judge.approved': z.strictObject({}),
    'judge.rejected': z.strictObject({}),
  },
});

function entriesOf(...events: FlowEvent[]): LogEntry[] {
  return events.map((event, seq) => ({ seq, at: '2026-12-24T10:00:00.000Z', event }));
}

const started = runStarted(flow, { candidate: 'abc123' });
const approvedRun = entriesOf(
  started,
  { type: 'review.returned', candidate: 'other' },
  { type: 'review.returned', candidate: 'abc123' },
  { type: 'judge.approved' },
);

test('a replay rebuilds the state and the decisions of a run', () => {
  const { snapshot, decisions } = replay(flow, approvedRun);

  assert.equal(snapshot.value, 'approved');
  assert.equal(snapshot.status, 'done');
  assert.deepEqual(snapshot.context, { candidate: 'abc123', attempts: 1 });
  assert.deepEqual(
    decisions.map(({ seq, event, from, to }) => ({ seq, event, from, to })),
    [
      { seq: 0, event: 'run.started', from: null, to: 'reviewing' },
      { seq: 1, event: 'review.returned', from: 'reviewing', to: 'reviewing' },
      { seq: 2, event: 'review.returned', from: 'reviewing', to: 'deciding' },
      { seq: 3, event: 'judge.approved', from: 'deciding', to: 'approved' },
    ],
  );
  assert.deepEqual(decisions[0]?.effects, [{ type: 'review', params: { candidate: 'abc123' } }]);
  assert.deepEqual(decisions[3]?.effects, [{ type: 'publish', params: null }]);
});

test('LOG-006: the same log gives the same decisions every time', () => {
  const first = replay(flow, approvedRun);
  const second = replay(flow, approvedRun);

  assert.deepEqual(second.decisions, first.decisions);
  assert.deepEqual(second.snapshot.value, first.snapshot.value);
  assert.deepEqual(second.snapshot.context, first.snapshot.context);
});

test('LOG-006: a replay calls no worker and runs no action', async () => {
  effects = 0;
  replay(flow, approvedRun);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(effects, 0);
});

test('a replay from the file gives the state the run had', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'automa-replay-')), 'run.jsonl');
  const log = openLog(file);
  for (const entry of approvedRun) log.append(entry.event);

  const { snapshot } = replay(flow, readLog(file).entries);

  assert.equal(snapshot.value, 'approved');
});

test('a replay stops at the last recorded event of an unfinished run', () => {
  const { snapshot } = replay(flow, approvedRun.slice(0, 3));

  assert.equal(snapshot.value, 'deciding');
  assert.equal(snapshot.status, 'active');
});

test('LOG-007: an event the state does not allow makes the log invalid', () => {
  const skipped = entriesOf(started, { type: 'judge.approved' });

  assert.throws(
    () => replay(flow, skipped),
    (error: unknown) =>
      error instanceof ReplayError &&
      error.seq === 1 &&
      /does not allow "judge.approved" in state "reviewing"/.test(error.message),
  );
});

test('an event that is not valid by its definition makes the log invalid', () => {
  const untyped = entriesOf(started, { type: 'review.returned', candidate: 42 });
  const unknown = entriesOf(started, { type: 'review.skipped' });

  assert.throws(() => replay(flow, untyped), { name: 'ReplayError', seq: 1, message: /"review.returned" is not valid: candidate: / });
  assert.throws(() => replay(flow, unknown), /the flow defines no event "review.skipped"/);
});

test('LOG-007: an event after the final state makes the log invalid', () => {
  const late = entriesOf(...approvedRun.map((entry) => entry.event), { type: 'judge.rejected' });

  assert.throws(() => replay(flow, late), { name: 'ReplayError', seq: 4 });
});

test('a log of another flow or another version is refused', () => {
  const otherVersion = entriesOf({ ...started, version: '2' });
  const otherFlow = entriesOf({ ...started, flow: 'release' });

  assert.throws(() => replay(flow, otherVersion), /follows flow "review" version 2, not flow "review" version 1/);
  assert.throws(() => replay(flow, otherFlow), /follows flow "release" version 1/);
});

test('a flow that starts an actor itself is refused', () => {
  const starting = defineFlow({
    machine: createMachine({
      id: 'review',
      version: '1',
      initial: 'reviewing',
      states: { reviewing: { invoke: { src: fromPromise(async () => 'reviewed') } }, done: { type: 'final' } },
    }),
    input: z.null(),
    accepted: { state: 'done', binding: () => ({}) },
    events: {},
  });

  assert.throws(() => replay(starting, entriesOf(runStarted(starting))), /starts nothing itself/);
});

test('a run about something the flow does not define is refused', () => {
  const entries = entriesOf(runStarted(flow, { candidate: 42 }));

  assert.throws(() => replay(flow, entries), { name: 'ReplayError', seq: 0, message: /the input is not valid: candidate: / });
});

test('a log in another format is refused', () => {
  assert.throws(() => replay(flow, entriesOf({ ...started, format: 1 })), /the log has format 1, and this runtime reads format 2/);
  const { format: _, ...unversioned } = started;
  assert.throws(() => replay(flow, entriesOf(unversioned as FlowEvent)), /the log has format undefined/);
});

test('a run has an identifier, and no two runs have the same', () => {
  const other = runStarted(flow, { candidate: 'abc123' });
  const { run: _, ...unnamed } = started;

  assert.equal(replay(flow, entriesOf(started)).id, started.run);
  assert.notEqual(other.run, started.run);
  assert.throws(() => replay(flow, entriesOf(unnamed as FlowEvent)), /the run has no identifier/);
});

test('a run cannot be started twice', () => {
  assert.throws(() => replay(flow, entriesOf(started, started)), { name: 'ReplayError', seq: 1, message: /already started/ });
});

test('a log that does not start a run is refused', () => {
  assert.throws(() => replay(flow, []), /the log is empty/);
  assert.throws(() => replay(flow, entriesOf({ type: 'judge.approved' })), /a run starts with "run.started"/);
});
