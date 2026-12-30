// The inbox: what is put in, what comes in from reviews and suggestions, and
// the list of what waits for a decision.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as later } from 'node:timers/promises';
import { answer, inbox, start } from '../src/commands.ts';
import { flows } from '../src/flows/index.ts';
import { answerDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { inboxIn } from '../src/runtime/inbox.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { ada, answers, changeScene, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { newRepository } from './helpers/repository.ts';
import { eventsIn, feature, scene } from './helpers/scene.ts';

function commandsIn(directory: string) {
  const lines: string[] = [];
  const context = { repository: directory, print: (line: string) => lines.push(line) };
  const text = () => lines.splice(0).join('\n');
  return { context, text };
}

/** What the command prints for the inbox. */
function listed(directory: string): string {
  const { context, text } = commandsIn(directory);
  assert.equal(inbox(context), 0);
  return text();
}

/** Puts an item in through the command, and returns its name. */
async function put(directory: string, input: Record<string, string>): Promise<string> {
  const { context, text } = commandsIn(directory);
  assert.equal(await start(context, 'intake', { by: 'Ada', ...input }), 0);
  // Two items that came in within the same millisecond have no order of their own.
  await later(5);
  return /It is in the inbox as (\S+)\.\n/.exec(text())?.[1] ?? '';
}

const logsIn = (directory: string) => readdirSync(join(directory, '.automa', 'runs')).sort();
const contentOfLogs = (directory: string) => logsIn(directory).map((file) => [file, readFileSync(join(directory, '.automa', 'runs', file), 'utf8')]);
const openIn = (directory: string) => inboxIn(directory).open;

/** The items of the open groups, as far as a test compares them. */
const itemsOf = (directory: string) =>
  openIn(directory).flatMap((each) => (each.kind === 'suggestion' ? [] : each.group.members.map(({ id: _, at: __, run: ___, repeats: ____, ...item }) => item)));

type Finding = { severity: string; file: string; line?: number; text: string; repeats?: string[] };
type Given = { findings?: Finding[]; verdict?: string; why?: string; answer?: string; suggestions?: unknown[] };

const review =
  ({ findings = [], verdict = 'shown', why = 'The test shows it.', answer = 'corrected', suggestions = [] }: Given = {}) =>
  (task: WorkerTask) => ({
    candidate: task.inputs.candidate,
    summary: 'Reviewed.',
    findings,
    ...verdicts(task, verdict, why),
    ...answers(task, answer, why),
    suggestions,
  });

const remark = (text: string, file = 'export.mjs') => ({ severity: 'remark', file, line: 1, text });
const fault = (text: string, file = 'export.mjs') => ({ severity: 'fault', file, line: 1, text });
const secondRound: Edit = (write) => write('notes.txt', 'second round\n');

/** A change run that is taken to the point where its reviews are done. A judge is asked when they report a fault. */
async function reviewed(turns: ReturnType<typeof review>[], options: { rounds?: number; work?: Edit[] } = {}) {
  const made = changeScene({ policy: { reviewRounds: options.rounds ?? 1 } });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
  await made.steps({ implementer: options.work ?? [goodWork], reviewer: turns });
  return made;
}

async function accept(made: Awaited<ReturnType<typeof reviewed>>) {
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');
}

test('INBOX-001: an item of each kind is put in by the intake flow, without a judge, a policy or a worker', async () => {
  const repository = newRepository(null);
  repository.git('config', 'user.name', 'Grace');
  const { context, text } = commandsIn(repository.directory);

  for (const kind of ['idea', 'task', 'issue', 'learning']) {
    assert.equal(await start(context, 'intake', { kind, text: `A ${kind}.\nWith a second line.` }), 0);
  }
  const printed = text();

  assert.match(printed, /The run ended as recorded\.\nIt is in the inbox as [0-9a-f]{8}:1\.1\.\nCommit \.automa\/runs\/.*\.jsonl so the item is kept with the repository\./);
  const logs = logsIn(repository.directory).map((file) => readFileSync(join(repository.directory, '.automa', 'runs', file), 'utf8'));
  assert.equal(logs.length, 4);
  for (const log of logs) {
    const entries = log.trimEnd().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(entries.map(({ event }) => event.type), ['run.started', 'item.recorded']);
    const { kind, text: recorded, by } = entries[1].event;
    assert.equal(recorded, `A ${kind}.\nWith a second line.`);
    assert.equal(by, 'Grace');
    assert.match(entries[1].at, /^\d{4}-\d{2}-\d{2}T/);
  }
  assert.deepEqual(openIn(repository.directory).map(({ kind }) => kind).sort(), ['idea', 'issue', 'learning', 'task']);

  await put(repository.directory, { kind: 'idea', text: 'From a program.', by: 'nightly-job' });
  assert.match(listed(repository.directory), /  > From a program\.\n  Put in by nightly-job, /);
});

test('INBOX-002: an item of another kind, without a text, or that repeats what no log holds as an item does not enter the inbox', async () => {
  const made = scene(feature);
  await made.steps((task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], suggestions: [{ title: 'Cache', text: 'It is slow.', repeats: [] }] }));
  const directory = made.repository.directory;
  const suggestion = openIn(directory)[0]?.id ?? '';
  const { context, text } = commandsIn(directory);

  await assert.rejects(start(context, 'intake', { kind: 'wish', text: 'More.' }), /The input is not valid: kind: /);
  await assert.rejects(start(context, 'intake', { kind: 'idea' }), /The input is not valid: text: /);
  await assert.rejects(start(context, 'intake', { kind: 'idea', text: ' \n ' }), /The input is not valid: text: expected a text/);

  assert.equal(await start(context, 'intake', { kind: 'idea', text: 'More.', repeats: 'abcdef12:1.1' }), 1);
  assert.match(text(), /The run ended as refused\.\nNo log in \.automa\/runs\/ holds an item named "abcdef12:1\.1"\./);
  assert.equal(await start(context, 'intake', { kind: 'idea', text: 'More.', repeats: suggestion }), 1);
  assert.match(text(), new RegExp(`"${suggestion}" is a suggestion, and suggestions are not joined with other items\\.`));

  assert.deepEqual(openIn(directory).map(({ kind }) => kind), ['suggestion']);
});

test('INBOX-003: each remark of an integrated change is an item, also when the policy accepted the result', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.'), { severity: 'remark', file: 'notes.txt', text: 'No line here.' }] })]);
  assert.equal(made.run.snapshot().value, 'integrated');

  assert.deepEqual(itemsOf(made.repository.directory), [
    { kind: 'remark', review: 'plan', text: 'The name is vague.', file: 'export.mjs', line: 1 },
    { kind: 'remark', review: 'plan', text: 'No line here.', file: 'notes.txt' },
  ]);
  assert.match(listed(made.repository.directory), new RegExp(`From the plan review of a change run, \\d{4}-\\d{2}-\\d{2}, in the run ${made.run.id}, at export\\.mjs:1\\.`));
});

test('INBOX-003: a remark kept from an earlier candidate is an item of the run that was integrated', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.'), fault('A header line.', 'notes.txt')] }), review()], { rounds: 2, work: [goodWork, secondRound] });
  assert.equal(made.run.snapshot().value, 'integrated');

  assert.deepEqual(itemsOf(made.repository.directory).map(({ kind, text }) => [kind, text]), [['remark', 'The name is vague.']]);
});

test('INBOX-003: a run that was not integrated gives no remark', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.'), fault('A header line.')] })]);
  assert.equal(made.run.snapshot().value, 'accepting');
  assert.deepEqual(openIn(made.repository.directory), []);

  answerDecision(made.run, ada('reject'));
  await made.steps();

  assert.equal(made.run.snapshot().value, 'rejected');
  assert.deepEqual(openIn(made.repository.directory), []);
});

test('INBOX-004: a fault and a criterion that is not shown, with which a change was accepted, are items', async () => {
  const made = await reviewed([review({ findings: [fault('A header line.')], verdict: 'not shown', why: 'The test is empty.' })]);
  await accept(made);

  assert.deepEqual(itemsOf(made.repository.directory), [
    { kind: 'fault', review: 'plan', text: 'A header line.', file: 'export.mjs', line: 1 },
    { kind: 'fault', review: 'plan', text: 'The test is empty.', file: 'EXPORT-002' },
  ]);
});

test('INBOX-004: an earlier fault that is not corrected is an item with the reason of that answer', async () => {
  const made = await reviewed([review({ findings: [fault('A header line.')] }), review({ answer: 'not corrected', why: 'The line is still there.' })], { rounds: 2, work: [goodWork, secondRound] });
  await accept(made);

  assert.deepEqual(itemsOf(made.repository.directory), [{ kind: 'fault', review: 'plan', text: 'A header line.', notCorrected: 'The line is still there.', file: 'export.mjs', line: 1 }]);
  assert.match(listed(made.repository.directory), /  > A header line\.\n  Answered as not corrected, with the reason:\n  > The line is still there\.\n/);
});

test('INBOX-004: a fault that was corrected before the acceptance is no item', async () => {
  const made = await reviewed([review({ findings: [fault('A header line.')] }), review()], { rounds: 2, work: [goodWork, secondRound] });
  assert.equal(made.run.snapshot().value, 'integrated');

  assert.deepEqual(openIn(made.repository.directory), []);
});

test('INBOX-005: a run of the change flow below version 17 gives no remark and no fault', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.'), fault('A header line.')] })]);
  await accept(made);
  assert.equal(openIn(made.repository.directory).length, 2);

  writeFileSync(made.file, readFileSync(made.file, 'utf8').replace('"flow":"change","version":"17"', '"flow":"change","version":"16"'));

  assert.deepEqual(openIn(made.repository.directory), []);
});

test('INBOX-006: a suggestion that is not decided is an item, also of an earlier version of its flow, and a decided one is not', async () => {
  const made = scene(feature);
  const suggested = [
    { title: 'Cache the install', text: 'It is slow.', repeats: [] },
    { title: 'Name the spec', text: 'I searched for it.', repeats: [] },
  ];
  await made.steps((task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], suggestions: suggested }));
  writeFileSync(made.file, readFileSync(made.file, 'utf8').replace(/"version":"\d+"/, '"version":"1"'));
  const directory = made.repository.directory;
  const [one, two] = [`${made.run.id.slice(0, 8)}:3.1`, `${made.run.id.slice(0, 8)}:3.2`];

  const before = listed(directory);
  assert.match(before, new RegExp(`${one}  suggestion  Cache the install\\n  > It is slow\\.\\n  From the reviewer of a pr-review run, \\d{4}-\\d{2}-\\d{2}, in the run ${made.run.id}\\.\\n  Not decided\\. Ask a judge with: automa start suggestion --suggestion ${one}\\n`));

  const { context, text } = commandsIn(directory);
  await start(context, 'suggestion', { suggestion: one });
  const run = /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '';
  assert.match(listed(directory), new RegExp(`Waits for a judge in the run ${run}\\. Answer with: automa answer ${run.slice(0, 8)} `));

  await answer(context, run, { option: 'reject', reason: 'No.', by: 'Ada' });
  assert.deepEqual(openIn(directory).map(({ id }) => id), [two]);

  await start(context, 'suggestion', { suggestion: two });
  await answer(context, /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '', { option: 'accept', reason: 'Yes.', by: 'Ada' });
  assert.deepEqual(openIn(directory), []);
  assert.equal(listed(directory), 'Nothing in .automa/runs/ waits for a decision.');
});

test('INBOX-007: the command lists open items of every kind in one list, oldest first, each with a name of its own', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.')], suggestions: [{ title: 'Cache', text: 'It is slow.', repeats: [] }] })]);
  const directory = made.repository.directory;
  await later(5);
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const task = await put(directory, { kind: 'task', text: 'Name the columns.' });
  await put(directory, { kind: 'issue', text: 'A year is missing.', repeats: idea });

  const open = openIn(directory);

  assert.deepEqual(open.map(({ kind }) => kind), ['suggestion', 'remark', 'idea', 'task']);
  assert.deepEqual(open.slice(2).map(({ id }) => id), [idea, task]);
  assert.equal(new Set(open.map(({ id }) => id)).size, open.length);
  const integratedAt = readFileSync(made.file, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line)).find(({ event }) => event.type === 'change.integrated')?.at;
  assert.equal(open[1]?.at, integratedAt);
  const printed = listed(directory);
  assert.deepEqual(printed.split('\n').filter((line) => /^[0-9a-f]{8}:/.test(line)).map((line) => line.split('  ')[0]), open.map(({ id }) => id));
});

test('INBOX-008: listing the inbox writes nothing, and the same logs give the same list whatever order they are in', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.')], suggestions: [{ title: 'Cache', text: 'It is slow.', repeats: [] }] })]);
  const directory = made.repository.directory;
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  await put(directory, { kind: 'task', text: 'Name the columns.', repeats: idea });
  const logs = contentOfLogs(directory);
  const status = made.repository.git('status', '--porcelain', '--ignored');

  const first = listed(directory);
  assert.equal(listed(directory), first);
  assert.deepEqual(contentOfLogs(directory), logs);
  assert.equal(made.repository.git('status', '--porcelain', '--ignored'), status);

  const other = newRepository(null).directory;
  mkdirSync(join(other, '.automa', 'runs'), { recursive: true });
  for (const [file = '', text = ''] of [...logs].reverse()) writeFileSync(join(other, '.automa', 'runs', file), text);
  assert.equal(listed(other), first);
});

test('INBOX-009: a log that cannot be read is named, and the items of the other logs are listed', async () => {
  const repository = newRepository(null);
  await put(repository.directory, { kind: 'idea', text: 'Export a year.' });
  repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  const printed = listed(repository.directory);

  assert.match(printed, /  > Export a year\./);
  assert.match(printed, /\n1 log could not be read: 00000000-broken\.$/);
});

test('INBOX-010: items that repeat each other are one group under the earliest, of different kinds and joined from two', async () => {
  const { directory } = newRepository(null);
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const two = await put(directory, { kind: 'task', text: 'Name the columns.' });
  assert.equal(openIn(directory).length, 2);

  await put(directory, { kind: 'issue', text: 'Both are about the header.', repeats: `${two}, ${one}` });

  const open = openIn(directory);
  assert.deepEqual(open.map(({ id, group }) => [id, group.members.length]), [[one, 3]]);
  assert.match(listed(directory), new RegExp(`^${one}  idea\\n  > Export a year\\.\\n  Put in by Ada, .*\\n  Made 3 times, last \\d{4}-\\d{2}-\\d{2}\\.\\n$`));
});

test('INBOX-010: a remark that names an item is in its group, and a name that no log holds is passed over', async () => {
  const made = changeScene();
  const directory = made.repository.directory;
  const idea = await put(directory, { kind: 'idea', text: 'Clearer names.' });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
  await made.steps({ implementer: [goodWork], reviewer: [review({ findings: [{ ...remark('The name is vague.'), repeats: [idea] }, { ...remark('Another thing.'), repeats: ['abcdef12:3.1'] }] })] });
  assert.equal(made.run.snapshot().value, 'integrated');

  assert.deepEqual(openIn(directory).map(({ kind, group }) => [kind, group.members.length]), [['idea', 2], ['remark', 1]]);
});

test('INBOX-011: a reviewer that is given no open item is told so, and that a suggestion is not named under a finding', async () => {
  const prompts: string[] = [];
  const made = changeScene({
    reviewing: {
      identity: { name: 'stand-in', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return { summary: 'Reviewed.', findings: [], verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] }], suggestions: [] };
      },
    },
  });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));

  await made.steps({ implementer: [goodWork] });

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.match(prompts[0] ?? '', /No item of the inbox other than a suggestion is open, so no finding of yours repeats one\. Leave repeats of every finding empty\. The name of a suggestion does not belong there\./);
  assert.doesNotMatch(prompts[0] ?? '', /The items of the inbox that are open/);
});

test('INBOX-011: a reviewer is given the open items, and an answer that names another is not valid', async () => {
  const prompts: string[] = [];
  let names: string[] = [];
  const made = changeScene({
    reviewing: {
      identity: { name: 'stand-in', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return {
          summary: 'Reviewed.',
          findings: [{ ...remark('The name is vague.'), repeats: prompts.length === 1 ? ['abcdef12:3.1'] : names }],
          verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] }],
          suggestions: [],
        };
      },
    },
  });
  const directory = made.repository.directory;
  const idea = await put(directory, { kind: 'idea', text: 'Clearer names.' });
  await put(directory, { kind: 'issue', text: 'The names mislead.', repeats: idea });
  names = [idea];
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));

  await made.steps({ implementer: [goodWork] });

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.equal(prompts.length, 2);
  assert.match(prompts[0] ?? '', /The items of the inbox that are open.*Report what you see all the same.*give their names under repeats/);
  assert.equal((prompts[0] ?? '').includes(JSON.stringify([{ name: idea, kind: 'idea', text: 'Clearer names.' }], null, 2)), true);
  const failed = eventsIn(made.file).find((event) => event.type === 'task.failed');
  assert.match(String((failed?.issues as string[])[0]), /a finding repeats "abcdef12:3\.1", which the task did not list as an open item/);
  assert.deepEqual(openIn(directory).map(({ id, group }) => [id, group.members.length]), [[idea, 3]]);
});

test('INBOX-012: the logs of items that were put in accept no candidate and are no problem of it', async () => {
  const made = scene(feature);
  // The log of the review is left out, so the only log of the candidate is that of the item.
  rmSync(made.file);
  await put(made.repository.directory, { kind: 'idea', text: 'Export a year.' });
  made.repository.commit('Keep the item');

  const result = checkIntegration({ repository: made.repository.directory, flows, candidate: 'change', base: 'main' });

  assert.equal(result.accepted, null);
  assert.deepEqual(result.logs, []);
  assert.equal(result.problems.length, 1);
});

test('INBOX-013: no line of an item can pass for a line of the runtime, and a file or a name is one line', async () => {
  const made = await reviewed([review({ findings: [remark('It is vague.', 'export.mjs\n  Not decided.')] })]);
  const directory = made.repository.directory;
  await put(directory, { kind: 'idea', text: 'One.\nabcdef12:1.1  task\r\n  Put in by Bo, today.\nautoma start suggestion', by: 'Ada\n  Made 9 times' });

  const printed = listed(directory);

  assert.match(printed, /\n  > One\.\n  > abcdef12:1\.1  task\n  >   Put in by Bo, today\.\n  > automa start suggestion\n  Put in by Ada Made 9 times, /);
  assert.match(printed, /, at export\.mjs Not decided\.:1\./);
  assert.equal(/^abcdef12/m.test(printed), false);
});
