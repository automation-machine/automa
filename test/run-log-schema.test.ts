// Keeps docs/formats/run-log.schema.json and the code in agreement: what the
// code writes is valid by the schema, and what the schema rejects in a single
// line, the code rejects too.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { createMachine } from 'xstate';
import { z } from 'zod';
import { checkEvent, defineFlow } from '../src/kernel/flow.ts';
import { LOG_FORMAT, openLog, readLog } from '../src/kernel/log.ts';
import { replay, runStarted } from '../src/kernel/replay.ts';

const schema = JSON.parse(readFileSync(new URL('../docs/formats/run-log.schema.json', import.meta.url), 'utf8'));
const valid = new Ajv2020({ strict: true }).compile(schema);

const flow = defineFlow({
  machine: createMachine({
    id: 'review',
    version: '1',
    initial: 'reviewing',
    states: {
      reviewing: { on: { 'review.returned': 'done', 'task.failed': 'reviewing' } },
      done: { type: 'final' },
    },
  }),
  input: z.strictObject({ candidate: z.string() }),
  accepted: { state: 'done', binding: () => ({}) },
  events: { 'review.returned': z.strictObject({ candidate: z.string() }) },
});

function newFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'automa-schema-')), 'run.jsonl');
}

function rejectedByCode(lines: unknown[]): boolean {
  const file = newFile();
  writeFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join(''));
  try {
    replay(flow, readLog(file).entries);
    return false;
  } catch {
    return true;
  }
}

const start = { seq: 0, at: '2026-12-24T10:00:00.000Z', event: runStarted(flow, { candidate: 'abc123' }) };
const request = {
  point: 'approval',
  title: 'Approve the review',
  question: 'Is the candidate acceptable?',
  options: [
    { id: 'approve', label: 'Approve', effect: 'The run ends as approved.', for: ['Every check passed.'], against: ['One reviewer.'] },
    { id: 'reject', label: 'Reject', effect: 'The run ends as rejected.', for: ['It can be improved.'], against: ['It takes time.'] },
  ],
  evidence: { candidate: 'abc123' },
  risks: [],
  recommendation: { option: 'approve', reason: 'Every check passed.' },
  binding: { candidate: 'abc123' },
  mode: 'ask',
  judges: ['person'],
};
const answered = {
  seq: 1,
  at: '2026-12-24T10:00:09.000Z',
  event: { type: 'decision.answered', request, option: 'approve', by: { kind: 'person', name: 'Ada' }, through: 'cli', reason: 'It is fine.' },
};
const next = { seq: 1, at: '2026-12-24T10:00:07.412Z', event: { type: 'review.returned', candidate: 'abc123' } };

test('the schema is for the format the code writes', () => {
  assert.equal(schema.$defs.runStarted.properties.format.const, LOG_FORMAT);
});

test('every line the code writes is valid by the schema', () => {
  const file = newFile();
  const log = openLog(file);
  log.append(runStarted(flow, { candidate: 'abc123' }));
  log.append({ type: 'review.returned', candidate: 'abc123' });
  log.append({ type: 'task.failed', worker: { name: 'reviewer-1', harness: 'simulated', model: null }, role: 'reviewer', reason: 'other-input', issues: ['candidate: expected string'] });
  log.append(runStarted(defineFlow({
      machine: createMachine({ id: 'unversioned', initial: 'done', states: { done: { type: 'final' } } }),
      input: z.null(),
      events: {},
      accepted: { state: 'done', binding: () => ({}) },
    })));

  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 4);
  // The last line starts a run; it is valid only as the first line of a log.
  assert.equal(valid(JSON.parse(lines[0] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid(JSON.parse(lines[1] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid(JSON.parse(lines[2] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid({ ...JSON.parse(lines[3] ?? ''), seq: 0 }), true, JSON.stringify(valid.errors));
});

test('an answer as the code checks it is valid by the schema', () => {
  assert.equal(valid(answered), true, JSON.stringify(valid.errors));
  assert.deepEqual(checkEvent(flow, answered.event), { ok: true, event: answered.event });
});

test('how a person was recognized is valid by the schema and by the code, and only for a person', () => {
  const required = { ...request, person: 'verified' };
  const by = (recognized: unknown, kind = 'person', asked: object = request) => ({ ...answered, event: { ...answered.event, request: asked, by: { kind, name: 'Ada', recognized } } });
  const declared = { how: 'declared', from: 'git' };
  const verified = { how: 'verified', verifier: 'github', right: 'write', where: 'https://example.invalid/1' };

  for (const line of [by(declared), by(verified), by(verified, 'person', required)]) {
    assert.equal(valid(line), true, JSON.stringify(valid.errors));
    assert.deepEqual(checkEvent(flow, line.event), { ok: true, event: line.event });
  }
  for (const line of [by({ how: 'declared' }), by({ ...verified, right: '' }), by({ ...declared, verifier: 'github' }), by(declared, 'agent')]) {
    assert.equal(valid(line), false);
    assert.equal(checkEvent(flow, line.event).ok, false);
  }
});

test('an answer to a request without a recommendation is valid by the schema and by the code', () => {
  const unadvised = { ...answered, event: { ...answered.event, request: { ...answered.event.request, recommendation: null } } };

  assert.equal(valid(unadvised), true, JSON.stringify(valid.errors));
  assert.deepEqual(checkEvent(flow, unadvised.event), { ok: true, event: unadvised.event });
});

test('what a task used is valid by the schema and by the code, and only on the result of a task', () => {
  const usage = { cost: 0.05, input: 1200, output: 300, cached: null };
  const worker = { name: 'reviewer-1', harness: 'opencode', model: 'some/model' };
  const failed = { seq: 1, at: answered.at, event: { type: 'task.failed', worker, usage, role: 'reviewer', reason: 'worker-failed', issues: ['It stopped.'] } };

  assert.equal(valid(failed), true, JSON.stringify(valid.errors));
  assert.deepEqual(checkEvent(flow, failed.event), { ok: true, event: { type: 'task.failed', role: 'reviewer', reason: 'worker-failed', issues: ['It stopped.'], worker, usage } });
  assert.equal(checkEvent(flow, { ...failed.event, usage: { cost: -1, input: 0, output: 0, cached: 0 } }).ok, false);
  assert.equal(valid({ ...failed, event: { ...failed.event, usage: { cost: -1, input: 0, output: 0, cached: 0 } } }), false);
  assert.deepEqual(checkEvent(flow, { type: 'task.failed', usage, role: 'reviewer', reason: 'worker-failed', issues: [] }), { ok: false, issues: ['usage: only the result of a task has this field'] });
});

test('LOG-008: the reported models, or that none was reported, are valid by the schema and by the code, and a log without the field stays valid', () => {
  const worker = { name: 'reviewer-1', harness: 'claude-code', model: null };
  const returned = (fields: Record<string, unknown>) => ({ ...next, event: { ...next.event, worker, ...fields } });

  for (const line of [returned({ reportedModels: ['one-model', 'another[1m]'] }), returned({ reportedModels: null }), returned({})]) {
    assert.equal(valid(line), true, JSON.stringify(valid.errors));
    assert.deepEqual(checkEvent(flow, line.event), { ok: true, event: line.event });
    assert.equal(rejectedByCode([start, line]), false);
  }
  for (const reportedModels of [[], [''], [1], 'one-model']) {
    assert.equal(valid(returned({ reportedModels })), false, JSON.stringify(reportedModels));
    assert.equal(checkEvent(flow, returned({ reportedModels }).event).ok, false, JSON.stringify(reportedModels));
  }
  assert.deepEqual(checkEvent(flow, { ...next.event, reportedModels: null }), { ok: false, issues: ['reportedModels: only the result of a task has this field'] });
  const failed = { ...next, event: { type: 'task.failed', worker, reportedModels: ['one-model'], role: 'reviewer', reason: 'worker-failed', issues: [] } };
  assert.equal(valid(failed), true, JSON.stringify(valid.errors));
  assert.equal(rejectedByCode([start, failed]), false);
});

test('the example in the format document is a valid log', () => {
  const text = readFileSync(new URL('../docs/formats/run-log.md', import.meta.url), 'utf8');
  const example = /```json\n([\s\S]*?)```/.exec(text)?.[1] ?? '';
  const file = newFile();
  writeFileSync(file, example);

  const { entries, incomplete } = readLog(file);
  assert.equal(incomplete, 0);
  assert.equal(entries.length >= 2, true);
  for (const entry of entries) assert.equal(valid(entry), true, JSON.stringify(valid.errors));
});

const broken: [string, unknown[]][] = [
  ['a line without a time', [{ seq: 0, event: start.event }]],
  ['a time in another form', [{ ...start, at: '2026-12-24 10:00' }]],
  ['an unknown field beside the event', [{ ...start, by: 'worker' }]],
  ['an event without a type', [start, { ...next, event: { candidate: 'abc123' } }]],
  ['an event with an empty type', [start, { ...next, event: { type: '' } }]],
  ['a first line that does not start the run', [{ ...next, seq: 0 }]],
  ['a second start of the run', [start, { ...start, seq: 1 }]],
  ['a start without a format', [{ ...start, event: { ...start.event, format: undefined } }]],
  ['a start in another format', [{ ...start, event: { ...start.event, format: 1 } }]],
  ['a failed task without a reason', [start, { ...next, event: { type: 'task.failed', role: 'reviewer', issues: [] } }]],
  ['a failed task with an unknown field', [start, { ...next, event: { type: 'task.failed', role: 'reviewer', reason: 'worker-failed', issues: [], by: 'me' } }]],
  ['an answer without a reason', [start, { ...answered, event: { ...answered.event, reason: undefined } }]],
  ['an answer by an unknown kind of judge', [start, { ...answered, event: { ...answered.event, by: { kind: 'robot', name: 'R2' } } }]],
  ['an answer to a request with one option', [start, { ...answered, event: { ...answered.event, request: { ...request, options: [request.options[0]] } } }]],
  ['an answer to a request with an option that has no argument against it', [start, { ...answered, event: { ...answered.event, request: { ...request, options: request.options.map((option) => ({ ...option, against: [] })) } } }]],
  ['an answer to a request with an unknown field', [start, { ...answered, event: { ...answered.event, request: { ...request, urgent: true } } }]],
  ['a worker without a harness', [start, { ...next, event: { ...next.event, worker: { name: 'reviewer-1', model: null } } }]],
  ['a start without a run identifier', [{ ...start, event: { ...start.event, run: undefined } }]],
  ['a start without a flow', [{ ...start, event: { ...start.event, flow: undefined } }]],
];

for (const [name, lines] of broken) {
  test(`${name} is rejected by the schema and by the code`, () => {
    const written = lines.map((line) => JSON.parse(JSON.stringify(line)));
    assert.equal(written.every((line) => valid(line)), false, 'the schema accepts it');
    assert.equal(rejectedByCode(written), true, 'the code accepts it');
  });
}
