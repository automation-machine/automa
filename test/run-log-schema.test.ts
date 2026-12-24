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
import { defineFlow } from '../src/kernel/flow.ts';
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
const next = { seq: 1, at: '2026-12-24T10:00:07.412Z', event: { type: 'review.returned', candidate: 'abc123' } };

test('the schema is for the format the code writes', () => {
  assert.equal(schema.$defs.runStarted.properties.format.const, LOG_FORMAT);
});

test('every line the code writes is valid by the schema', () => {
  const file = newFile();
  const log = openLog(file);
  log.append(runStarted(flow, { candidate: 'abc123' }));
  log.append({ type: 'review.returned', candidate: 'abc123' });
  log.append({ type: 'task.failed', role: 'reviewer', reason: 'other-input', issues: ['candidate: expected string'] });
  log.append(runStarted(defineFlow({ machine: createMachine({ id: 'unversioned' }), input: z.null(), events: {} })));

  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.equal(lines.length, 4);
  // The last line starts a run; it is valid only as the first line of a log.
  assert.equal(valid(JSON.parse(lines[0] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid(JSON.parse(lines[1] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid(JSON.parse(lines[2] ?? '')), true, JSON.stringify(valid.errors));
  assert.equal(valid({ ...JSON.parse(lines[3] ?? ''), seq: 0 }), true, JSON.stringify(valid.errors));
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
  ['a start in another format', [{ ...start, event: { ...start.event, format: 2 } }]],
  ['a failed task without a reason', [start, { ...next, event: { type: 'task.failed', role: 'reviewer', issues: [] } }]],
  ['a failed task with an unknown field', [start, { ...next, event: { type: 'task.failed', role: 'reviewer', reason: 'worker-failed', issues: [], by: 'me' } }]],
  ['a start without a flow', [{ ...start, event: { ...start.event, flow: undefined } }]],
];

for (const [name, lines] of broken) {
  test(`${name} is rejected by the schema and by the code`, () => {
    const written = lines.map((line) => JSON.parse(JSON.stringify(line)));
    assert.equal(written.every((line) => valid(line)), false, 'the schema accepts it');
    assert.equal(rejectedByCode(written), true, 'the code accepts it');
  });
}
