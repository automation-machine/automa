import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { defineFlow, effects, eventSchemas, ownFields } from '../src/kernel/flow.ts';
import type { Task } from '../src/kernel/flow.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import { replay } from '../src/kernel/replay.ts';
import { EventRefused, resumeRun, startRun } from '../src/kernel/run.ts';
import { RunnerError, runSteps } from '../src/kernel/runner.ts';
import type { Worker, WorkerTask } from '../src/kernel/runner.ts';
import { scripted } from '../src/kernel/simulated.ts';

type Input = { candidate: string; attempts: number };

// A review flow in small: a reviewer reviews, a judge decides. A review that
// is not valid is asked for again until the attempts are used up.
const machine = setup({
  types: {} as { context: Input & { failed: number }; input: Input },
  actions: { ...effects },
  guards: {
    attemptsLeft: ({ context }) => context.failed + 1 < context.attempts,
  },
}).createMachine({
  id: 'review',
  version: '1',
  context: ({ input }) => ({ ...input, failed: 0 }),
  initial: 'reviewing',
  states: {
    reviewing: {
      entry: {
        type: 'task',
        params: ({ context }): Task => ({
          role: 'reviewer',
          objective: 'Review the candidate against its base',
          inputs: { candidate: context.candidate },
          permissions: ['read'],
          binding: { candidate: context.candidate },
          timeoutMs: 200,
          result: 'review.returned',
        }),
      },
      on: {
        'review.returned': { target: 'deciding' },
        'task.failed': [
          { guard: 'attemptsLeft', target: 'reviewing', reenter: true, actions: assign({ failed: ({ context }) => context.failed + 1 }) },
          { target: 'stopped' },
        ],
      },
    },
    deciding: {
      on: { 'judge.approved': { target: 'approved' }, 'judge.rejected': { target: 'rejected' } },
    },
    approved: { type: 'final' },
    rejected: { type: 'final' },
    stopped: { type: 'final' },
  },
});

const flow = defineFlow({
  machine,
  input: z.strictObject({ candidate: z.string(), attempts: z.int().min(1) }),
  accepted: { state: 'approved', binding: (context) => ({ candidate: context.candidate }) },
  events: {
    'review.returned': z.strictObject({
      candidate: z.string(),
      findings: z.array(z.strictObject({ file: z.string(), text: z.string() })),
    }),
    'judge.approved': z.strictObject({}),
    'judge.rejected': z.strictObject({}),
  },
});

const simulated = { name: 'scripted', harness: 'simulated', model: null };
const input: Input = { candidate: 'abc123', attempts: 3 };
const review = { candidate: 'abc123', findings: [{ file: 'src/a.ts', text: 'Unused import' }] };

function newLog() {
  const file = join(mkdtempSync(join(tmpdir(), 'automa-run-')), 'run.jsonl');
  return { file, log: openLog(file) };
}

function typesIn(file: string): string[] {
  return readLog(file).entries.map((entry) => entry.event.type);
}

test('the runner hands the task to the worker and records a valid result', async () => {
  const { file, log } = newLog();
  const reviewer = scripted(review);
  const run = startRun(flow, log, input);

  const status = await runSteps(run, { workers: { reviewer } });

  assert.equal(status, 'waiting');
  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'review.returned']);
  assert.deepEqual(readLog(file).entries[1]?.event, { ...review, type: 'review.returned', worker: simulated, reportedModels: null });
});

test('a task states its objective, inputs, permissions and the form of its result', async () => {
  const { log } = newLog();
  const reviewer = scripted(review);
  await runSteps(startRun(flow, log, input), { workers: { reviewer } });

  const [task] = reviewer.tasks;
  assert.equal(task?.role, 'reviewer');
  assert.equal(task?.objective, 'Review the candidate against its base');
  assert.deepEqual(task?.inputs, { candidate: 'abc123' });
  assert.deepEqual(task?.permissions, ['read']);

  // The form leaves out what the runtime fills in itself: the candidate the task was for.
  const form = new Ajv2020({ strict: true }).compile(task?.form ?? {});
  assert.equal(form({ findings: review.findings }), true);
  assert.equal(form({}), false);
  assert.deepEqual(Object.keys(eventSchemas(flow)['review.returned']?.properties as object), ['candidate', 'findings']);
  assert.deepEqual(Object.keys(task?.form?.properties as object), ['findings']);
});

test('a worker that returns "done" takes the run nowhere', async () => {
  const { file, log } = newLog();
  const run = startRun(flow, log, { ...input, attempts: 1 });

  const status = await runSteps(run, { workers: { reviewer: scripted('done') } });

  assert.equal(status, 'done');
  assert.equal(run.snapshot().value, 'stopped');
  assert.deepEqual(readLog(file).entries[1]?.event, {
    type: 'task.failed',
    worker: simulated,
    reportedModels: null,
    role: 'reviewer',
    reason: 'invalid-result',
    issues: ['the result is not an object'],
  });
});

test('a result that is not valid is recorded as a failure with what was wrong', async () => {
  const { file, log } = newLog();
  const reviewer = scripted({ candidate: 'abc123' }, { ...review, approved: true }, review);
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer } });

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'task.failed', 'task.failed', 'review.returned']);
  const [, first, second] = readLog(file).entries;
  assert.match(String((first?.event.issues as string[])[0]), /^findings: /);
  assert.match(String((second?.event.issues as string[])[0]), /approved/);
  assert.equal(reviewer.tasks.length, 3);
});

test('a worker that fails is recorded and asked again', async () => {
  const { file, log } = newLog();
  const reviewer = scripted(() => {
    throw new Error('The model did not answer');
  }, review);
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer } });

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(readLog(file).entries[1]?.event, {
    type: 'task.failed',
    worker: simulated,
    reportedModels: null,
    role: 'reviewer',
    reason: 'worker-failed',
    issues: ['The model did not answer'],
  });
});

test('a step that fails repeatedly stops the run at the limit', async () => {
  const { file, log } = newLog();
  const reviewer = scripted('done', 'done', 'done', review);
  const run = startRun(flow, log, input);

  const status = await runSteps(run, { workers: { reviewer } });

  assert.equal(status, 'done');
  assert.equal(run.snapshot().value, 'stopped');
  assert.equal(reviewer.tasks.length, 3);
  assert.deepEqual(typesIn(file), ['run.started', 'task.failed', 'task.failed', 'task.failed']);
});

test('a result that names another input than the task gave is rejected', async () => {
  const { file, log } = newLog();
  const reviewer = scripted({ ...review, candidate: 'def456' }, review);
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer } });

  assert.deepEqual(typesIn(file), ['run.started', 'task.failed', 'review.returned']);
  assert.deepEqual(readLog(file).entries[1]?.event, {
    type: 'task.failed',
    worker: simulated,
    reportedModels: null,
    role: 'reviewer',
    reason: 'other-input',
    issues: ['candidate: the result names "def456", and the task was for "abc123"'],
  });
});

test('a result that does not name its input gets it from the runtime', async () => {
  const { file, log } = newLog();
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer: scripted({ findings: review.findings }) } });

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(readLog(file).entries[1]?.event, { ...review, type: 'review.returned', worker: simulated, reportedModels: null });
});

test('a flow whose event has no place for what the task binds it to is a fault, and nothing is recorded', async () => {
  const findings = z.array(z.unknown());
  const { validate, vendor, version } = z.object({ findings })['~standard'];
  const definitions = [
    // One refuses a field it does not know, one drops it. Both say so in their JSON Schema, so no worker is asked.
    { definition: z.strictObject({ findings }), message: /asks for a task that is not valid: binding: "review.returned" has no field "candidate"/, asked: 0 },
    { definition: z.object({ findings }), message: /asks for a task that is not valid: binding: "review.returned" has no field "candidate"/, asked: 0 },
    // One drops it and gives no JSON Schema, so it is found on the result.
    { definition: { '~standard': { validate, vendor, version } }, message: /The task binds its result to "candidate", and the definition of "review.returned" does not keep it/, asked: 1 },
  ];
  for (const { definition, message, asked } of definitions) {
    const { file, log } = newLog();
    const reviewer = scripted(review);
    const run = startRun(defineFlow({ ...flow, events: { ...flow.events, 'review.returned': definition } }), log, input);

    await assert.rejects(runSteps(run, { workers: { reviewer } }), { name: 'RunnerError', message });
    assert.equal(reviewer.tasks.length, asked);
    assert.deepEqual(typesIn(file), ['run.started']);
  }
});

test('a run about something the flow does not define is not started', () => {
  const { file, log } = newLog();

  assert.throws(() => startRun(flow, log, { candidate: 'abc123', attempts: 0 }), /The input is not valid: attempts: /);
  assert.deepEqual(typesIn(file), []);
});

test('the log names the worker that performed a task, and a worker cannot name another', async () => {
  const { file, log } = newLog();
  const claimed = { ...review, worker: { name: 'someone-else', harness: 'person', model: null } };
  const reviewer = Object.assign(() => claimed, { identity: { name: 'reviewer-1', harness: 'claude-code', model: 'claude-sonnet-5-6' } });
  const plain = () => review;

  await runSteps(startRun(flow, log, input), { workers: { reviewer } });
  const other = newLog();
  await runSteps(startRun(flow, other.log, input), { workers: { reviewer: plain } });

  assert.deepEqual(readLog(file).entries[1]?.event.worker, { name: 'reviewer-1', harness: 'claude-code', model: 'claude-sonnet-5-6' });
  assert.deepEqual(readLog(other.file).entries[1]?.event.worker, { name: 'reviewer', harness: 'function', model: null });
});

test('a worker that does not answer in time has failed, and is told to stop', async () => {
  const { file, log } = newLog();
  let stopped = false;
  const slow = (_: unknown, { signal }: { signal: AbortSignal }) =>
    new Promise((resolve) => {
      signal.addEventListener('abort', () => (stopped = true));
      setTimeout(() => resolve(review), 5_000).unref();
    });
  const run = startRun(flow, log, { ...input, attempts: 1 });

  await runSteps(run, { workers: { reviewer: slow } });

  assert.equal(run.snapshot().value, 'stopped');
  assert.equal(stopped, true);
  assert.deepEqual(readLog(file).entries[1]?.event.issues, ['The worker did not answer within 200 ms']);
});

test('a worker cannot choose which event its result becomes', async () => {
  const { file, log } = newLog();
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer: scripted({ ...review, type: 'judge.approved' }) } });

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'review.returned']);
});

test('a worker cannot change the task the runtime holds', async () => {
  const { log } = newLog();
  const reviewer = scripted((task: WorkerTask) => {
    task.permissions.push('write');
    task.inputs.candidate = 'other';
    return 'done';
  }, review);
  await runSteps(startRun(flow, log, input), { workers: { reviewer } });

  assert.deepEqual(reviewer.tasks[1]?.permissions, ['read']);
  assert.deepEqual(reviewer.tasks[1]?.inputs, { candidate: 'abc123' });
});

test('the runner waits at a state that asks for nothing, and an event from outside moves it on', async () => {
  const { log } = newLog();
  const run = startRun(flow, log, input);
  const workers = { reviewer: scripted(review) };
  await runSteps(run, { workers });

  run.record({ type: 'judge.approved' });

  assert.equal(await runSteps(run, { workers }), 'done');
  assert.equal(run.snapshot().value, 'approved');
});

test('an event the state does not allow is refused and nothing is recorded', () => {
  const { file, log } = newLog();
  const run = startRun(flow, log, input);

  assert.throws(() => run.record({ type: 'judge.approved' }), EventRefused);
  assert.throws(() => run.record({ type: 'review.returned', candidate: 42 }), /"review.returned" is not valid: candidate: /);
  assert.throws(() => run.record({ type: 'review.skipped' }), /the flow defines no event "review.skipped"/);
  assert.throws(() => run.record({ type: 'run.started' }), /already started/);
  assert.deepEqual(typesIn(file), ['run.started']);
  assert.equal(run.snapshot().value, 'reviewing');
});

test('a run that was interrupted is taken up from its log', async () => {
  const { file, log } = newLog();
  // The first process records one failed attempt and is gone before the next.
  startRun(flow, log, input).record({ type: 'task.failed', role: 'reviewer', reason: 'worker-failed', issues: ['Interrupted'] });

  const reviewer = scripted(review);
  const run = resumeRun(flow, openLog(file));
  assert.equal(run.snapshot().value, 'reviewing');
  assert.equal(run.snapshot().context.failed, 1);

  await runSteps(run, { workers: { reviewer } });

  assert.equal(run.snapshot().value, 'deciding');
  assert.equal(reviewer.tasks.length, 1);
  assert.deepEqual(run.decisions(), replay(flow, readLog(file).entries).decisions);
});

test('a role without a worker is a fault in the configuration, not an event', async () => {
  const { file, log } = newLog();
  const run = startRun(flow, log, input);

  await assert.rejects(runSteps(run, { workers: {} }), RunnerError);
  assert.deepEqual(typesIn(file), ['run.started']);
});

test('a flow cannot define an event of the runtime', () => {
  assert.throws(() => defineFlow({ machine, input: z.null(), accepted: flow.accepted, events: { 'task.failed': z.strictObject({}) } }), /event of the runtime/);
});

test('only the runtime gives an event a worker, and only the result of a task has one', () => {
  const { log } = newLog();
  const run = startRun(flow, log, input);
  const worker = { name: 'reviewer-1', harness: 'person', model: null };

  assert.throws(() => run.record({ ...review, type: 'review.returned', worker: { name: 'reviewer-1' } }), /worker: expected a name, a harness and a model/);
  assert.throws(() => run.record({ type: 'decision.answered', worker }), /worker: not a field of "decision.answered"/);
  run.record({ ...review, type: 'review.returned', worker });
  assert.equal(run.snapshot().value, 'deciding');
});

test('a flow names a final state as its accepted state', () => {
  const binding = () => ({});

  assert.throws(() => defineFlow({ ...flow, accepted: { state: 'deciding', binding } }), /"deciding" is not a final state/);
  assert.throws(() => defineFlow({ ...flow, accepted: { state: 'merged', binding } }), /"merged" is not a final state/);
});

test('a log that already holds a run cannot start another', () => {
  const { log } = newLog();
  startRun(flow, log, input);

  assert.throws(() => startRun(flow, log, input), /already holds a run/);
});

test('a worker cannot state what its task used: only what the harness reported to the runtime is recorded', async () => {
  const { file, log } = newLog();
  const stating = scripted({ ...review, usage: { cost: 0, input: 0, output: 0, cached: 0 } });

  await runSteps(startRun(flow, log, { ...input, attempts: 1 }), { workers: { reviewer: stating } });

  const failed = readLog(file).entries.at(-1)?.event;
  assert.equal(failed?.type, 'task.failed');
  assert.deepEqual(failed?.issues, ['usage: a worker cannot state this field']);
});

test('LOG-010: a worker whose answer states the reported models has failed with a result that is not valid, and the models it stated are not recorded', async () => {
  // A worker that states them without a harness that reported any.
  const plain = newLog();
  const stating = scripted({ ...review, reportedModels: ['claimed-model'] });
  await runSteps(startRun(flow, plain.log, { ...input, attempts: 1 }), { workers: { reviewer: stating } });

  // A worker whose harness reported another name than the answer states.
  const reporting = newLog();
  const claiming: Worker = (_task, context) => {
    context.reportModels?.(['served-model']);
    return { ...review, reportedModels: ['claimed-model'] };
  };
  await runSteps(startRun(flow, reporting.log, { ...input, attempts: 1 }), { workers: { reviewer: claiming } });

  for (const [file, recorded] of [[plain.file, null], [reporting.file, ['served-model']]] as const) {
    const failed = readLog(file).entries.at(-1)?.event;
    assert.equal(failed?.type, 'task.failed');
    assert.equal(failed?.reason, 'invalid-result');
    assert.deepEqual(failed?.issues, ['reportedModels: a worker cannot state this field']);
    assert.deepEqual(failed?.reportedModels, recorded);
    assert.equal(readFileSync(file, 'utf8').includes('claimed-model'), false);
  }
});

test('LOG-009: a report without a name is recorded as no report, and a flow cannot define the field of the models', async () => {
  const { file, log } = newLog();
  const nameless: Worker = (_task, context) => {
    context.reportModels?.(['']);
    return review;
  };
  const run = startRun(flow, log, input);

  await runSteps(run, { workers: { reviewer: nameless } });

  assert.equal(readLog(file).entries[1]?.event.reportedModels, null);
  assert.throws(() => run.record({ type: 'judge.approved', reportedModels: null }), /reportedModels: only the result of a task has this field|reportedModels: an event of a flow cannot define this field/);
  assert.deepEqual(ownFields({ type: 'review.returned', worker: simulated, reportedModels: ['some-model'], candidate: 'abc123' }), { candidate: 'abc123' });
});
