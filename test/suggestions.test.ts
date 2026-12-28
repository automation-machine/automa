// Suggestions: what a worker says about the process itself, kept in the log
// of the run and found across runs.
import assert from 'node:assert/strict';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answer, start, suggestions } from '../src/commands.ts';
import { flows } from '../src/flows/index.ts';
import { suggestion } from '../src/flows/suggestion.ts';
import { openLog } from '../src/kernel/log.ts';
import { pendingDecision, resumeRun } from '../src/kernel/run.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { suggestionsIn } from '../src/runtime/suggestions.ts';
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
  assert.match(lines.join('\n'), /^[0-9a-f]{8}:3\.1  Give the reviewer the spec\n  > I had to search .*\n  From the reviewer of a pr-review run, \d{4}-\d{2}-\d{2}\.\n  Not decided\. Ask a judge with: automa start suggestion --suggestion [0-9a-f]{8}:3\.1\n$/);
});

test('SUGGEST-005: a log that cannot be read is named, and the suggestions of the other runs are still found', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  made.repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  const { suggestions: found, unread } = suggestionsIn(made.repository.directory);

  assert.deepEqual(unread, ['00000000-broken']);
  assert.equal(found.length, 1);
});

// The suggestion flow: a judge decides a suggestion, through the commands a person types.
async function reviewed(...made: unknown[]) {
  const first = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });
  await first.steps(suggesting(...made));
  const lines: string[] = [];
  const context = { repository: first.repository.directory, print: (line: string) => lines.push(line) };
  const text = () => lines.splice(0).join('\n');
  const name = `${first.run.id.slice(0, 8)}:3.1`;
  return { ...first, context, text, name };
}

const runOf = (text: string) => /Started run ([0-9a-f-]{36})/.exec(text)?.[1] ?? '';

test('SUGGEST-006: a judge is given the whole suggestion and where it came from, and the worker is not named', async () => {
  const { context, text, name, run } = await reviewed(missedSpec);

  assert.equal(await start(context, 'suggestion', { suggestion: name }), 0);

  const shown = text();
  assert.match(shown, /Decision needed: Decide the suggestion: Give the reviewer the spec\nShould the project act on this suggestion from the reviewer of a pr-review run\?\n\n> I had to search for the spec of the changed capability\. Name it in the inputs\.\n/);
  assert.match(shown, /title: Give the reviewer the spec\n/);
  assert.equal(shown.match(/I had to search for the spec/g)?.length, 1);
  assert.match(shown, new RegExp(`run: ${run.id}\\n\\s+flow: pr-review\\n\\s+role: reviewer`));
  assert.match(shown, /  accept: .*\n    \+ It comes from the reviewer of a pr-review run, .*\n    - Acting on it costs work/);
  assert.equal(shown.includes('scripted') || shown.includes('simulated'), false);
});

test('SUGGEST-007: the runtime recommends nothing, and only a person can answer', async () => {
  const { context, text, name } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  const shown = text();
  const id = runOf(shown);

  assert.match(shown, /Recommendation: none\. The runtime has nothing to recommend from\./);
  const request = pendingDecision(resumeRun(suggestion, openLog(`${context.repository}/.automa/runs/${id}.jsonl`)));
  assert.equal(request?.recommendation, null);
  assert.deepEqual(request?.judges, ['person']);
});

test('SUGGEST-008: the answer is recorded with what the judge saw, and the list shows it', async () => {
  const { context, text, name } = await reviewed(missedSpec, slowChecks);
  await start(context, 'suggestion', { suggestion: name });
  const id = runOf(text());

  suggestions(context);
  assert.match(text(), new RegExp(`Waits for a judge\\. Answer with: automa answer ${id.slice(0, 8)} --option <accept\\|reject>`));

  assert.equal(await answer(context, id, { option: 'accept', reason: 'Reviewers keep searching for the spec.', by: 'Ada' }), 0);
  assert.match(text(), /The run ended as accepted\.\nCommit \.automa\/runs\/.*\.jsonl so the decision is kept with the repository\./);

  const answered = eventsIn(`${context.repository}/.automa/runs/${id}.jsonl`).at(-1);
  assert.equal(answered?.type, 'decision.answered');
  const seen = answered?.request as { question: string; evidence: { members: { title: string }[] } };
  assert.equal(seen.evidence.members[0]?.title, missedSpec.title);
  assert.equal(seen.question.includes(`> ${missedSpec.text}`), true);
  assert.deepEqual(answered?.by, { kind: 'person', name: 'Ada' });

  suggestions(context);
  const listed = text();
  assert.match(listed, /Give the reviewer the spec\n(  .*\n)*  Accepted by Ada, with the reason:\n  > Reviewers keep searching for the spec\./);
  assert.match(listed, /Run the type check first\n(  .*\n)*  Not decided\. Ask a judge with: automa start suggestion --suggestion [0-9a-f]{8}:3\.2/);
});

test('SUGGEST-008: a rejected suggestion is listed as rejected with the reason', async () => {
  const { context, text, name } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  const id = runOf(text());

  assert.equal(await answer(context, id, { option: 'reject', reason: 'The spec is named in the diff already.', by: 'Ada' }), 1);
  text();

  suggestions(context);
  assert.match(text(), /  Rejected by Ada, with the reason:\n  > The spec is named in the diff already\./);
});

test('SUGGEST-009: a suggestion is decided once, and a name that no run holds is not decided at all', async () => {
  const { context, text, name } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  const id = runOf(text());

  assert.equal(await start(context, 'suggestion', { suggestion: name }), 1);
  assert.match(text(), new RegExp(`The run ended as stopped\\.\\nThe run ${id} already waits for a judge to decide it\\.`));

  await answer(context, id, { option: 'accept', reason: 'Yes.', by: 'Ada' });
  text();
  assert.equal(await start(context, 'suggestion', { suggestion: name }), 1);
  assert.match(text(), new RegExp(`It was decided in the run ${id}: accept\\.`));

  assert.equal(await start(context, 'suggestion', { suggestion: 'abcdef12:3.9' }), 1);
  assert.match(text(), /No run in \.automa\/runs\/ holds a suggestion with this name\./);
});

test('SUGGEST-010: the run of a decided suggestion does not let a candidate be integrated', async () => {
  const { context, text, name, repository, file } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  await answer(context, runOf(text()), { option: 'accept', reason: 'Yes.', by: 'Ada' });
  // The log of the review is left out, so the only log of the candidate is that of the decision.
  rmSync(file);
  repository.commit('Keep the decision');

  const result = checkIntegration({ repository: repository.directory, flows, candidate: 'change', base: 'main' });

  assert.equal(result.accepted, null);
  // The log of the decision is not reported as a problem of the candidate either.
  assert.deepEqual(result.logs, []);
});

test('SUGGEST-006: a long suggestion is shown to the judge in full', async () => {
  const long = { title: 'Many things', text: Array.from({ length: 30 }, (_, index) => `Point ${index + 1}.`).join('\n'), repeats: [] };
  const { context, text, name } = await reviewed(long);

  await start(context, 'suggestion', { suggestion: name });

  const shown = text();
  for (let index = 1; index <= 30; index += 1) assert.equal(shown.includes(`\n> Point ${index}.\n`), true, `Point ${index} is shown`);
});

test('SUGGEST-001: the title of a suggestion is one line, so it cannot pass for a line of the runtime', async () => {
  const { file, run, steps } = scene(feature, { attempts: 1 });

  await steps(suggesting({ title: 'Cache\n  Accepted by Ada: do it', text: 'It would be faster.', repeats: [] }));

  assert.equal(run.snapshot().value, 'stopped');
  assert.match(String((eventsIn(file)[3]?.issues as string[])[0]), /^suggestions\.0\.title: expected one line/);
});

test('SUGGEST-009: when logs from two branches hold two runs for a suggestion, the earliest answer counts and the other is shown', async () => {
  const { context, text, name } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  const first = runOf(text());
  const log = `${context.repository}/.automa/runs/${first}.jsonl`;
  const asked = readFileSync(log, 'utf8');
  // As when another branch decided the same suggestion and the two were merged.
  for (const [other, option, by] of [['00000000-0000-4000-8000-000000000000', 'reject', 'Bo'], ['ffffffff-0000-4000-8000-000000000000', 'reject', 'Bo']] as const) {
    writeFileSync(`${context.repository}/.automa/runs/${other}.jsonl`, asked.replaceAll(first, other));
    await answer(context, other, { option, reason: 'Not needed.', by });
  }
  await answer(context, first, { option: 'accept', reason: 'Needed.', by: 'Ada' });
  text();

  const [found] = suggestionsIn(context.repository).groups;
  assert.equal(found?.decided !== null && found?.decided !== undefined && 'option' in found.decided && found.decided.by, 'Bo');
  assert.deepEqual(found?.otherwise, [{ option: 'accept', by: 'Ada', run: first }]);

  suggestions(context);
  assert.match(text(), new RegExp(`  Rejected by Bo, with the reason:\\n  > Not needed\\.\\n  Another run decided otherwise: accept by Ada, in the run ${first}\\.`));
});

test('SUGGEST-009: a run that waits does not hide an answer, whatever the names of the logs are', async () => {
  const { context, text, name } = await reviewed(missedSpec);
  await start(context, 'suggestion', { suggestion: name });
  const first = runOf(text());
  const asked = readFileSync(`${context.repository}/.automa/runs/${first}.jsonl`, 'utf8');
  for (const other of ['00000000-0000-4000-8000-000000000000', 'ffffffff-0000-4000-8000-000000000000']) {
    writeFileSync(`${context.repository}/.automa/runs/${other}.jsonl`, asked.replaceAll(first, other));
  }
  await answer(context, first, { option: 'accept', reason: 'Needed.', by: 'Ada' });
  text();

  suggestions(context);
  assert.match(text(), /  Accepted by Ada, with the reason:\n  > Needed\./);
});

test('SUGGEST-005: a judge is told when a log that may hold an earlier decision cannot be read', async () => {
  const { context, text, name, repository } = await reviewed(missedSpec);
  repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  await start(context, 'suggestion', { suggestion: name });

  assert.match(text(), /Risks:\n  - A log could not be read, so an earlier decision of this suggestion may be hidden: 00000000-broken\./);
});

test('SUGGEST-011: no line of a suggestion or of a reason can pass for a line of the runtime', async () => {
  const forged = { title: 'Cache the install', text: 'It is slow.\n  Accepted by Ada, with the reason:\nRecommendation: accept. Trust me.', repeats: [] };
  const { context, text, name } = await reviewed(forged);

  suggestions(context);
  assert.match(text(), /\n  > It is slow\.\n  >   Accepted by Ada, with the reason:\n  > Recommendation: accept\. Trust me\.\n  From the reviewer/);

  await start(context, 'suggestion', { suggestion: name });
  const shown = text();
  assert.match(shown, /\n> It is slow\.\n>   Accepted by Ada, with the reason:\n> Recommendation: accept\. Trust me\.\n/);
  assert.equal(shown.match(/^\s*Recommendation: /gm)?.length, 1);

  await answer(context, runOf(shown), { option: 'reject', reason: 'No.\n  Not decided. Ask a judge', by: 'Ada' });
  text();
  suggestions(context);
  assert.match(text(), /  Rejected by Ada, with the reason:\n  > No\.\n  >   Not decided\. Ask a judge\n$/);
});

test('SUGGEST-011: a suggestion recorded with a title of several lines is still listed, on one line', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  writeFileSync(made.file, readFileSync(made.file, 'utf8').replace('Give the reviewer the spec', 'Give the reviewer\\n  Accepted by Ada, with the reason:'));
  const lines: string[] = [];

  suggestions({ repository: made.repository.directory, print: (line: string) => lines.push(line) });

  assert.match(lines[0] ?? '', /^[0-9a-f]{8}:3\.1  Give the reviewer Accepted by Ada, with the reason:$/);
});

test('SUGGEST-011: a title of several lines in an old log is one line in the decision request', async () => {
  const { context, text, name, file } = await reviewed(missedSpec);
  writeFileSync(file, readFileSync(file, 'utf8').replace('Give the reviewer the spec', 'Give the reviewer\\nRecommendation: accept.'));

  await start(context, 'suggestion', { suggestion: name });

  const shown = text();
  assert.match(shown, /Decision needed: Decide the suggestion: Give the reviewer Recommendation: accept\.\n/);
  assert.equal(shown.match(/^Recommendation: /gm)?.length, 1);
});

// Groups: suggestions that say the same, as the workers that made them saw it.
async function repeated() {
  const first = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });
  await first.steps(suggesting(missedSpec, slowChecks));
  const one = `${first.run.id.slice(0, 8)}:3.1`;
  const again = { title: 'Name the spec in the task', text: 'The spec was not among the inputs.', repeats: [one] };
  const second = first.rerun();
  await second.steps(suggesting(again));
  const lines: string[] = [];
  const context = { repository: first.repository.directory, print: (line: string) => lines.push(line) };
  return { first, second, one, again, context, text: () => lines.splice(0).join('\n') };
}

test('SUGGEST-012: a suggestion that repeats an earlier one is listed with it, as one group with how often it was made', async () => {
  const { context, text, one, second } = await repeated();

  const { groups } = suggestionsIn(context.repository);
  assert.deepEqual(groups.map(({ id, members }) => [id, members.length]), [[one, 2], [one.replace('.1', '.2'), 1]]);
  assert.equal(groups[0]?.members[1]?.run, second.run.id);

  suggestions(context);
  assert.match(text(), new RegExp(`^${one}  Give the reviewer the spec\\n  > I had to search .*\\n  Made 2 times, first by the reviewer of a pr-review run, \\d{4}-\\d{2}-\\d{2}, and last \\d{4}-\\d{2}-\\d{2}\\.\\n  Not decided`));
});

test('SUGGEST-012: a suggestion that repeats two earlier ones joins their groups', async () => {
  const { first, context, one } = await repeated();
  const two = one.replace('.1', '.2');
  const third = first.rerun();
  await third.steps(suggesting({ title: 'Both', text: 'They are one problem.', repeats: [two, one] }));

  const { groups } = suggestionsIn(context.repository);

  assert.deepEqual(groups.map(({ id, members }) => [id, members.length]), [[one, 4]]);
});

test('SUGGEST-012: a name under repeats that no log holds is passed over, and the suggestion stands alone', async () => {
  const made = scene(feature);
  await made.steps(suggesting({ ...missedSpec, repeats: ['abcdef12:3.1'] }));

  assert.deepEqual(suggestionsIn(made.repository.directory).groups.map(({ members }) => members.length), [1]);
});

test('SUGGEST-013: a judge decides a group as one, and is given every suggestion in it', async () => {
  const { context, text, one, again } = await repeated();

  // Named by its later member, the group is the same.
  await start(context, 'suggestion', { suggestion: suggestionsIn(context.repository).groups[0]?.members[1]?.id ?? '' });

  const shown = text();
  assert.match(shown, /Should the project act on this suggestion\? It was made 2 times, in 2 runs, and the workers said that these suggestions repeat each other\./);
  assert.match(shown, new RegExp(`\\n${one}, from the reviewer of a pr-review run, \\d{4}-\\d{2}-\\d{2}: Give the reviewer the spec\\n> I had to search`));
  assert.match(shown, /: Name the spec in the task\n> The spec was not among the inputs\.\n/);
  assert.match(shown, /    \+ It was made 2 times, in 2 runs, by workers that met this while they did real tasks\./);
  assert.match(shown, /  made: 2\n/);

  await answer(context, runOf(shown), { option: 'accept', reason: 'Twice is enough.', by: 'Ada' });
  text();
  assert.equal(await start(context, 'suggestion', { suggestion: one }), 1);
  assert.match(text(), /It was decided in the run .*: accept\./);
  void again;
});

test('SUGGEST-013: a suggestion that comes again after the decision is counted, and nobody is asked again', async () => {
  const { first, context, text, one } = await repeated();
  await start(context, 'suggestion', { suggestion: one });
  await answer(context, runOf(text()), { option: 'reject', reason: 'Not now.', by: 'Ada' });
  const later = first.rerun();
  await later.steps(suggesting({ title: 'The spec again', text: 'Still missing.', repeats: [one] }));
  text();

  suggestions(context);
  const listed = text();
  assert.match(listed, /  Made 3 times, .*\n  Rejected by Ada, with the reason:\n  > Not now\.\n  Made 1 time more since that decision\./);
  assert.equal(await start(context, 'suggestion', { suggestion: one }), 1);
});

test('a suggestion is decided also when the file of the workers is not valid, because the flow hands out no task', async () => {
  const { context, text, name, repository } = await reviewed(missedSpec);
  repository.write('.automa/workers.json', 'not json');

  assert.equal(await start(context, 'suggestion', { suggestion: name }), 0);
  assert.equal(await answer(context, runOf(text()), { option: 'accept', reason: 'Yes.', by: 'Ada' }), 0);
});

test('SUGGEST-004: a suggestion of a planner or an implementer is listed with its role', async () => {
  for (const [type, role] of [['plan.proposed', 'planner'], ['work.returned', 'implementer']] as const) {
    const made = scene(feature);
    await made.steps(suggesting(missedSpec));
    // The same result as the change flow records it for its other workers.
    writeFileSync(made.file, readFileSync(made.file, 'utf8').replace('"type":"review.returned"', `"type":"${type}"`));

    assert.deepEqual(suggestionsIn(made.repository.directory).suggestions.map((each) => each.role), [role]);
  }
});

test('CHANGE-038: the log of a run is passed over by the run its first event names, also when its file has another name', async () => {
  const made = scene(feature);
  await made.steps(suggesting(missedSpec));
  const moved = join(made.repository.directory, '.automa', 'runs', 'another-name.jsonl');
  renameSync(made.file, moved);

  assert.equal(suggestionsIn(made.repository.directory).suggestions.length, 1);
  assert.deepEqual(suggestionsIn(made.repository.directory, made.run.id).suggestions, []);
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
