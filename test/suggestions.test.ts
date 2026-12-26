// Suggestions: what a worker says about the process itself, kept in the log
// of the run and found across runs.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { suggestions } from '../src/commands.ts';
import { pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { suggestionsIn } from '../src/runtime/suggestions.ts';
import { eventsIn, feature, scene } from './helpers/scene.ts';

const missedSpec = { title: 'Give the reviewer the spec', text: 'I had to search for the spec of the changed capability. Name it in the inputs.' };
const slowChecks = { title: 'Run the type check first', text: 'The tests ran for a minute before a type error stopped them.' };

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

test('SUGGEST-004: the suggestions of every run are listed once each, oldest first, with where they came from', async () => {
  const first = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });
  await first.steps(suggesting(missedSpec, slowChecks));
  const second = first.rerun();
  await second.steps(suggesting());
  const third = first.rerun();
  await third.steps(suggesting(slowChecks));

  const { suggestions: found, unread } = suggestionsIn(first.repository.directory);

  assert.deepEqual(unread, []);
  assert.deepEqual(found.map(({ run, title, role, flow }) => ({ run, title, role, flow })), [
    { run: first.run.id, title: missedSpec.title, role: 'reviewer', flow: 'pr-review' },
    { run: first.run.id, title: slowChecks.title, role: 'reviewer', flow: 'pr-review' },
    { run: third.run.id, title: slowChecks.title, role: 'reviewer', flow: 'pr-review' },
  ]);
  assert.deepEqual(found.map(({ id }) => id), [`${first.run.id.slice(0, 8)}:3.1`, `${first.run.id.slice(0, 8)}:3.2`, `${third.run.id.slice(0, 8)}:3.1`]);
});

test('SUGGEST-004: a suggestion of a run that followed an earlier version of the flow is still listed', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  writeFileSync(made.file, readFileSync(made.file, 'utf8').replace(/"version":"\d+"/, '"version":"1"'));

  assert.deepEqual(suggestionsIn(made.repository.directory).suggestions.map(({ title }) => title), [missedSpec.title]);
});

test('SUGGEST-004: the command prints each suggestion, and says so when there is none', async () => {
  const made = scene(feature);
  const lines: string[] = [];
  const context = { repository: made.repository.directory, print: (line: string) => lines.push(line) };

  assert.equal(suggestions(context), 0);
  assert.match(lines.join('\n'), /^No run in \.automa\/runs\/ holds a suggestion\.$/);

  lines.length = 0;
  await made.steps(suggesting(missedSpec));
  assert.equal(suggestions(context), 0);
  assert.match(lines.join('\n'), /^[0-9a-f]{8}:3\.1  Give the reviewer the spec\n  I had to search .*\n  From the reviewer of a pr-review run, \d{4}-\d{2}-\d{2}\.\n$/);
});

test('SUGGEST-005: a log that cannot be read is named, and the suggestions of the other runs are still found', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  made.repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  const { suggestions: found, unread } = suggestionsIn(made.repository.directory);

  assert.deepEqual(unread, ['00000000-broken']);
  assert.equal(found.length, 1);
});
