// The inbox: what is put in, what comes in from reviews and suggestions, the
// list of what waits for a decision, and the flow in which a judge decides.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// Items and answers of these tests have a real order in time.
import './helpers/clock.ts';
import { answer, inbox, start } from '../src/commands.ts';
import { inbox as inboxFlow } from '../src/flows/inbox.ts';
import { flows } from '../src/flows/index.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, pendingDecision, resumeRun } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { CHANGE_VERSION, inboxIn } from '../src/runtime/inbox.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import { ada, answers, changeScene, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { BOTH_ORDERS, HIGH, LOW, renamed, timed } from './helpers/logs.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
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

/** What the command prints for what was decided. */
function decidedIn(directory: string): string {
  const { context, text } = commandsIn(directory);
  assert.equal(inbox(context, { decided: '' }), 0);
  return text();
}

/** Puts an item in through the command, and returns its name. */
async function put(directory: string, input: Record<string, string>): Promise<string> {
  const { context, text } = commandsIn(directory);
  assert.equal(await start(context, 'intake', { by: 'Ada', ...input }), 0);
  return /It is in the inbox as (\S+)\.\n/.exec(text())?.[1] ?? '';
}

const POLICY_FILE = '.automa/policies/inbox.json';
const byPerson = JSON.stringify({ format: 1, judges: ['person'] });

/** Commits a policy of the inbox on a branch of its own, so no branch a run works with moves. */
function allowDeciding(repository: Repository, text = byPerson, branch = 'deciding') {
  const on = repository.git('rev-parse', '--abbrev-ref', 'HEAD');
  repository.git('switch', '--quiet', '--create', branch);
  repository.write(POLICY_FILE, text);
  repository.git('add', POLICY_FILE);
  repository.git('commit', '--quiet', '--message', 'The policy of the inbox');
  repository.git('switch', '--quiet', on);
}

/** Starts a decision about an item. */
async function ask(directory: string, item: string, base = 'deciding') {
  const { context, text } = commandsIn(directory);
  const code = await start(context, 'inbox', { item, base });
  const printed = text();
  const run = /Started run ([0-9a-f-]{36})/.exec(printed)?.[1] ?? '';
  return { code, printed, run, file: join(directory, '.automa', 'runs', `${run}.jsonl`) };
}

/** Answers a waiting run, and returns the exit code. */
async function reply(directory: string, run: string, option: string, reason = 'Because.', by = 'Ada') {
  return answer(commandsIn(directory).context, run, { option, reason, by });
}

async function decide(directory: string, item: string, option: string, reason?: string, by?: string) {
  const asked = await ask(directory, item);
  assert.match(asked.printed, /Decision needed/);
  await reply(directory, asked.run, option, reason, by);
  return asked;
}

const logsIn = (directory: string) => readdirSync(join(directory, '.automa', 'runs')).sort();
const contentOfLogs = (directory: string) => logsIn(directory).map((file) => [file, readFileSync(join(directory, '.automa', 'runs', file), 'utf8')]);
const openIn = (directory: string) => inboxIn(directory).open;
const namesOf = (groups: ReturnType<typeof openIn>) => groups.map(({ id, members }) => [id, members.length]);

/** The items other than suggestions that are open, as far as a test compares them. */
const itemsOf = (directory: string) =>
  openIn(directory)
    .flatMap(({ members }) => members.filter(({ kind }) => kind !== 'suggestion'))
    .map(({ id: _, at: __, run: ___, repeats: ____, ...item }) => item);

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

const suggesting = (...made: unknown[]) => (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Looks fine.', findings: [], suggestions: made });
const slow = { title: 'Cache the install', text: 'It is slow.', repeats: [] as string[] };
const missing = { title: 'Name the spec', text: 'I searched for it.', repeats: [] as string[] };

/** A repository in which a PR review made suggestions and waits, with their names. */
async function suggested(...made: unknown[]) {
  const reviewing = scene(feature);
  await reviewing.steps(suggesting(...made));
  const name = (index: number) => `${reviewing.run.id.slice(0, 8)}:3.${index}`;
  return { ...reviewing, directory: reviewing.repository.directory, name };
}

/**
 * Writes a log by hand, as an earlier version of Automa left it, or with what a test chooses: `at` is the time of
 * every entry, and `input` that of the run.
 */
function madeLog(directory: string, run: string, flow: string, version: string, events: Record<string, unknown>[], { at, input = {} }: { at?: string; input?: Record<string, string> } = {}) {
  const all = [{ type: 'run.started', format: 2, run, flow, version, input }, ...events];
  mkdirSync(join(directory, '.automa', 'runs'), { recursive: true });
  writeFileSync(join(directory, '.automa', 'runs', `${run}.jsonl`), all.map((event, seq) => `${JSON.stringify({ seq, at: at ?? `2020-01-01T00:00:0${seq}.000Z`, event })}\n`).join(''));
}

const EARLY = '2026-01-01T00:00:00.000Z';
const MIDDLE = '2026-01-02T00:00:00.000Z';
const LATE = '2026-01-03T00:00:00.000Z';

/** The name of the item of a log written by hand. */
const nameIn = (run: string) => `${run.slice(0, 8)}:1.1`;

function putByHand(directory: string, run: string, at: string, repeats: string[] = [], kind = 'idea') {
  madeLog(directory, run, 'intake', '1', [{ type: 'item.recorded', kind, text: `The ${kind}.`, by: 'Ada', repeats }], { at });
}

function judgedByHand(directory: string, run: string, item: string, option: string, at: string) {
  madeLog(directory, run, 'inbox', '1', [{ type: 'item.read', item, members: [{ item }], answers: [] }, oldAnswer(option, 'Because.')], { at });
}

const oldAnswer = (option: string, reason: string) => ({ type: 'decision.answered', request: {}, option, by: { kind: 'person', name: 'Bo' }, through: 'automa answer', reason });
const oldRead = (suggestion: string) => ({ type: 'suggestion.read', suggestion, title: 'T', members: [{ suggestion }], unread: [] });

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

test('INBOX-001: an item of each kind is put in by the intake flow, with or without a reference that is not looked up, without a judge, a policy or a worker', async () => {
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
  assert.deepEqual(openIn(repository.directory).map(({ members }) => members[0].kind).sort(), ['idea', 'issue', 'learning', 'task']);

  await put(repository.directory, { kind: 'idea', text: 'From a program.', by: 'nightly-job' });
  assert.match(listed(repository.directory), /  > From a program\.\n  Put in by nightly-job, /);

  // Without a reference the log holds no field for one. With one it holds it as given, whether or not it leads anywhere.
  const recorded = () => logsIn(repository.directory).flatMap((file) => eventsIn(join(repository.directory, '.automa', 'runs', file))).filter((event) => event.type === 'item.recorded');
  assert.equal(recorded().some((event) => 'reference' in event), false);
  const references = ['https://example.invalid/issues/12', '  PROJ-123, as said on the phone  '];
  for (const reference of references) await put(repository.directory, { kind: 'issue', text: 'With a reference.', reference });
  assert.deepEqual(recorded().flatMap((event) => (event.reference === undefined ? [] : [event.reference])).sort(), [...references].sort());
});

test('INBOX-002: an item that is not in order, also by an empty reference or one with a line break, is refused, and one that repeats a suggestion is taken in with it', async () => {
  const { directory, name } = await suggested(slow);
  const { context, text } = commandsIn(directory);

  await assert.rejects(start(context, 'intake', { kind: 'wish', text: 'More.' }), /The input is not valid: kind: /);
  await assert.rejects(start(context, 'intake', { kind: 'idea' }), /The input is not valid: text: /);
  await assert.rejects(start(context, 'intake', { kind: 'idea', text: ' \n ' }), /The input is not valid: text: expected a text/);
  for (const reference of ['', '   ']) {
    await assert.rejects(start(context, 'intake', { kind: 'idea', text: 'More.', reference }), /The input is not valid: reference: expected a reference/);
  }
  for (const reference of ['one\ntwo', 'one\r', '\none']) {
    await assert.rejects(start(context, 'intake', { kind: 'idea', text: 'More.', reference }), /The input is not valid: reference: expected one line/);
  }
  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 1]]);
  text();
  assert.equal(await start(context, 'intake', { kind: 'idea', text: 'More.', repeats: `${name(1)} abcdef12:1.1` }), 1);
  assert.match(text(), /The run ended as refused\.\nNo log in \.automa\/runs\/ holds an item named "abcdef12:1\.1"\.$/);
  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 1]]);

  assert.equal(await start(context, 'intake', { kind: 'idea', text: 'Cache it.', repeats: name(1) }), 0);
  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 2]]);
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

test('INBOX-003: the remarks of a log of version 17, which records no texts of what a finding repeats, are read with their groups', async () => {
  const { directory, name } = await suggested(slow);
  const findings = [{ severity: 'remark', file: 'export.mjs', line: 1, text: 'It is slow here.', repeats: [name(1)] }];
  madeLog(directory, 'aaaaaaaa-0000-4000-8000-000000000000', 'change', '17', [
    { type: 'decision.answered', request: { point: 'acceptance', evidence: { reviews: { plan: { findings } } } }, option: 'accept', by: { kind: 'person', name: 'Bo' }, through: 'automa answer', reason: 'Good.' },
    { type: 'change.integrated', baseName: 'main', commit: 'abc' },
  ]);

  // The log written by hand is older than the suggestion, and the remark still comes after what it repeats.
  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 2]]);
  assert.deepEqual(itemsOf(directory), [{ kind: 'remark', review: 'plan', text: 'It is slow here.', file: 'export.mjs', line: 1 }]);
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

  writeFileSync(made.file, readFileSync(made.file, 'utf8').replace(/"flow":"change","version":"\d+"/, '"flow":"change","version":"16"'));

  assert.deepEqual(openIn(made.repository.directory), []);
});

test('INBOX-006: every suggestion of a worker is an item with where it came from, also of a run that still waits and whatever version it followed', async () => {
  const { directory, file, run, name } = await suggested(slow, missing);
  const expected = [
    { id: name(1), kind: 'suggestion', title: slow.title, text: slow.text, run: run.id, flow: 'pr-review', role: 'reviewer' },
    { id: name(2), kind: 'suggestion', title: missing.title, text: missing.text, run: run.id, flow: 'pr-review', role: 'reviewer' },
  ];
  const found = () => openIn(directory).flatMap(({ members }) => members.map(({ at: _, repeats: __, ...item }) => item));
  assert.deepEqual(found(), expected);

  writeFileSync(file, readFileSync(file, 'utf8').replace(/"version":"\d+"/, '"version":"1"'));

  assert.deepEqual(found(), expected);
  assert.match(
    listed(directory),
    new RegExp(`${name(1)}  suggestion  Cache the install\\n  > It is slow\\.\\n  From the reviewer of a pr-review run, \\d{4}-\\d{2}-\\d{2}, in the run ${run.id}\\.\\n  Not decided\\. Ask a judge with: automa start inbox --item ${name(1)} --base <branch>\\n`),
  );
});

test('INBOX-006: a suggestion of a planner or an implementer is an item with its role', async () => {
  for (const [type, role] of [['plan.proposed', 'planner'], ['work.returned', 'implementer']] as const) {
    const { directory, file } = await suggested(slow);
    // The same result as the change flow records it for its other workers.
    writeFileSync(file, readFileSync(file, 'utf8').replace('"type":"review.returned"', `"type":"${type}"`));

    assert.deepEqual(openIn(directory).map(({ members }) => members[0].role), [role]);
  }
});

/**
 * Puts a file where the local host keeps its publications, so it fails until the returned function is called. What it
 * held before is then back.
 */
function unreachable(directory: string): () => void {
  const publications = join(directory, '.git', 'automa', 'publications');
  const aside = `${publications}.aside`;
  mkdirSync(publications, { recursive: true });
  renameSync(publications, aside);
  writeFileSync(publications, '');
  return () => {
    rmSync(publications);
    renameSync(aside, publications);
  };
}

const toHost = JSON.stringify({ format: 1, judges: ['person'], host: 'local' });

test('INBOX-007: open items of every kind are in one list, oldest first, each with how it stands: waiting with its run, to be taken up while its question is not published, or how a judge is asked', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.')], suggestions: [slow] })]);
  const directory = made.repository.directory;
  allowDeciding(made.repository);
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const task = await put(directory, { kind: 'task', text: 'Name the columns.' });
  await put(directory, { kind: 'issue', text: 'A year is missing.', repeats: idea });
  const waiting = await ask(directory, task);

  const open = openIn(directory);

  assert.deepEqual(open.map(({ members }) => members[0].kind), ['suggestion', 'remark', 'idea', 'task']);
  assert.deepEqual(open.slice(2).map(({ id }) => id), [idea, task]);
  assert.equal(new Set(open.map(({ id }) => id)).size, open.length);
  const integratedAt = readFileSync(made.file, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line)).find(({ event }) => event.type === 'change.integrated')?.at;
  assert.equal(open[1]?.members[0].at, integratedAt);
  const printed = listed(directory);
  assert.deepEqual(printed.split('\n').filter((line) => /^[0-9a-f]{8}:/.test(line)).map((line) => line.split('  ')[0]), open.map(({ id }) => id));
  assert.match(printed, new RegExp(`  Waits for a judge in the run ${waiting.run}\\. Answer with: automa answer ${waiting.run.slice(0, 8)} --option <take-up\\|drop\\|put-off> --reason "<why>"`));
  assert.equal(printed.match(/  Not decided\. Ask a judge with: automa start inbox --item \S+ --base <branch>/g)?.length, 3);
  assert.equal(printed.includes(`--item ${task} `), false);
  // Every item of a group is listed, each with its name, its kind, its text and where it came from, oldest first.
  const added = open[2]?.members[1];
  assert.match(
    printed,
    new RegExp(`\\n${idea}  idea\\n  > Export a year\\.\\n  Put in by Ada, .*\\n  Made 2 times, last \\S+\\.\\n  Also ${added?.id}  issue\\n  > A year is missing\\.\\n  Put in by Ada, \\S+, in the run ${added?.run}\\.\\n`),
  );

  // A run that stopped before its question was published is not answered but taken up.
  allowDeciding(made.repository, toHost, 'publishing');
  const learning = await put(directory, { kind: 'learning', text: 'Name the months.' });
  const restore = unreachable(directory);
  const stopped = await ask(directory, learning, 'publishing');
  restore();

  const after = listed(directory);
  const entry = after.slice(after.indexOf(`\n${learning}  learning`));
  assert.match(entry, new RegExp(`\\n  The run ${stopped.run} has still to publish its question\\. Take it up with: automa resume ${stopped.run.slice(0, 8)}\\n`));
  assert.doesNotMatch(entry, /automa answer|Waits for a judge|Ask a judge/);
  assert.equal(after.includes(`automa answer ${stopped.run.slice(0, 8)}`), false);
});

test('INBOX-008: listing the inbox writes nothing, and the same logs give the same list whatever order they are in', async () => {
  const made = await reviewed([review({ findings: [remark('The name is vague.')], suggestions: [slow] })]);
  const directory = made.repository.directory;
  allowDeciding(made.repository);
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  await put(directory, { kind: 'task', text: 'Name the columns.', repeats: idea });
  await decide(directory, idea, 'drop');
  const logs = contentOfLogs(directory);
  const status = made.repository.git('status', '--porcelain', '--ignored');

  const first = listed(directory);
  const decided = decidedIn(directory);
  assert.equal(listed(directory), first);
  assert.deepEqual(contentOfLogs(directory), logs);
  assert.equal(made.repository.git('status', '--porcelain', '--ignored'), status);

  const other = newRepository(null).directory;
  mkdirSync(join(other, '.automa', 'runs'), { recursive: true });
  for (const [file = '', text = ''] of [...logs].reverse()) writeFileSync(join(other, '.automa', 'runs', file), text);
  assert.equal(listed(other), first);
  assert.equal(decidedIn(other), decided);
});

test('INBOX-009: a log that cannot be read is named, hides no item, and is a risk a judge of any item is told of', async () => {
  const repository = newRepository(null);
  allowDeciding(repository);
  const idea = await put(repository.directory, { kind: 'idea', text: 'Export a year.' });
  repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  const printed = listed(repository.directory);
  const asked = await ask(repository.directory, idea);

  assert.match(printed, /  > Export a year\./);
  assert.match(printed, /\n1 log could not be read: 00000000-broken\.$/);
  assert.match(asked.printed, /Risks:\n  - A log could not be read, so an earlier decision about this item may be hidden: 00000000-broken\./);
});

test('INBOX-010: items of any kinds, a suggestion among them, that repeat each other are one group under the earliest, joined from two', async () => {
  const { directory, name } = await suggested(slow);
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  assert.equal(openIn(directory).length, 2);

  await put(directory, { kind: 'issue', text: 'Both are about speed.', repeats: `${idea}, ${name(1)}` });

  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 3]]);
  assert.match(listed(directory), new RegExp(`^${name(1)}  suggestion  Cache the install\\n  > It is slow\\.\\n  From the reviewer .*\\n  Made 3 times, last \\d{4}-\\d{2}-\\d{2}\\.\\n  Also `));
});

test('INBOX-010: a suggestion that repeats earlier ones joins their groups, and a name that no log holds is passed over', async () => {
  const { directory, name, rerun } = await suggested(slow, missing, { ...slow, title: 'Alone', repeats: ['abcdef12:3.1'] });
  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 1], [name(2), 1], [name(3), 1]]);

  await rerun().steps(suggesting({ title: 'Both', text: 'They are one problem.', repeats: [name(2), name(1)] }));

  assert.deepEqual(namesOf(openIn(directory)), [[name(1), 3], [name(3), 1]]);
});

test('INBOX-010: a remark that names an item is in its group', async () => {
  const made = changeScene();
  const directory = made.repository.directory;
  const idea = await put(directory, { kind: 'idea', text: 'Clearer names.' });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
  await made.steps({ implementer: [goodWork], reviewer: [review({ findings: [{ ...remark('The name is vague.'), repeats: [idea] }, { ...remark('Another thing.') }] })] });
  assert.equal(made.run.snapshot().value, 'integrated');

  assert.deepEqual(openIn(directory).map(({ members }) => [members[0].kind, members.length]), [['idea', 2], ['remark', 1]]);
});

test('INBOX-010: an item comes after every item it repeats, also when its log gives it the same time or an earlier one, whatever the runs are named', () => {
  for (const [first, second] of BOTH_ORDERS) {
    for (const at of [LATE, EARLY]) {
      const { directory } = newRepository(null);
      const third = 'cccccccc-0000-4000-8000-000000000000';
      const unrelated = 'dddddddd-0000-4000-8000-000000000000';
      putByHand(directory, first, LATE);
      putByHand(directory, second, at, [nameIn(first)], 'task');
      putByHand(directory, third, at, [nameIn(second)], 'issue');
      putByHand(directory, unrelated, MIDDLE, [], 'learning');

      const open = openIn(directory);

      // The group is listed by the time of its earliest item, which is the one the others repeat.
      assert.deepEqual(namesOf(open), [[nameIn(unrelated), 1], [nameIn(first), 3]], `${first} ${at}`);
      assert.deepEqual(open[1]?.members.map(({ kind }) => kind), ['idea', 'task', 'issue'], `${first} ${at}`);
    }
  }
});

test('INBOX-010: of items that name each other in a circle the time decides, and one that repeats them comes after them', () => {
  for (const [first, second] of BOTH_ORDERS) {
    const { directory } = newRepository(null);
    const after = 'cccccccc-0000-4000-8000-000000000000';
    const own = 'dddddddd-0000-4000-8000-000000000000';
    putByHand(directory, first, MIDDLE, [nameIn(second), nameIn(first)]);
    putByHand(directory, second, LATE, [nameIn(first)], 'task');
    putByHand(directory, after, EARLY, [nameIn(second)], 'issue');
    // Joins the group by another item that repeats nothing, and is later than the circle.
    putByHand(directory, own, LATE, [], 'learning');
    putByHand(directory, 'eeeeeeee-0000-4000-8000-000000000000', LATE, [nameIn(first), nameIn(own)]);

    const [group, ...others] = openIn(directory);

    assert.deepEqual(others, []);
    assert.equal(group?.id, nameIn(first));
    assert.deepEqual(group?.members.slice(0, 4).map(({ kind }) => kind), ['idea', 'task', 'issue', 'learning']);
  }
});

/** A change run whose reviews are made through a harness, so what a reviewer is told can be read. */
function watched(answerTo: (turn: number) => { findings?: unknown[]; suggestions?: unknown[] }) {
  const prompts: string[] = [];
  const made = changeScene({
    reviewing: {
      identity: { name: 'stand-in', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return { summary: 'Reviewed.', findings: [], suggestions: [], verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] }], ...answerTo(prompts.length) };
      },
    },
  });
  const change = async () => {
    await made.steps({ planner: [plan()] });
    answerDecision(made.run, ada('approve'));
    await made.steps({ implementer: [goodWork] });
  };
  return { made, prompts, change, directory: made.repository.directory };
}

test('INBOX-011: a reviewer is told when the inbox holds nothing but suggestions, and is given none of them for a finding', async () => {
  const { made, prompts, change, directory } = watched(() => ({}));
  madeLog(directory, 'aaaaaaaa-0000-4000-8000-000000000000', 'pr-review', '1', [
    { type: 'review.returned', worker: { name: 'r', harness: 'simulated', model: null }, suggestions: [slow] },
  ]);

  await change();

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.match(prompts[0] ?? '', /The inbox holds no item other than a suggestion, so no finding of yours repeats one\. Leave repeats of every finding empty\./);
  assert.doesNotMatch(prompts[0] ?? '', /The items of the inbox, each with/);
});

test('INBOX-011: a reviewer is given the open, the taken up and the dropped items, may name them, and may name no other', async () => {
  let dropped = '';
  const { made, prompts, change, directory } = watched((turn) => ({ findings: [{ ...remark('The name is vague.'), repeats: [turn === 1 ? 'abcdef12:3.1' : dropped] }] }));
  allowDeciding(made.repository);
  const open = await put(directory, { kind: 'idea', text: 'Clearer names.' });
  await put(directory, { kind: 'issue', text: 'The names mislead.', repeats: open });
  const taken = await put(directory, { kind: 'task', text: 'Export a year.' });
  dropped = await put(directory, { kind: 'learning', text: 'Names are hard.' });
  await decide(directory, taken, 'take-up');
  await decide(directory, dropped, 'drop');

  await change();

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.match(prompts[0] ?? '', /Report what you see all the same.*give their names under repeats/);
  const given = [
    { name: open, kind: 'idea', text: 'Clearer names.', state: 'open' },
    { name: taken, kind: 'task', text: 'Export a year.', state: 'taken up' },
    { name: dropped, kind: 'learning', text: 'Names are hard.', state: 'dropped' },
  ];
  assert.equal((prompts[0] ?? '').includes(JSON.stringify(given, null, 2)), true);
  const failed = eventsIn(made.file).find((event) => event.type === 'task.failed');
  assert.match(String((failed?.issues as string[])[0]), /a finding repeats "abcdef12:3\.1", which the task did not list as an item/);
  assert.equal(prompts.length, 2);
  // The remark repeats what was dropped, so it is counted there and is not a new item to decide.
  assert.deepEqual(namesOf(openIn(directory)), [[open, 2]]);
});

test('INBOX-012: the logs of items that were put in, decided or given a place, and of the suggestion flow, accept no candidate and are no problem of it', async () => {
  const made = scene(feature);
  const directory = made.repository.directory;
  // The log of the review is left out, so the candidate has only logs about items.
  rmSync(made.file);
  // The base of the place flow holds its policy and the milestones, on a branch of its own.
  made.repository.git('switch', '--quiet', '--create', 'ordering');
  made.repository.write(POLICY_FILE, byPerson);
  made.repository.write('.automa/policies/place.json', byPerson);
  made.repository.write('docs/goals/month-end.md', '# Month end\n');
  made.repository.write('docs/milestones.md', '# Milestones\n\n## first: The first\n\nAn outcome.\n\nGoal: [Month end](goals/month-end.md)\n');
  made.repository.git('add', '.automa/policies', 'docs');
  made.repository.git('commit', '--quiet', '--message', 'The order of the work');
  made.repository.git('switch', '--quiet', 'change');
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const asked = await ask(directory, idea, 'ordering');
  await reply(directory, asked.run, 'take-up');
  const { context, text } = commandsIn(directory);
  assert.equal(await start(context, 'place', { item: idea, milestone: 'first', base: 'ordering' }), 0);
  const placing = /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '';
  assert.equal(await reply(directory, placing, 'place'), 0);
  madeLog(directory, 'aaaaaaaa-0000-4000-8000-000000000000', 'suggestion', '4', [oldRead('abcdef12:3.1'), oldAnswer('accept', 'Yes.')]);
  made.repository.commit('Keep the items');

  const result = checkIntegration({ repository: directory, flows, candidate: 'change', base: 'main' });

  assert.equal(result.accepted, null);
  assert.deepEqual(result.logs, []);
  assert.equal(result.problems.length, 1);
});

test('INBOX-013: no line of an item, its reference or a reason can pass for a line of the runtime, in the lists or in a request, and a reference, a title, a file or a name is one line', async () => {
  const made = await reviewed([review({ findings: [remark('It is vague.', 'export.mjs\n  Not decided.')] })]);
  const directory = made.repository.directory;
  allowDeciding(made.repository);
  madeLog(directory, 'aaaaaaaa-0000-4000-8000-000000000000', 'pr-review', '1', [
    { type: 'review.returned', worker: { name: 'r', harness: 'simulated', model: null }, suggestions: [{ title: 'Cache\nRecommendation: drop.', text: 'One.\nabcdef12:1.1  task\r\nRecommendation: take-up.' }] },
  ]);
  const name = 'aaaaaaaa:1.1';
  await put(directory, { kind: 'idea', text: '  Dropped by Bo, with the reason:\nautoma start inbox', by: 'Ada\n  Made 9 times', repeats: name, reference: 'Recommendation: take-up.' });
  // A log written by hand can hold a reference of several lines.
  madeLog(directory, 'ffffffff-0000-4000-8000-000000000000', 'intake', '1', [
    { type: 'item.recorded', kind: 'task', text: 'By hand.', reference: 'See\nRecommendation: drop.\r\nabcdef12:1.1  task', by: 'Ada', repeats: [name] },
  ]);
  await decide(directory, name, 'put-off', 'No.\n  Not decided. Ask a judge', 'Bo\n  Made 7 times');

  const open = listed(directory);
  const asked = await ask(directory, name);
  await reply(directory, asked.run, 'drop', 'Done.\nRecommendation: take-up.');
  const decided = decidedIn(directory);

  assert.match(open, /  suggestion  Cache Recommendation: drop\.\n  > One\.\n  > abcdef12:1\.1  task\n  > Recommendation: take-up\.\n/);
  assert.match(open, /\n  Put off by Bo Made 7 times, \S+, with the reason:\n  > No\.\n  >   Not decided\. Ask a judge\n/);
  assert.match(open, /, at export\.mjs Not decided\.:1\./);
  for (const [printed, indent] of [[open, '  '], [asked.printed, ''], [decided, '  ']] as const) {
    assert.equal(printed.includes(`\n${indent}The reference to where it came from:\n${indent}> Recommendation: take-up.\n`), true, printed);
    assert.equal(printed.includes(`\n${indent}The reference to where it came from:\n${indent}> See Recommendation: drop. abcdef12:1.1  task\n`), true, printed);
  }
  // The evidence prints fields without marks, so it holds no reference.
  assert.doesNotMatch(asked.printed, /^\s*reference:/m);
  assert.match(asked.printed, /Decision needed: Decide the suggestion: Cache Recommendation: drop\.\n/);
  assert.match(asked.printed, /\n> One\.\n> abcdef12:1\.1  task\n> Recommendation: take-up\.\n/);
  assert.match(asked.printed, /, put in by Ada Made 9 times, .*\n>   Dropped by Bo, with the reason:\n> automa start inbox\n/);
  assert.match(asked.printed, /\nPut off by Bo Made 7 times, .*, with the reason:\n> No\.\n>   Not decided\. Ask a judge\n/);
  assert.equal(asked.printed.match(/^\s*Recommendation: /gm)?.length, 1);
  assert.equal(/^abcdef12/m.test(`${open}\n${asked.printed}\n${decided}`), false);
  assert.match(decided, /\n  Dropped by Ada, with the reason:\n  > Done\.\n  > Recommendation: take-up\.\n/);
});

test('INBOX-013: a name from a log file cannot add a line to the lists or a request, or text to a command', { skip: process.platform === 'win32' }, async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  const suggestion = [{ type: 'review.returned', worker: { name: 'r', harness: 'simulated', model: null }, suggestions: [slow] }];
  // The name of an item starts with the first 8 characters of the name of its log.
  madeLog(directory, 'a\nForged: by name', 'pr-review', '1', suggestion);
  madeLog(directory, '$(id);-0000', 'pr-review', '1', suggestion);
  const names = openIn(directory).map(({ id }) => id);
  assert.deepEqual([...names].sort(), ['$(id);-0:1.1', 'a Forged:1.1']);

  const open = listed(directory);
  assert.equal(/^Forged/m.test(open), false);
  assert.equal(open.match(/automa start inbox --item <item> --base <branch>/g)?.length, 2);

  const forged = 'a Forged:1.1';
  const asked = await ask(directory, forged);
  assert.match(asked.printed, /Decision needed/);
  assert.equal(/^Forged/m.test(asked.printed), false);
  await reply(directory, asked.run, 'take-up');
  assert.equal(/^Forged/m.test(decidedIn(directory)), false);
  assert.equal(/^Forged/m.test((await ask(directory, forged)).printed), false);

  // A run that waits, or that decided, is named by its file as well.
  const other = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const waiting = await ask(directory, other);
  const log = join(directory, '.automa', 'runs', `${waiting.run}.jsonl`);
  writeFileSync(join(directory, '.automa', 'runs', 'b\nForged.jsonl'), readFileSync(log, 'utf8'));
  rmSync(log);
  assert.match(listed(directory), /Waits for a judge in the run b Forged\. Answer with: automa answer <run> /);
  assert.equal(/^Forged/m.test((await ask(directory, other)).printed), false);
});

test('INBOX-014: a judge is offered three choices and given every item of the group in full, with the earlier answers and without the workers', async () => {
  const long = { title: 'Many things', text: Array.from({ length: 30 }, (_, index) => `Point ${index + 1}.`).join('\n'), repeats: [] };
  const reviewing = scene(feature);
  const directory = reviewing.repository.directory;
  await reviewing.steps(Object.assign(suggesting(long), { identity: { name: 'secret-name', harness: 'secret-harness', model: 'secret-model' } }));
  const name = `${reviewing.run.id.slice(0, 8)}:3.1`;
  allowDeciding(reviewing.repository);
  const idea = await put(directory, { kind: 'idea', text: 'The same many things.', repeats: name });
  const first = await decide(directory, idea, 'put-off', 'Ask again next month.', 'Bo');

  // Named by its later member, the group is the same.
  const { printed } = await ask(directory, idea);

  assert.match(printed, /Decision needed: Decide the suggestion: Many things\nShould this become work\? It was made 2 times, in 2 runs, and whoever made these items said that they repeat each other\./);
  assert.match(printed, new RegExp(`\\n${name}  suggestion, from the reviewer of a pr-review run, in the run ${reviewing.run.id}, \\d{4}-\\d{2}-\\d{2}: Many things\\n> Point 1\\.\\n`));
  for (let index = 1; index <= 30; index += 1) assert.equal(printed.includes(`\n> Point ${index}.\n`), true, `Point ${index} is shown`);
  assert.match(printed, new RegExp(`\\n${idea}  idea, put in by Ada, in the run [0-9a-f-]{36}, \\d{4}-\\d{2}-\\d{2}\\n> The same many things\\.\\n`));
  assert.match(printed, new RegExp(`Earlier answers about these items:\\n\\nPut off by Bo, \\d{4}-\\d{2}-\\d{2}, in the run ${first.run}, about ${name} ${idea}, with the reason:\\n> Ask again next month\\.\\n`));
  assert.match(printed, /  made: 2\n/);
  assert.match(printed, /\n  take-up: .*\n(    .*\n)+  drop: .*\n(    .*\n)+  put-off: /);
  assert.equal(printed.includes('secret'), false);
});

test('INBOX-014: a remark or a fault is shown with its review, its file and why it was not corrected', async () => {
  const made = await reviewed([review({ findings: [fault('A header line.')] }), review({ answer: 'not corrected', why: 'The line is still there.' })], { rounds: 2, work: [goodWork, secondRound] });
  await accept(made);
  allowDeciding(made.repository);
  const [group] = openIn(made.repository.directory);

  const { printed } = await ask(made.repository.directory, group?.id ?? '');

  assert.match(printed, /Decision needed: Decide the fault that came in on \d{4}-\d{2}-\d{2}\nShould this item become work\? It was made once\./);
  assert.match(printed, new RegExp(`  fault, from the plan review of a change run, in the run ${made.run.id}, at export\\.mjs:1, \\d{4}-\\d{2}-\\d{2}\\n> A header line\\.\\nAnswered as not corrected, with the reason:\\n> The line is still there\\.\\n`));
});

test('INBOX-015: the runtime recommends nothing, only a kind of judge the policy names can answer, and the policy never decides', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  allowDeciding(repository, JSON.stringify({ format: 1, judges: ['agent'] }), 'agents');
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const two = await put(directory, { kind: 'idea', text: 'Export a day.' });
  const judged = async (item: string, base: string) => {
    const asked = await ask(directory, item, base);
    assert.match(asked.printed, /Recommendation: none\. The runtime has nothing to recommend from\./);
    return resumeRun(inboxFlow, openLog(asked.file));
  };
  const given = (kind: 'person' | 'agent' | 'policy') => ({ option: 'drop', by: { kind, name: 'Judge' }, through: 'test', reason: 'No.' });

  const byPeople = await judged(one, 'deciding');
  assert.equal(pendingDecision(byPeople)?.recommendation, null);
  assert.deepEqual(pendingDecision(byPeople)?.judges, ['person']);
  assert.throws(() => answerDecision(byPeople, given('agent')), /does not let an agent answer/);
  assert.throws(() => answerDecision(byPeople, given('policy')), /a policy does not decide/);
  answerDecision(byPeople, given('person'));

  const byAgents = await judged(two, 'agents');
  assert.deepEqual(pendingDecision(byAgents)?.judges, ['agent']);
  assert.throws(() => answerDecision(byAgents, given('person')), /does not let a person answer/);
  answerDecision(byAgents, given('agent'));
  assert.equal(byAgents.snapshot().value, 'dropped');
});

test('INBOX-016: without a valid policy on the base the run stops with a fault that says why, and no judge is asked', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const invalid: [string, string, RegExp][] = [
    ['no-judges', JSON.stringify({ format: 1, judges: [] }), /"policy\.recorded" is not valid: policy\.judges: /],
    ['unknown', JSON.stringify({ format: 1, judges: ['person'], mode: 'auto' }), /policy: Unrecognized key: "mode"/],
    ['format', JSON.stringify({ format: 2, judges: ['person'] }), /policy\.format: /],
    ['not-json', 'judges: person', /is not valid JSON/],
  ];
  for (const [branch, text] of invalid) allowDeciding(repository, text, branch);
  // A policy that is only in the working tree does not count.
  repository.write(POLICY_FILE, byPerson);

  for (const [base, , says] of [['main', '', /holds no policy at \.automa\/policies\/inbox\.json/] as const, ...invalid]) {
    const asked = await ask(directory, idea, base);
    assert.equal(asked.code, 1, base);
    assert.match(asked.printed, /The run stopped with a fault in state "recording": /);
    assert.match(asked.printed, says);
    assert.doesNotMatch(asked.printed, /Decision needed/);
    assert.deepEqual(eventsIn(asked.file).map((event) => event.type), ['run.started'], base);
  }

  rmSync(join(directory, POLICY_FILE));
  allowDeciding(repository);
  const asked = await ask(directory, idea);
  const recorded = eventsIn(asked.file)[1];
  assert.equal(recorded?.type, 'policy.recorded');
  assert.deepEqual(recorded?.policy, { format: 1, judges: ['person'] });
  assert.equal(recorded?.policyVersion, repository.git('rev-parse', `deciding:${POLICY_FILE}`));
});

test('INBOX-017: an answer is recorded with what the judge saw, needs a reason, and counts for the whole group', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  await put(directory, { kind: 'task', text: 'A year at once.', repeats: one });
  const two = await put(directory, { kind: 'issue', text: 'A day is missing.' });
  const three = await put(directory, { kind: 'learning', text: 'Name the columns.' });

  const asked = await ask(directory, one);
  await assert.rejects(reply(directory, asked.run, 'take-up', ''), /reason: expected text/);
  assert.equal(await reply(directory, asked.run, 'take-up', 'Twice is enough.'), 0);
  const answered = eventsIn(asked.file).at(-1);
  assert.equal(answered?.type, 'decision.answered');
  assert.equal(answered?.option, 'take-up');
  assert.deepEqual(answered?.by, { kind: 'person', name: 'Ada', recognized: { how: 'declared', from: 'by' } });
  assert.equal(answered?.reason, 'Twice is enough.');
  assert.equal((answered?.request as { question: string }).question.includes('> A year at once.'), true);

  assert.equal(await reply(directory, (await ask(directory, two)).run, 'drop'), 1);
  assert.equal(await reply(directory, (await ask(directory, three)).run, 'put-off', 'Not yet.', 'Bo'), 1);
  await decide(directory, three, 'put-off', 'Still not.', 'Cy');

  assert.deepEqual(namesOf(openIn(directory)), [[three, 1]]);
  assert.match(listed(directory), /\n  Put off by Cy, \d{4}-\d{2}-\d{2}, with the reason:\n  > Still not\.\n  Not decided\./);
});

test('INBOX-017: an answer that the judge of another was shown is the earlier, also when the logs give it the same time or a later one', async () => {
  for (const [first, second] of BOTH_ORDERS) {
    for (const at of [LATE, EARLY]) {
      const repository = newRepository(null);
      const { directory } = repository;
      allowDeciding(repository);
      const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
      const shown = await decide(directory, idea, 'put-off', 'First.', 'Bo');
      const after = await decide(directory, idea, 'put-off', 'Second.', 'Cy');
      renamed(directory, shown.run, first);
      renamed(directory, after.run, second);
      timed(directory, first, LATE);
      timed(directory, second, at);

      assert.deepEqual(openIn(directory)[0]?.answers.map(({ by }) => by), ['Bo', 'Cy'], `${first} ${at}`);
      assert.match(listed(directory), /\n  Put off by Cy, \d{4}-\d{2}-\d{2}, with the reason:\n  > Second\.\n/);
    }
  }
});

test('INBOX-018: a group that is decided, waits for a judge or has a question still to be published is not asked about again, and one that was put off is', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const two = await put(directory, { kind: 'task', text: 'A year at once.', repeats: one });
  const stopped = async (item: string, says: string) => {
    const asked = await ask(directory, item);
    assert.equal(asked.code, 1);
    assert.equal(asked.printed.includes(`The run ended as stopped.\n${says}`), true, asked.printed);
    assert.doesNotMatch(asked.printed, /Decision needed/);
  };

  const first = await ask(directory, one);
  await stopped(two, `The run ${first.run} already waits for a judge to decide it.`);
  await reply(directory, first.run, 'put-off');
  const second = await decide(directory, two, 'take-up');
  await stopped(one, `It was taken up in the run ${second.run}.`);
  await stopped('abcdef12:3.9', 'No log in .automa/runs/ holds an item with this name.');
  const other = await put(directory, { kind: 'idea', text: 'Export a day.' });
  const third = await decide(directory, other, 'drop');
  await stopped(other, `It was dropped in the run ${third.run}.`);

  allowDeciding(repository, toHost, 'publishing');
  const held = await put(directory, { kind: 'idea', text: 'Export a week.' });
  const restore = unreachable(directory);
  const unpublished = await ask(directory, held, 'publishing');
  restore();
  assert.equal(unpublished.code, 1);
  await stopped(held, `The run ${unpublished.run} holds the decision: it has still to publish its question.`);
});

test('INBOX-019: of several answers that cover a group, the earliest take up or drop counts, and the list shows one that went the other way', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  const idea = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const first = await ask(directory, idea);
  const asked = readFileSync(first.file, 'utf8');
  // As when other branches asked about the same item and were merged.
  const others = ['00000000-0000-4000-8000-000000000000', 'eeeeeeee-0000-4000-8000-000000000000', 'ffffffff-0000-4000-8000-000000000000'];
  for (const other of others) writeFileSync(join(directory, '.automa', 'runs', `${other}.jsonl`), asked.replaceAll(first.run, other));

  await reply(directory, others[0] ?? '', 'put-off', 'Later.', 'Bo');
  await reply(directory, others[2] ?? '', 'drop', 'Not needed.', 'Cy');
  await reply(directory, first.run, 'take-up', 'Needed.', 'Ada');

  assert.deepEqual(openIn(directory), []);
  assert.match(decidedIn(directory), new RegExp(`  Dropped by Cy, with the reason:\\n  > Not needed\\.\\n  Another run decided otherwise: taken up by Ada, in the run ${first.run}\\.\\n`));
  assert.doesNotMatch(decidedIn(directory), /Later\.|by Bo/);
});

test('INBOX-019: of two answers at the same time, that of the run whose name comes first counts', () => {
  for (const [one, other] of [['take-up', 'drop'], ['drop', 'take-up']] as const) {
    const { directory } = newRepository(null);
    const item = 'cccccccc-0000-4000-8000-000000000000';
    putByHand(directory, item, EARLY);
    judgedByHand(directory, HIGH, nameIn(item), other, LATE);
    judgedByHand(directory, LOW, nameIn(item), one, LATE);

    const [group] = inboxIn(directory).decided;

    assert.deepEqual([group?.decided?.run, group?.decided?.choice], [LOW, one]);
    assert.deepEqual(group?.otherwise.map(({ run, choice }) => [run, choice]), [[HIGH, other]]);
  }
});

test('INBOX-023: changes that were started for an item at the same time are listed by the names of their runs', () => {
  for (const [integrated, open] of BOTH_ORDERS) {
    const { directory } = newRepository(null);
    const item = 'cccccccc-0000-4000-8000-000000000000';
    putByHand(directory, item, EARLY);
    judgedByHand(directory, 'dddddddd-0000-4000-8000-000000000000', nameIn(item), 'take-up', MIDDLE);
    madeLog(directory, open, 'change', CHANGE_VERSION, [], { at: LATE, input: { item: nameIn(item) } });
    madeLog(directory, integrated, 'change', CHANGE_VERSION, [{ type: 'change.integrated' }], { at: LATE, input: { item: nameIn(item) } });

    const changes = inboxIn(directory).decided[0]?.changes;

    assert.deepEqual(changes?.map(({ run }) => run), [LOW, HIGH]);
    assert.equal(changes?.find(({ run }) => run === integrated)?.state, 'integrated');
  }
});

test('INBOX-020: a decision covers what repeats what the judge was given, and a group joined with an unseen item is open', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  await decide(directory, one, 'drop', 'Not now.');
  const two = await put(directory, { kind: 'task', text: 'A year at once.', repeats: one });
  await put(directory, { kind: 'issue', text: 'Still no year.', repeats: two });

  assert.deepEqual(openIn(directory), []);
  assert.equal((await ask(directory, two)).code, 1);
  assert.match(decidedIn(directory), /  Put in by .*\n  Made 3 times, /);
  assert.match(decidedIn(directory), /\n  2 items joined since that decision\./);

  const unseen = await put(directory, { kind: 'learning', text: 'Nobody has read this.' });
  await put(directory, { kind: 'issue', text: 'They are one.', repeats: `${one} ${unseen}` });

  assert.deepEqual(namesOf(openIn(directory)), [[one, 5]]);
  assert.equal(decidedIn(directory), 'Nothing in .automa/runs/ has been taken up or dropped.');
  const asked = await decide(directory, one, 'take-up');
  assert.match(asked.printed, /> Nobody has read this\./);
  assert.match(asked.printed, /\nDropped by Ada, .*, with the reason:\n> Not now\./);
  assert.deepEqual(openIn(directory), []);
  // The earlier drop did not cover the whole group, so it is not an answer that went the other way.
  assert.doesNotMatch(decidedIn(directory), /decided otherwise|joined since/);
});

test('INBOX-021: the list of what was decided shows each group once, with every item of it oldest first, how often it was made, the choice, who and why', async () => {
  const repository = newRepository(null);
  const { directory } = repository;
  allowDeciding(repository);
  assert.equal(decidedIn(directory), 'Nothing in .automa/runs/ has been taken up or dropped.');
  const one = await put(directory, { kind: 'idea', text: 'Export a year.' });
  const also = await put(directory, { kind: 'task', text: 'A year at once.', repeats: one });
  const two = await put(directory, { kind: 'issue', text: 'A day is missing.' });
  await put(directory, { kind: 'learning', text: 'Still open.' });
  await decide(directory, one, 'take-up', 'Twice is enough.');
  await decide(directory, two, 'drop', 'It is not.', 'Bo');

  const printed = decidedIn(directory);

  assert.match(
    printed,
    new RegExp(
      `^${one}  idea\\n  > Export a year\\.\\n  Put in by Ada, .*\\n  Made 2 times, last \\d{4}-\\d{2}-\\d{2}\\.\\n  Also ${also}  task\\n  > A year at once\\.\\n  Put in by Ada, .*\\n` +
        `  Taken up by Ada, with the reason:\\n  > Twice is enough\\.\\n  No change was started for it\\. Start one with: automa start change --item ${one} --base <branch>\\n\\n` +
        `${two}  issue\\n  > A day is missing\\.\\n  Put in by Ada, .*\\n  Made once\\.\\n  Dropped by Bo, with the reason:\\n  > It is not\\.\\n$`,
    ),
  );
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const typed = execFileSync(process.execPath, [cli, 'inbox', '--decided', '--repository', directory], { encoding: 'utf8' });
  assert.equal(typed.trimEnd(), printed.trimEnd());
});

test('INBOX-022: the answers of the earlier suggestion flow count, and a run that can no longer be answered holds nothing back', async () => {
  const { repository, directory, name } = await suggested(slow, missing, { ...slow, title: 'Third' }, { ...slow, title: 'Fourth' });
  madeLog(directory, 'aaaaaaaa-0000-4000-8000-000000000000', 'suggestion', '4', [oldRead(name(1)), oldAnswer('accept', 'Yes.')]);
  // The earliest version of the flow recorded no list of what the judge was given.
  madeLog(directory, 'bbbbbbbb-0000-4000-8000-000000000000', 'suggestion', '1', [{ type: 'suggestion.read', suggestion: name(2) }, oldAnswer('reject', 'No.')]);
  madeLog(directory, 'cccccccc-0000-4000-8000-000000000000', 'suggestion', '4', [oldRead(name(3))]);
  madeLog(directory, 'dddddddd-0000-4000-8000-000000000000', 'inbox', '0', [{ type: 'item.read', item: name(4), members: [{ item: name(4) }] }]);

  const { open, decided } = inboxIn(directory);

  assert.deepEqual(decided.map(({ id, decided }) => [id, decided?.choice, decided?.by, decided?.reason]), [[name(1), 'take-up', 'Bo', 'Yes.'], [name(2), 'drop', 'Bo', 'No.']]);
  assert.deepEqual(open.map(({ id, waiting }) => [id, waiting]), [[name(3), null], [name(4), null]]);
  allowDeciding(repository);
  for (const item of [name(3), name(4)]) assert.match((await ask(directory, item)).printed, /Decision needed/);
});

test('SUGGEST-012: a worker is given each group that holds a suggestion, under the name it has also when another kind gave it, with what was decided', async () => {
  const { repository, directory, name, file, rerun } = await suggested(slow, missing);
  const idea = await put(directory, { kind: 'idea', text: 'Cache more.' });
  // The suggestions are moved to after the idea, and the first repeats it, so their group has the name of the idea.
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"at":"[^"]+"/g, '"at":"2099-01-01T00:00:00.000Z"').replace('"repeats":[]', `"repeats":["${idea}"]`));
  const unheld = await put(directory, { kind: 'idea', text: 'No suggestion is in this group.' });
  allowDeciding(repository);
  await decide(directory, name(2), 'drop');
  const prompts: string[] = [];
  const naming = (repeats: string) =>
    readsCandidate(directory, {
      identity: { name: 'stand-in', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return { summary: 'Fine.', findings: [], suggestions: [{ title: 'Again', text: 'As before.', repeats: [repeats] }] };
      },
    });

  const named = rerun();
  await named.steps(naming(idea));
  const other = rerun();
  await other.steps(naming(unheld));

  const given = JSON.parse(prompts[0]?.split('give their names under repeats:\n')[1]?.split('\n\nAnswer with one JSON object')[0] ?? 'null');
  assert.deepEqual(given, [
    { name: idea, title: slow.title, text: slow.text, made: 2, decided: 'not decided' },
    { name: name(2), title: missing.title, text: missing.text, made: 1, decided: 'dropped' },
  ]);
  const log = (run: string) => eventsIn(join(directory, '.automa', 'runs', `${run}.jsonl`));
  assert.equal(log(named.run.id).some((event) => event.type === 'task.failed'), false);
  assert.match(String((log(other.run.id).find((event) => event.type === 'task.failed')?.issues as string[])[0]), /which no earlier suggestion is named/);
});

test('SUGGEST-012: a suggestion of a reviewer may repeat an item the task listed for its findings', async () => {
  let idea = '';
  const { made, change, directory } = watched(() => ({ suggestions: [{ ...slow, repeats: [idea] }] }));
  idea = await put(directory, { kind: 'idea', text: 'Cache the install.' });

  await change();

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.equal(eventsIn(made.file).some((event) => event.type === 'task.failed'), false);
});

test('an item is decided also when the file of the workers is not valid, because the flow hands out no task', async () => {
  const repository = newRepository(null);
  allowDeciding(repository);
  const idea = await put(repository.directory, { kind: 'idea', text: 'Export a year.' });
  repository.write('.automa/workers.json', 'not json');

  const asked = await ask(repository.directory, idea);

  assert.equal(asked.code, 0);
  assert.equal(await reply(repository.directory, asked.run, 'take-up'), 0);
});
