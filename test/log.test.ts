import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LogError, openLog, readLog } from '../src/kernel/log.ts';

const at = '2026-12-24T10:00:00.000Z';
const now = () => new Date(at);

function newFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'automa-log-')), 'run.jsonl');
}

test('LOG-001: an appended event is read back with its order and time', () => {
  const file = newFile();
  const log = openLog(file, { now });
  log.append({ type: 'run.started', flow: 'review' });
  log.append({ type: 'review.returned', candidate: 'abc123' });

  const expected = [
    { seq: 0, at, event: { type: 'run.started', flow: 'review' } },
    { seq: 1, at, event: { type: 'review.returned', candidate: 'abc123' } },
  ];
  assert.deepEqual(readLog(file), { entries: expected, incomplete: 0 });
  assert.deepEqual(log.entries(), expected);
});

test('a log that does not exist yet is empty', () => {
  assert.deepEqual(readLog(newFile()), { entries: [], incomplete: 0 });
});

test('each event is one line of JSON', () => {
  const file = newFile();
  const log = openLog(file, { now });
  log.append({ type: 'run.started' });
  log.append({ type: 'note', text: 'line one\nline two' });

  const text = readFileSync(file, 'utf8');
  assert.equal(text.endsWith('\n'), true);
  assert.equal(text.split('\n').length, 3);
});

test('a reopened log continues where it stopped', () => {
  const file = newFile();
  openLog(file, { now }).append({ type: 'run.started' });

  const entry = openLog(file, { now }).append({ type: 'review.returned' });

  assert.equal(entry.seq, 1);
  assert.deepEqual(readLog(file).entries.map((each) => each.event.type), ['run.started', 'review.returned']);
});

test('LOG-002: a line that was interrupted while it was written was never recorded', () => {
  const file = newFile();
  openLog(file, { now }).append({ type: 'run.started' });
  appendFileSync(file, '{"seq":1,"at":"2026-12-24T10:0');

  const read = readLog(file);
  assert.equal(read.entries.length, 1);
  assert.equal(read.incomplete > 0, true);

  const log = openLog(file, { now });
  log.append({ type: 'review.returned' });
  assert.deepEqual(readLog(file), {
    entries: [
      { seq: 0, at, event: { type: 'run.started' } },
      { seq: 1, at, event: { type: 'review.returned' } },
    ],
    incomplete: 0,
  });
});

test('LOG-003: a damaged line inside the log is an error', () => {
  const file = newFile();
  writeFileSync(file, '{"seq":0,"at":"' + at + '","event":{"type":"run.started"}}\nnot json\n');

  assert.throws(() => readLog(file), { name: 'LogError', message: /line 2: not valid JSON/ });
  assert.throws(() => openLog(file), LogError);
});

test('LOG-003: a removed or reordered line is an error', () => {
  const file = newFile();
  const log = openLog(file, { now });
  log.append({ type: 'run.started' });
  log.append({ type: 'review.returned' });
  log.append({ type: 'tests.passed' });
  const [first, , third] = readFileSync(file, 'utf8').split('\n');
  writeFileSync(file, `${first}\n${third}\n`);

  assert.throws(() => readLog(file), { name: 'LogError', message: /line 2: expected seq 1, found 2/ });
});

test('LOG-003: a line that is JSON but not an entry is an error', () => {
  const file = newFile();
  writeFileSync(file, '{"seq":0,"at":"' + at + '","event":"run.started"}\n');

  assert.throws(() => readLog(file), { name: 'LogError', message: /line 1: not a log entry/ });
});

test('a line with an unknown field or a time in another form is an error', () => {
  const file = newFile();
  writeFileSync(file, '{"seq":0,"at":"' + at + '","event":{"type":"run.started"},"by":"worker"}\n');
  assert.throws(() => readLog(file), /line 1: not a log entry/);

  writeFileSync(file, '{"seq":0,"at":"24 December 2026","event":{"type":"run.started"}}\n');
  assert.throws(() => readLog(file), /line 1: not a log entry/);
});

test('LOG-004: an event that JSON cannot record is refused and nothing is written', () => {
  const file = newFile();
  const log = openLog(file, { now });
  log.append({ type: 'run.started' });

  assert.throws(() => log.append({ type: 'tests.ran', duration: Number.NaN }), LogError);
  assert.throws(() => log.append({ type: 'tests.ran', finished: new Date(at) }), LogError);
  assert.throws(() => log.append({ type: 'tests.ran', report: undefined }), LogError);
  assert.equal(readLog(file).entries.length, 1);
});
