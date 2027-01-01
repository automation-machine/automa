// The milestones, the flow in which a judge places an item in the order of the
// work, and the two commands that show the milestones and name what is next.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
// Places, rejections and changes of these tests have a real order in time.
import './helpers/clock.ts';
import { answer, inbox, milestones, next, resume, start } from '../src/commands.ts';
import { place as placeFlow } from '../src/flows/place.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, pendingDecision, resumeRun } from '../src/kernel/run.ts';
import { milestonesSourceAt } from '../src/runtime/change.ts';
import type { Group } from '../src/runtime/inbox.ts';
import { orderOf, planOf, statedIn } from '../src/runtime/milestones.ts';
import type { Asked } from '../src/runtime/milestones.ts';
import { ada, changeScene, fine, goodWork, plan } from './helpers/change-scene.ts';
import { BOTH_ORDERS, HIGH, LOW, renamed, timed } from './helpers/logs.ts';
import { eventsIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;

const DOCUMENT = 'docs/milestones.md';
const PLACE_POLICY = '.automa/policies/place.json';
const byPerson = JSON.stringify({ format: 1, judges: ['person'] });

const section = (name: string, title: string, outcome = `The outcome of ${name}.`, goal = 'fast-month-end') =>
  `## ${name}: ${title}\n\n${outcome}\n\nGoal: [The goal](goals/${goal}.md)\n`;

const documentOf = (...sections: string[]) => ['# Milestones', 'What comes in which order.', ...sections].join('\n\n');

const stated = documentOf(section('first', 'The first'), section('second', 'The second'));

/** A project with two milestones and the policies of the inbox and of the place flow, all on main. */
function project(options: { policy?: Record<string, unknown>; files?: Record<string, string> } = {}) {
  const scene = changeScene({ ...options, files: { [DOCUMENT]: stated, '.automa/policies/inbox.json': byPerson, [PLACE_POLICY]: byPerson, ...options.files } });
  return { scene, repository: scene.repository, directory: scene.repository.directory };
}

/** Commits files on a branch of its own that starts at main. A file that is null is removed. */
function onBranch({ git, write }: Scene['repository'], branch: string, files: Record<string, string | null>) {
  git('switch', '--quiet', '--create', branch, 'main');
  for (const [path, text] of Object.entries(files)) {
    if (text === null) git('rm', '--quiet', path);
    else {
      write(path, text);
      git('add', path);
    }
  }
  git('commit', '--quiet', '--message', branch);
  git('switch', '--quiet', 'main');
}

function commandsIn(directory: string) {
  const lines: string[] = [];
  const context = { repository: directory, print: (line: string) => lines.push(line) };
  return { context, text: () => lines.splice(0).join('\n') };
}

function listed(directory: string, base = 'main') {
  const { context, text } = commandsIn(directory);
  return { code: milestones(context, { base }), printed: text() };
}

function upNext(directory: string, base = 'main') {
  const { context, text } = commandsIn(directory);
  return { code: next(context, { base }), printed: text() };
}

async function begin(directory: string, flow: string, input: Record<string, string>) {
  const { context, text } = commandsIn(directory);
  const code = await start(context, flow, input);
  const printed = text();
  const run = /Started run ([0-9a-f-]{36})/.exec(printed)?.[1] ?? '';
  return { code, printed, run, file: join(directory, '.automa', 'runs', `${run}.jsonl`) };
}

async function reply(directory: string, run: string, option: string, reason = 'Because.') {
  const { context, text } = commandsIn(directory);
  const code = await answer(context, run, { option, reason, by: 'Ada' });
  return { code, printed: text() };
}

/** Puts an item in, and returns its name. */
async function put(directory: string, text: string, repeats?: string): Promise<string> {
  const { printed } = await begin(directory, 'intake', { by: 'Ada', kind: 'idea', text, ...(repeats === undefined ? {} : { repeats }) });
  return /It is in the inbox as (\S+)\.\n/.exec(printed)?.[1] ?? '';
}

async function decide(directory: string, item: string, option: string, reason = 'Because.') {
  const asked = await begin(directory, 'inbox', { item, base: 'main' });
  return reply(directory, asked.run, option, reason);
}

/** Puts an item in and takes it up. */
async function taken(directory: string, text: string): Promise<string> {
  const item = await put(directory, text);
  await decide(directory, item, 'take-up');
  return item;
}

const propose = (directory: string, input: Record<string, string>) => begin(directory, 'place', { base: 'main', ...input });

/** Proposes a place and has the judge place it. */
async function placed(directory: string, item: string, milestone?: string, before?: string) {
  const asked = await propose(directory, { item, ...(milestone === undefined ? {} : { milestone }), ...(before === undefined ? {} : { before }) });
  assert.match(asked.printed, /Decision needed/);
  await reply(directory, asked.run, 'place');
  return asked;
}

/** The names of the groups of each milestone, in their order. */
function orderIn(directory: string) {
  const { milestones: found } = statedIn(milestonesSourceAt(directory, 'main'));
  return Object.fromEntries(planOf(directory, found).milestones.map(({ name, groups }) => [name, groups.map(({ id }) => id)]));
}

/** Starts a change for an item and leaves it at its plan. */
async function underWay(scene: Scene, item: string) {
  scene.startFor({ item });
  await scene.steps({ planner: [plan()] });
  return scene.id;
}

async function rejected(scene: Scene, item: string, reason: string) {
  const run = await underWay(scene, item);
  answerDecision(scene.run, ada('reject', reason));
  await scene.steps();
  return run;
}

/** A change that stops, in a project whose policy gives one round of work. */
async function halted(scene: Scene, item: string) {
  const run = await underWay(scene, item);
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [(write) => write('value.txt', 'broken\n')] });
  assert.equal(scene.run.snapshot().value, 'stopped');
  return run;
}

async function integrated(scene: Scene, item: string) {
  const run = await underWay(scene, item);
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  assert.equal(scene.run.snapshot().value, 'integrated');
  return run;
}

const logsIn = (directory: string) => readdirSync(join(directory, '.automa', 'runs')).sort();
const contentOfLogs = (directory: string) => logsIn(directory).map((file) => [file, readFileSync(join(directory, '.automa', 'runs', file), 'utf8')]);

test('MILESTONE-001: the milestones are those of the document on the base, in its order, and an edit in the working tree does not count', async () => {
  const { repository, directory } = project();
  onBranch(repository, 'reordered', { [DOCUMENT]: documentOf(section('second', 'The second'), section('third', 'The third')) });
  repository.write(DOCUMENT, documentOf(section('only-here', 'Not committed')));
  const item = await taken(directory, 'Export a year.');
  const headings = (printed: string) => printed.split('\n').filter((line) => /^[a-z-]+  /.test(line));

  assert.deepEqual(headings(listed(directory).printed), ['first  The first', 'second  The second']);
  assert.deepEqual(headings(listed(directory, 'reordered').printed), ['second  The second', 'third  The third']);
  assert.match((await propose(directory, { item, milestone: 'only-here' })).printed, /The base has no milestone named "only-here"\./);
  await placed(directory, item, 'first');
  assert.match(upNext(directory).printed, /^Next, in the milestone first  The first:/);
  assert.equal(upNext(directory, 'reordered').code, 1);
  assert.match((await propose(directory, { item, milestone: 'third', base: 'reordered' })).printed, /Decision needed/);
});

test('MILESTONE-002: a document that is not in order gives no list, no next item and no question, and says what is wrong in which milestone', async () => {
  const { repository, directory } = project();
  const item = await taken(directory, 'Export a year.');
  const cases: [string, string, RegExp][] = [
    ['twice', documentOf(section('first', 'One'), section('first', 'Two')), /The milestone "first" has the same name as an earlier one\./],
    ['name', documentOf(section('Not A Name', 'One')), /The milestone "Not A Name" has no valid name\./],
    ['title', documentOf('## first\n\nAn outcome.\n\nGoal: [G](goals/fast-month-end.md)\n'), /The milestone "first" has no title\./],
    ['outcome', documentOf('## first: One\n\nGoal: [G](goals/fast-month-end.md)\n'), /The milestone "first" has no outcome\./],
    ['goal', documentOf('## first: One\n\nAn outcome.\n'), /The milestone "first" has no goal\./],
    ['unknown', documentOf(section('first', 'One', 'An outcome.', 'nothing')), /The milestone "first" serves the goal "nothing", which the project does not have\./],
  ];
  for (const [base, text, says] of cases) {
    onBranch(repository, base, { [DOCUMENT]: text });

    for (const shown of [listed(directory, base), upNext(directory, base)]) {
      assert.equal(shown.code, 1, base);
      assert.match(shown.printed, says);
      assert.doesNotMatch(shown.printed, /Next|Integrated:|Taken up without/);
    }
    const asked = await propose(directory, { item, milestone: 'first', base });
    assert.equal(asked.code, 1, base);
    assert.match(asked.printed, says);
    assert.doesNotMatch(asked.printed, /Decision needed/);
  }
});

test('MILESTONE-003: a judge is offered to place or to leave, is given the whole basis without a recommendation, and only a named kind of judge answers', async () => {
  const { scene, repository, directory } = project();
  const one = await taken(directory, 'Export a year.');
  await put(directory, 'A year at once.\nWith a second line.', one);
  const two = await taken(directory, 'Export a day.');
  await placed(directory, two, 'first');
  const change = await underWay(scene, one);

  const asked = await propose(directory, { item: one, milestone: 'first', before: two });

  assert.match(asked.printed, new RegExp(`Decision needed: Place ${one} in the milestone first\\nShould this item be placed in the milestone "first"\\?`));
  assert.match(asked.printed, /It has no place now\./);
  assert.match(asked.printed, /It was taken up with the reason:\n> Because\./);
  assert.match(asked.printed, new RegExp(`Changes started for it:\\nIn the run ${change}: under way\\.`));
  assert.match(asked.printed, /> Export a year\./);
  assert.match(asked.printed, /> A year at once\.\n> With a second line\./);
  assert.match(asked.printed, /The milestone "first": The first\nIts outcome:\n> The outcome of first\./);
  assert.match(asked.printed, /It serves the goal "fast-month-end": The month end takes a day\n> # The month end takes a day/);
  assert.match(asked.printed, new RegExp(`in the order they would get:\\n1\\. ${one}  idea  \\(the item that is placed\\)\\n> Export a year\\.\\n2\\. ${two}  idea\\n> Export a day\\.`));
  assert.match(asked.printed, /Recommendation: none\./);
  const run = resumeRun(placeFlow, openLog(asked.file));
  assert.deepEqual(pendingDecision(run)?.options.map(({ id }) => id), ['place', 'leave']);
  assert.equal(pendingDecision(run)?.recommendation, null);
  assert.deepEqual(pendingDecision(run)?.judges, ['person']);
  const given = (kind: 'agent' | 'policy') => ({ option: 'place', by: { kind, name: 'Judge' }, through: 'test', reason: 'Yes.' });
  assert.throws(() => answerDecision(run, given('agent')), /does not let an agent answer/);
  assert.throws(() => answerDecision(run, given('policy')), /a policy does not decide/);
  await reply(directory, asked.run, 'place');

  const out = await propose(directory, { item: two });
  assert.match(out.printed, /Should this item be taken out of its milestone\?\n\nIt is now in the milestone "first", as number 2 of 2\./);
  onBranch(repository, 'agents', { [PLACE_POLICY]: JSON.stringify({ format: 1, judges: ['agent'] }) });
  const byAgent = await propose(directory, { item: one, milestone: 'second', base: 'agents' });
  assert.deepEqual(pendingDecision(resumeRun(placeFlow, openLog(byAgent.file)))?.judges, ['agent']);
});

test('MILESTONE-004: without a valid policy on the base the run stops with a fault that says why, and the log holds a valid one', async () => {
  const { repository, directory } = project();
  const item = await taken(directory, 'Export a year.');
  const cases: [string, string | null, RegExp][] = [
    ['none', null, /holds no policy at \.automa\/policies\/place\.json/],
    ['no-judges', JSON.stringify({ format: 1, judges: [] }), /policy\.judges: /],
    ['unknown', JSON.stringify({ format: 1, judges: ['person'], mode: 'auto' }), /Unrecognized key: "mode"/],
    ['not-json', 'judges: person', /is not valid JSON/],
  ];
  for (const [base, text, says] of cases) {
    onBranch(repository, base, { [PLACE_POLICY]: text });

    const asked = await propose(directory, { item, milestone: 'first', base });

    assert.equal(asked.code, 1, base);
    assert.match(asked.printed, /The run stopped with a fault in state "recording": /);
    assert.match(asked.printed, says);
    assert.deepEqual(eventsIn(asked.file).map(({ type }) => type), ['run.started'], base);
  }

  const asked = await propose(directory, { item, milestone: 'first' });
  const recorded = eventsIn(asked.file)[1];
  assert.equal(recorded?.type, 'policy.recorded');
  assert.deepEqual(recorded?.policy, { format: 1, judges: ['person'] });
  assert.equal(recorded?.policyVersion, repository.git('rev-parse', `main:${PLACE_POLICY}`));
});

test('MILESTONE-005: a place that cannot be given ends as stopped, says which case it is, and asks no judge', async () => {
  const { directory } = project();
  const one = await taken(directory, 'Export a year.');
  const also = await put(directory, 'A year at once.', one);
  const two = await taken(directory, 'Export a day.');
  const open = await put(directory, 'Not decided.');
  const stopped = async (input: Record<string, string>, says: RegExp) => {
    const asked = await propose(directory, input);
    assert.equal(asked.code, 1);
    assert.match(asked.printed, /The run ended as stopped\./);
    assert.match(asked.printed, says);
    assert.doesNotMatch(asked.printed, /Decision needed/);
  };

  await stopped({ item: 'abcdef12:1.1', milestone: 'first' }, /No log holds an item with this name\./);
  await stopped({ item: open, milestone: 'first' }, /It is open: no judge has decided it\./);
  await stopped({ item: one, milestone: 'third' }, /The base has no milestone named "third"\./);
  await stopped({ item: one, milestone: 'first', before: two }, /is not in the milestone "first"\./);
  await stopped({ item: one, milestone: 'first', before: also }, /belongs to the same group\./);
  await stopped({ item: one }, /It is in no milestone, so it cannot be taken out of one\./);
  await assert.rejects(propose(directory, { item: one, before: two }), /before: expected a milestone/);

  const waiting = await propose(directory, { item: one, milestone: 'first' });
  await stopped({ item: also, milestone: 'second' }, new RegExp(`The run ${waiting.run} already waits for a judge`));
});

test('MILESTONE-005: a place that another run has still to publish its question about is not put to a judge, and is not said to wait for one', async () => {
  const { directory } = project({ files: { [PLACE_POLICY]: JSON.stringify({ format: 1, judges: ['person'], host: 'local' }) } });
  const item = await taken(directory, 'Export a year.');
  // A file where the local host keeps its publications makes it fail.
  const publications = join(directory, '.git', 'automa', 'publications');
  mkdirSync(join(directory, '.git', 'automa'), { recursive: true });
  writeFileSync(publications, '');
  const first = await propose(directory, { item, milestone: 'first' });
  assert.match(first.printed, /The run stopped with a fault in state "publishing"/);
  const again = async () => {
    const asked = await propose(directory, { item, milestone: 'second' });
    assert.equal(asked.code, 1);
    assert.match(asked.printed, /The run ended as stopped\./);
    assert.doesNotMatch(asked.printed, /Decision needed/);
    return asked.printed;
  };

  const unpublished = await again();
  assert.match(unpublished, new RegExp(`The run ${first.run} holds the decision about its place: it has still to publish its question\\.`));
  assert.doesNotMatch(unpublished, /waits for a judge/);

  rmSync(publications);
  assert.equal(await resume(commandsIn(directory).context, first.run), 0);
  assert.match(await again(), new RegExp(`The run ${first.run} already waits for a judge to decide its place\\.`));
});

test('MILESTONE-006: the answers are applied from the earliest to the latest, and each is recorded with what the judge saw and needs a reason', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  const c = await taken(directory, 'C.');
  const d = await taken(directory, 'D.');

  await placed(directory, a, 'first');
  await placed(directory, b, 'first');
  await placed(directory, c, 'first', a);
  assert.deepEqual(orderIn(directory), { first: [c, a, b], second: [] });

  // A judge who leaves it changes nothing.
  const left = await propose(directory, { item: b, milestone: 'first', before: c });
  await assert.rejects(reply(directory, left.run, 'leave', ''), /reason: expected text/);
  await reply(directory, left.run, 'leave', 'No.');
  assert.deepEqual(orderIn(directory), { first: [c, a, b], second: [] });
  const answered = eventsIn(left.file).at(-1);
  assert.equal(answered?.option, 'leave');
  assert.deepEqual(answered?.by, { kind: 'person', name: 'Ada', recognized: { how: 'declared', from: 'by' } });
  assert.equal(answered?.reason, 'No.');
  assert.match((answered?.request as { question: string }).question, /> B\./);

  await placed(directory, a, 'second');
  await placed(directory, b);
  assert.deepEqual(orderIn(directory), { first: [c], second: [a] });

  // The item it was to stand before has moved on when the judge answers, so it is last.
  await placed(directory, b, 'first');
  const waiting = await propose(directory, { item: d, milestone: 'first', before: c });
  await placed(directory, c, 'second');
  await reply(directory, waiting.run, 'place');
  const order = { first: [b, d], second: [a, c] };
  assert.deepEqual(orderIn(directory), order);

  // The names of the logs, and so the order they are read in, do not matter.
  const runs = join(directory, '.automa', 'runs');
  logsIn(directory)
    .filter((file) => readFileSync(join(runs, file), 'utf8').includes('"flow":"place"'))
    .forEach((file, index, all) => renameSync(join(runs, file), join(runs, `z${String(all.length - index).padStart(3, '0')}.jsonl`)));
  assert.deepEqual(orderIn(directory), order);
});

test('MILESTONE-007: a place holds for the whole group while it is taken up, and of two placed groups that become one the last decided counts', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, a, 'first');
  const later1 = await put(directory, 'A again.', a);
  assert.deepEqual(orderIn(directory), { first: [a], second: [] });
  // Given under a later item of the group, the place is that of the group.
  await placed(directory, later1, 'second');
  assert.deepEqual(orderIn(directory), { first: [], second: [a] });

  const unseen = await put(directory, 'Nobody has read this.');
  await put(directory, 'They are one.', `${a} ${unseen}`);
  assert.deepEqual(orderIn(directory), { first: [], second: [] });
  assert.doesNotMatch(listed(directory).printed, /> A\./);
  assert.equal(upNext(directory).code, 1);
  await decide(directory, a, 'take-up');
  assert.deepEqual(orderIn(directory), { first: [], second: [a] });

  await placed(directory, b, 'first');
  await put(directory, 'A and B.', `${a} ${b}`);
  await decide(directory, a, 'take-up');
  assert.deepEqual(orderIn(directory), { first: [a], second: [] });
});

/** Says in a later item that two groups are one, and takes the joined group up. */
async function makeOne(directory: string, one: string, other: string) {
  await put(directory, 'They are one.', `${one} ${other}`);
  await decide(directory, one, 'take-up');
}

test('MILESTONE-007: a group joined from two of which one was placed before the other stands where the place decided last put it', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  const c = await taken(directory, 'C.');
  await placed(directory, b, 'first');
  await placed(directory, c, 'first');
  await placed(directory, a, 'first', b);
  assert.deepEqual(orderIn(directory), { first: [a, b, c], second: [] });

  await makeOne(directory, a, b);

  assert.deepEqual(orderIn(directory), { first: [a, c], second: [] });
});

test('MILESTONE-006: a place before an item does not depend on when the log says the item was put in', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, b, 'first');
  // The log that put b in says a later time than every answer that follows.
  const runs = join(directory, '.automa', 'runs');
  const file = logsIn(directory).find((each) => each.startsWith(b.slice(0, 8))) ?? '';
  const ahead = readFileSync(join(runs, file), 'utf8').replace(/"at":"\d{4}/g, '"at":"2999');
  writeFileSync(join(runs, file), ahead);

  await placed(directory, a, 'first', b);

  assert.deepEqual(orderIn(directory), { first: [a, b], second: [] });
});

test('MILESTONE-007: a group that was taken out of its milestone does not take the place from the one it is joined with', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, a, 'first');
  await placed(directory, b, 'first');
  await placed(directory, b);

  await makeOne(directory, a, b);
  assert.deepEqual(orderIn(directory), { first: [a], second: [] });

  // Taken out as one group, it has no place.
  await placed(directory, a);
  assert.deepEqual(orderIn(directory), { first: [], second: [] });
});

test('MILESTONE-007: a place before a group that is joined later, or was joined before, is before what the judge saw', async () => {
  const { directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  const c = await taken(directory, 'C.');
  const d = await taken(directory, 'D.');
  const e = await taken(directory, 'E.');
  await placed(directory, b, 'first');
  await placed(directory, c, 'first');
  await placed(directory, a, 'first');
  await placed(directory, d, 'first', b);

  await makeOne(directory, a, b);
  assert.deepEqual(orderIn(directory), { first: [d, c, a], second: [] });

  await placed(directory, e, 'first', a);
  assert.deepEqual(orderIn(directory), { first: [d, c, e, a], second: [] });
});

test('MILESTONE-008: an item is under way, integrated or without a change, and a change that ended or follows another version is shown with its run', async () => {
  const { scene, directory } = project({ policy: { checkRounds: 1 } });
  const done = await taken(directory, 'Done.');
  const going = await taken(directory, 'Going.');
  const also = await put(directory, 'Going too.', going);
  const refused = await taken(directory, 'Refused.');
  const stuck = await taken(directory, 'Stuck.');
  const old = await taken(directory, 'Old.');
  const no = await rejected(scene, refused, 'Not like this.');
  const stopped = await halted(scene, stuck);
  await underWay(scene, also);
  await underWay(scene, old);
  const oldRun = scene.id;
  writeFileSync(scene.file, readFileSync(scene.file, 'utf8').replace(/"flow":"change","version":"\d+"/, '"flow":"change","version":"18"'));
  await integrated(scene, done);

  const { printed } = listed(directory);
  const of = (name: string) => printed.split('\n\n').find((part) => part.startsWith(`${name}  `)) ?? '';

  assert.match(of(done), /State: integrated\./);
  assert.match(of(going), /State: under way\./);
  assert.match(of(refused), new RegExp(`State: without a change\\.\\n  In the run ${no}: rejected, with the reason:\\n  > Not like this\\.`));
  assert.match(of(stuck), new RegExp(`State: without a change\\.\\n  In the run ${stopped}: stopped, with the reason:\\n  > A new criterion still has no test`));
  assert.match(of(old), new RegExp(`State: without a change\\.\\n  In the run ${oldRun}: stopped, with the reason:\\n  > It follows version 18 of the change flow, and Automa has version \\d+ now`));
});

test('MILESTONE-009: the milestones are listed with their goal, counts and groups, then what has no milestone with the command that places it', async () => {
  const { scene, repository, directory } = project();
  const done = await taken(directory, 'Done.');
  const open = await put(directory, 'Taken.');
  const asked = await begin(directory, 'inbox', { item: open, base: 'main' });
  const takenUp = await reply(directory, asked.run, 'take-up');
  assert.match(takenUp.printed, new RegExp(`Give it a place in the order of the work with: automa start place --item ${open} --milestone <milestone> --base <branch>`));
  const waits = await taken(directory, 'Waits.');
  await placed(directory, done, 'first');
  await integrated(scene, done);

  const { code, printed } = listed(directory);

  assert.equal(code, 0);
  assert.match(printed, /^first  The first\n  > The outcome of first\.\n  Goal: fast-month-end  The month end takes a day\n  Integrated: 1, under way: 0, without a change: 0\.\n  Every item of it is integrated\. That does not say that its outcome was achieved\./);
  assert.match(printed, new RegExp(`\\n${done}  idea\\n  > Done\\.\\n`));
  assert.match(printed, /second  The second\n.*\n.*\n  Integrated: 0, under way: 0, without a change: 0\.\n  No item is in this milestone\./);
  assert.match(printed, new RegExp(`Taken up without a milestone, oldest first:\\n\\n${open}  idea[\\s\\S]*Propose a place with: automa start place --item ${open} --milestone <milestone> --base main[\\s\\S]*${waits}  idea`));

  onBranch(repository, 'renamed', { [DOCUMENT]: documentOf(section('second', 'The second')) });
  assert.match(listed(directory, 'renamed').printed, new RegExp(`Taken up without a milestone[\\s\\S]*${done}  idea[\\s\\S]*It was placed in the milestone "first", which the document no longer has\\.`));
  onBranch(repository, 'bare', { [DOCUMENT]: null });
  const bare = listed(directory, 'bare');
  assert.equal(bare.code, 0);
  assert.match(bare.printed, /^The project has stated no milestones in docs\/milestones\.md on bare\./);
  assert.match(bare.printed, new RegExp(`${done}  idea[\\s\\S]*${open}  idea[\\s\\S]*${waits}  idea`));
});

test('MILESTONE-010: the next work is the first placed item without a change, and an earlier milestone with work under way does not hold back a later one', async () => {
  const { scene, directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  const also = await put(directory, 'B again.', b);
  const c = await taken(directory, 'C.');
  await placed(directory, b, 'second');
  await placed(directory, c, 'first');
  await placed(directory, a, 'first', c);
  assert.match(upNext(directory).printed, new RegExp(`^Next, in the milestone first  The first:\\n${a}  idea\\n`));

  const first = await underWay(scene, a);
  const second = await underWay(scene, c);
  const { code, printed } = upNext(directory);

  assert.equal(code, 0);
  assert.match(printed, new RegExp(`^Next, in the milestone second  The second:\\n${b}  idea\\n  > B\\.\\n[\\s\\S]*Also ${also}  idea\\n  > B again\\.`));
  assert.match(printed, new RegExp(`Start its change with: automa start change --item ${b} --base main\\n`));
  assert.match(printed, new RegExp(`Passed over: ${a} in the milestone first\\.\\n  A change is under way in the run ${first}\\.\\nPassed over: ${c} in the milestone first\\.\\n  A change is under way in the run ${second}\\.`));
});

test('MILESTONE-011: an item whose changes were all stopped keeps its turn and is named with each run and why it stopped', async () => {
  const { scene, directory } = project({ policy: { checkRounds: 1 } });
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, a, 'first');
  await placed(directory, b, 'first');
  const runs = [await halted(scene, a), await halted(scene, a)];

  const { code, printed } = upNext(directory);

  assert.equal(code, 0);
  assert.match(printed, new RegExp(`^Next, in the milestone first  The first:\\n${a}  idea\\n`));
  for (const run of runs) assert.match(printed, new RegExp(`In the run ${run}: stopped, with the reason:\\n  > A new criterion still has no test`));
});

test('MILESTONE-012: an item whose change was rejected is passed over until a judge places it again, also in the place it had', async () => {
  const { scene, directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, a, 'first');
  await placed(directory, b, 'first');
  const run = await rejected(scene, a, 'We do not want it so.');

  const held = upNext(directory);

  assert.match(held.printed, new RegExp(`^Next, in the milestone first  The first:\\n${b}  idea\\n`));
  assert.match(
    held.printed,
    new RegExp(`Passed over: ${a} in the milestone first\\.\\n  A change was rejected in the run ${run}, with the reason:\\n  > We do not want it so\\.\\n  It waits until a judge places it again: automa start place --item ${a} --milestone first --base main`),
  );

  await placed(directory, a, 'first', b);
  assert.match(upNext(directory).printed, new RegExp(`^Next, in the milestone first  The first:\\n${a}  idea\\n`));
  assert.deepEqual(orderIn(directory).first, [a, b]);
});

test('MILESTONE-012: a rejection the judge was shown is before the place whatever the times say, and any other at the same time is after it', async () => {
  const at = '2020-01-01T00:00:00.000Z';
  const muchLater = '2999-01-01T00:00:00.000Z';
  for (const [change, place] of BOTH_ORDERS) {
    const { scene, directory } = project();
    const a = await taken(directory, 'A.');
    const b = await taken(directory, 'B.');
    const first = await placed(directory, a, 'first');
    await placed(directory, b, 'first');
    const run = await rejected(scene, a, 'No.');
    renamed(directory, run, change);
    renamed(directory, first.run, place);

    // The judge of the place was not shown the rejection, and both have the same time.
    timed(directory, change, at);
    timed(directory, place, at);
    assert.match(upNext(directory).printed, new RegExp(`^Next, in the milestone first  The first:\\n${b}  idea\\n[\\s\\S]*A change was rejected in the run ${change},`), change);

    // The judge who places it again is shown it. The rejection then has a later time, and then the same one.
    const again = await placed(directory, a, 'first', b);
    assert.match(again.printed, new RegExp(`In the run ${change}: rejected\\.`));
    timed(directory, change, muchLater);
    assert.match(upNext(directory).printed, new RegExp(`^Next, in the milestone first  The first:\\n${a}  idea\\n`), change);
    timed(directory, again.run, muchLater);
    assert.match(upNext(directory).printed, new RegExp(`^Next, in the milestone first  The first:\\n${a}  idea\\n`), change);
  }
});

test('MILESTONE-006: of two answers at the same time, that of the run whose name comes first is applied first', async () => {
  for (const [one, other] of BOTH_ORDERS) {
    const { directory } = project();
    const a = await taken(directory, 'A.');
    const b = await taken(directory, 'B.');
    const placingA = await placed(directory, a, 'first');
    const placingB = await placed(directory, b, 'first');
    renamed(directory, placingA.run, one);
    renamed(directory, placingB.run, other);
    timed(directory, LOW, '2999-01-01T00:00:00.000Z');
    timed(directory, HIGH, '2999-01-01T00:00:00.000Z');

    assert.deepEqual(orderIn(directory).first, one === LOW ? [a, b] : [b, a]);
  }
});

test('MILESTONE-007: of two groups placed at the same time that become one, the place of the run whose name comes last counts', async () => {
  for (const [one, other] of BOTH_ORDERS) {
    const { directory } = project();
    const a = await taken(directory, 'A.');
    const b = await taken(directory, 'B.');
    const placingA = await placed(directory, a, 'first');
    const placingB = await placed(directory, b, 'second');
    const at = new Date().toISOString();
    renamed(directory, placingA.run, one);
    renamed(directory, placingB.run, other);
    timed(directory, LOW, at);
    timed(directory, HIGH, at);
    await makeOne(directory, a, b);

    assert.deepEqual(orderIn(directory), one === HIGH ? { first: [a], second: [] } : { first: [], second: [a] });
  }
});

test('MILESTONE-006, MILESTONE-007: answers at the same time are ordered by the name of their run, in whatever order the logs are read', () => {
  // The logs of a directory are read in the order the file system gives them, which on some follows the names and
  // on others does not. The rule is therefore given the answers in both orders here.
  const group = (id: string, ...others: string[]) => ({ id, members: [id, ...others].map((each) => ({ id: each })) }) as unknown as Group;
  const placing = (run: string, item: string, milestone: string): Asked => ({ run, at: '2027-01-01T00:00:00.000Z', given: [item], milestone, before: [], rejections: [], choice: 'place', waits: false });
  const bothWays = (one: Asked, other: Asked) => [[one, other], [other, one]];

  for (const asked of bothWays(placing(LOW, 'a', 'first'), placing(HIGH, 'b', 'first'))) {
    assert.deepEqual(orderOf([group('a'), group('b')], asked).lists.get('first'), ['a', 'b']);
  }
  for (const asked of bothWays(placing(HIGH, 'a', 'first'), placing(LOW, 'b', 'first'))) {
    assert.deepEqual(orderOf([group('a'), group('b')], asked).lists.get('first'), ['b', 'a']);
  }
  for (const asked of bothWays(placing(LOW, 'a', 'first'), placing(HIGH, 'b', 'second'))) {
    const { lists } = orderOf([group('a', 'b')], asked);
    assert.deepEqual([lists.get('first'), lists.get('second')], [[], ['a']]);
  }
  for (const asked of bothWays(placing(HIGH, 'a', 'first'), placing(LOW, 'b', 'second'))) {
    const { lists } = orderOf([group('a', 'b')], asked);
    assert.deepEqual([lists.get('first'), lists.get('second')], [['a'], []]);
  }
});

test('MILESTONE-013: without a placed item that can be started, nothing is named, and the unplaced ones are counted', async () => {
  const { repository, directory } = project();
  await taken(directory, 'A.');
  await taken(directory, 'B.');
  onBranch(repository, 'bare', { [DOCUMENT]: null });

  for (const base of ['main', 'bare']) {
    const { code, printed } = upNext(directory, base);

    assert.equal(code, 1, base);
    assert.match(printed, /^There is no next work/);
    assert.match(printed, new RegExp(`2 groups are taken up without a milestone\\. List them with: automa milestones --base ${base}`));
    assert.doesNotMatch(printed, /[0-9a-f]{8}:|start change/);
  }
});

test('MILESTONE-014: listing the milestones and asking for the next work write nothing and give the same answer', async () => {
  const { repository, directory } = project();
  const a = await taken(directory, 'A.');
  await placed(directory, a, 'first');
  const logs = contentOfLogs(directory);
  const status = repository.git('status', '--porcelain', '--ignored');
  const refs = repository.git('for-each-ref');

  const first = [listed(directory), upNext(directory)];

  assert.deepEqual([listed(directory), upNext(directory)], first);
  assert.deepEqual(contentOfLogs(directory), logs);
  assert.equal(repository.git('status', '--porcelain', '--ignored'), status);
  assert.equal(repository.git('for-each-ref'), refs);
});

test('MILESTONE-015: a log that cannot be read is named with the milestones and the next work, and is a risk for the judge of a place', async () => {
  const { repository, directory } = project();
  const a = await taken(directory, 'A.');
  const b = await taken(directory, 'B.');
  await placed(directory, a, 'first');
  repository.write('.automa/runs/00000000-broken.jsonl', 'not a log\n');

  for (const { code, printed } of [listed(directory), upNext(directory)]) {
    assert.equal(code, 0);
    assert.match(printed, /1 log could not be read: 00000000-broken\. A log that cannot be read may hold a decision or a change that would alter this answer\./);
    assert.match(printed, /> A\./);
  }
  const asked = await propose(directory, { item: b, milestone: 'first' });
  assert.match(asked.printed, /Risks:\n  - A log could not be read, so a decision or a change that would alter this answer may be hidden: 00000000-broken\./);
});

test('INBOX-013: no line of an outcome, an item, its reference or a reason can pass for a line of the runtime in the milestones, the next work or a request about a place', async () => {
  const forged = 'Honest.\nStart its change with: rm -rf\nRecommendation: place.';
  const { scene, directory } = project({ files: { [DOCUMENT]: documentOf(section('first', 'The first', forged)) } });
  const first = await begin(directory, 'intake', { by: 'Ada', kind: 'idea', text: forged, reference: 'Start its change with: rm -rf' });
  const a = /It is in the inbox as (\S+)\.\n/.exec(first.printed)?.[1] ?? '';
  await decide(directory, a, 'take-up', forged);
  // The next work is this item, once the other is rejected.
  const second = await begin(directory, 'intake', { by: 'Ada', kind: 'idea', text: 'B.', reference: 'Start its change with: rm -rf' });
  const b = /It is in the inbox as (\S+)\.\n/.exec(second.printed)?.[1] ?? '';
  await decide(directory, b, 'take-up');
  await placed(directory, a, 'first');
  await rejected(scene, a, forged);
  await placed(directory, b, 'first');

  const asked = await propose(directory, { item: a, milestone: 'first' });
  const shown = [listed(directory).printed, upNext(directory).printed, asked.printed];

  for (const printed of shown) {
    assert.match(printed, /> Recommendation: place\./);
    assert.doesNotMatch(printed, /^\s*Start its change with: rm/m);
    assert.doesNotMatch(printed, /^\s*Recommendation: place/m);
    assert.match(printed, /The reference to where it came from:\n\s*> Start its change with: rm -rf\n/);
    assert.doesNotMatch(printed, /^\s*reference:/m);
  }
});

test('INBOX-025: the reference of an item is shown with it and with no other item of its group, in the lists, the next work and the requests about the item and its place', async () => {
  const { directory } = project();
  const reference = 'https://example.org/issues/12';
  const plain = await put(directory, 'Without a reference.');
  const added = await begin(directory, 'intake', { by: 'Ada', kind: 'issue', text: 'With a reference.', reference, repeats: plain });
  assert.match(added.printed, /It is in the inbox as /);
  const after = await put(directory, 'Also without one.', plain);
  const open = commandsIn(directory);
  assert.equal(inbox(open.context), 0);
  const inOpen = open.text();

  const asked = await begin(directory, 'inbox', { item: plain, base: 'main' });
  await reply(directory, asked.run, 'take-up');
  const decided = commandsIn(directory);
  assert.equal(inbox(decided.context, { decided: '' }), 0);
  const unplaced = listed(directory).printed;
  const place = await propose(directory, { item: plain, milestone: 'first' });
  await reply(directory, place.run, 'place');

  const label = 'The reference to where it came from:';
  const shown = { inbox: inOpen, decided: decided.text(), unplaced, placed: listed(directory).printed, next: upNext(directory).printed, item: asked.printed, place: place.printed };
  for (const [where, printed] of Object.entries(shown)) {
    // Under the text of the item that has it, and under no other text.
    assert.match(printed, new RegExp(`> With a reference\\.\\n *${label}\\n *> ${reference.replaceAll('.', '\\.')}\\n`), where);
    assert.equal(printed.split(label).length - 1, 1, where);
    assert.equal(printed.split(reference).length - 1, 1, where);
  }
  assert.equal(shown.item.includes(after), true);

  const alone = project().directory;
  const only = await put(alone, 'Nothing is said.');
  const question = await begin(alone, 'inbox', { item: only, base: 'main' });
  const list = commandsIn(alone);
  assert.equal(inbox(list.context), 0);
  assert.doesNotMatch(`${list.text()}\n${question.printed}`, /reference/i);
});

test('INBOX-026: logs from before an item could have a reference are listed as before, and the runs among them that wait can still be answered', async () => {
  const { scene, directory } = project();
  const item = await taken(directory, 'Export a year.');
  await placed(directory, item, 'first');
  const run = await underWay(scene, item);
  const open = await put(directory, 'Still open.');
  const deciding = await begin(directory, 'inbox', { item: open, base: 'main' });
  const other = await taken(directory, 'Waits for its place.');
  const placing = await propose(directory, { item: other, milestone: 'first' });

  // As they were recorded before: no field for a reference anywhere, and the versions the flows had then.
  const before: Record<string, string> = { intake: '1', inbox: '1', place: '1', change: '21' };
  for (const file of logsIn(directory)) {
    const path = join(directory, '.automa', 'runs', file);
    const log = readFileSync(path, 'utf8');
    assert.equal(log.includes('"reference"'), false, file);
    writeFileSync(path, log.replace(/("flow":"(intake|inbox|place|change)","version":)"[^"]*"/, (_, start: string, flow: string) => `${start}"${before[flow]}"`));
  }

  const inList = () => {
    const { context, text } = commandsIn(directory);
    assert.equal(inbox(context), 0);
    assert.equal(inbox(context, { decided: '' }), 0);
    return text();
  };
  const printed = inList();
  assert.match(printed, /  > Still open\.\n  Put in by Ada, /);
  assert.match(printed, new RegExp(`Waits for a judge in the run ${deciding.run}\\.`));
  assert.match(printed, new RegExp(`In the run ${run}: has not ended\\.`));
  assert.doesNotMatch(printed, /reference/i);
  assert.deepEqual(orderIn(directory), { first: [item], second: [] });
  assert.match(listed(directory).printed, /Integrated: 0, under way: 1, without a change: 0\./);

  assert.match((await reply(directory, deciding.run, 'drop')).printed, /The run ended as dropped\./);
  assert.match((await reply(directory, placing.run, 'place')).printed, /The run ended as placed\./);
  scene.restart();
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(orderIn(directory), { first: [item, other], second: [] });
});
