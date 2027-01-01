// A change that is started for an item of the inbox that was taken up, the runs
// the list shows for it, and what a judge is shown of what a finding repeats.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
// Items, answers and changes of these tests have a real order in time.
import './helpers/clock.ts';
import { answer, inbox, start } from '../src/commands.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import { inboxIn } from '../src/runtime/inbox.ts';
import { ada, changeScene, fine, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn, typesIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;

function commandsIn(directory: string) {
  const lines: string[] = [];
  const context = { repository: directory, print: (line: string) => lines.push(line) };
  return { context, text: () => lines.splice(0).join('\n') };
}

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

/** Commits the policy of the inbox on a branch of its own. */
function allowDeciding({ repository }: Scene) {
  repository.git('switch', '--quiet', '--create', 'deciding');
  repository.write('.automa/policies/inbox.json', JSON.stringify({ format: 1, judges: ['person'] }));
  repository.git('add', '.automa/policies/inbox.json');
  repository.git('commit', '--quiet', '--message', 'The policy of the inbox');
  repository.git('switch', '--quiet', 'main');
}

/** Starts a decision about an item and leaves it waiting. Returns the run. */
async function ask(directory: string, item: string): Promise<string> {
  const { context, text } = commandsIn(directory);
  await start(context, 'inbox', { item, base: 'deciding' });
  return /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '';
}

async function decide(directory: string, item: string, option: string, reason = 'Because.'): Promise<string> {
  const run = await ask(directory, item);
  await answer(commandsIn(directory).context, run, { option, reason, by: 'Ada' });
  return run;
}

/** Carries a run for an item through its plan, its work and a clean review. */
async function carriedOut(scene: Scene) {
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
}

/** An inbox with a group of two items that was taken up. `reference` is where the second came from. */
async function takenUp(reference?: string) {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  const directory = scene.repository.directory;
  allowDeciding(scene);
  const one = await put(directory, { kind: 'idea', text: 'Export an empty month.' });
  const two = await put(directory, { kind: 'task', text: 'An empty month needs a file.\nWith a second line.', repeats: one, ...(reference === undefined ? {} : { reference }) });
  await decide(directory, one, 'take-up', 'Only the empty file, nothing more.');
  return { scene, directory, one, two };
}

test('CHANGE-079: a change is started for any item of a group that was taken up, with its text or a request as the request', async () => {
  const { scene, two } = await takenUp();

  scene.startFor({ item: two });
  assert.equal(await scene.steps({ planner: [plan()] }), 'waiting');
  assert.equal(scene.run.snapshot().value, 'approving');
  assert.equal(scene.tasks[0]?.inputs.request, 'An empty month needs a file.\nWith a second line.');
  assert.equal(pendingDecision(scene.run)?.evidence.request, 'An empty month needs a file.\nWith a second line.');

  scene.startFor({ item: two, request: 'Just the file.' });
  await scene.steps({ planner: [plan()] });
  assert.equal(scene.run.snapshot().value, 'approving');
  assert.equal(scene.tasks[0]?.inputs.request, 'Just the file.');
});

test('CHANGE-079: a start with neither a request nor an item is refused before a log is written', async () => {
  const scene = changeScene();
  const runs = join(scene.repository.directory, '.automa', 'runs');
  const logs = () => readdirSync(runs).filter((file) => readFileSync(join(runs, file), 'utf8') !== '');
  const before = logs();

  await assert.rejects(start(commandsIn(scene.repository.directory).context, 'change', { base: 'main' }), /The input is not valid: request: expected a request, or the name of an item/);

  assert.deepEqual(logs(), before);
});

test('CHANGE-080: every item of the group and why it was taken up are recorded before any task, and later tasks come from that record', async () => {
  const { scene, directory, one, two } = await takenUp();
  scene.startFor({ item: two });
  await scene.steps({ planner: [plan()] });

  const types = typesIn(scene.file);
  assert.deepEqual(types.slice(0, 4), ['run.started', 'base.recorded', 'items.read', 'workers.found']);
  const read = eventsIn(scene.file)[2]!;
  assert.equal(read.reason, 'Only the empty file, nothing more.');
  assert.equal(read.item, one);
  const members = read.members as Record<string, unknown>[];
  assert.deepEqual(
    members.map(({ item, kind, text, by }) => [item, kind, text, by]),
    [[one, 'idea', 'Export an empty month.', 'Ada'], [two, 'task', 'An empty month needs a file.\nWith a second line.', 'Ada']],
  );
  assert.equal(members.every(({ run, at }) => typeof run === 'string' && typeof at === 'string'), true);
  assert.equal(members.some((member) => 'worker' in member), false);

  // An item joins the group and a log is removed, and the planner that is asked again is given what was recorded.
  await put(directory, { kind: 'issue', text: 'Joined later.', repeats: one });
  rmSync(join(directory, '.automa', 'runs', `${String(members[0]?.run)}.jsonl`));
  answerDecision(scene.run, ada('revise', 'Shorter.'));
  scene.restart();
  await scene.steps({ planner: [plan()] });

  assert.deepEqual(scene.tasks[1]?.inputs.items, { reason: read.reason, members: read.members });
});

test('CHANGE-080: a suggestion is recorded with its title and without the worker that made it', async () => {
  const scene = changeScene();
  const directory = scene.repository.directory;
  allowDeciding(scene);
  mkdirSync(join(directory, '.automa', 'runs'), { recursive: true });
  const events = [
    { type: 'run.started', format: 2, run: 'aaaaaaaa-0000-4000-8000-000000000000', flow: 'pr-review', version: '1', input: {} },
    { type: 'review.returned', worker: { name: 'secret-name', harness: 'secret', model: null }, suggestions: [{ title: 'Cache it', text: 'It is slow.', repeats: [] }] },
  ];
  writeFileSync(join(directory, '.automa', 'runs', `${events[0]!.run}.jsonl`), events.map((event, seq) => `${JSON.stringify({ seq, at: `2020-01-01T00:00:0${seq}.000Z`, event })}\n`).join(''));
  await decide(directory, 'aaaaaaaa:1.1', 'take-up');

  scene.startFor({ item: 'aaaaaaaa:1.1' });
  await scene.steps({ planner: [plan()] });

  const read = eventsIn(scene.file).find((event) => event.type === 'items.read');
  assert.deepEqual((read?.members as { title?: string }[]).map(({ title }) => title), ['Cache it']);
  assert.doesNotMatch(JSON.stringify(read), /secret/);
});

test('CHANGE-081: the planner, also when asked again, and both judges are given the items with their references and the reason, no objective or request holds a reference, and a change without an item gives no list', async () => {
  const { scene, directory, one, two } = await takenUp('https://example.org/issues/12');
  // A log written by hand can hold a reference of several lines, which is given on one.
  const log = join(directory, '.automa', 'runs', readdirSync(join(directory, '.automa', 'runs')).find((file) => file.startsWith(two.slice(0, 8)))!);
  // The log holds the reference twice, in what the run was started with and in the recorded item.
  writeFileSync(log, readFileSync(log, 'utf8').replaceAll('/issues/12"', '/issues/12\\nand 13"'));
  const reference = 'https://example.org/issues/12 and 13';
  // A change without an item gives no list.
  await scene.steps({ planner: [plan()] });
  assert.equal('items' in (scene.tasks[0]?.inputs ?? {}), false);
  assert.equal('items' in (pendingDecision(scene.run)?.evidence ?? {}), false);

  // Started with the item that has the reference, whose text is then the request.
  scene.startFor({ item: two });
  await scene.steps({ planner: [plan()] });
  const given = scene.tasks[0]?.inputs.items as { reason: string; members: { item: string; kind: string; text: string; reference?: string }[] };
  assert.equal(given.reason, 'Only the empty file, nothing more.');
  assert.deepEqual(given.members.map(({ item, kind, reference }) => [item, kind, reference]), [[one, 'idea', undefined], [two, 'task', reference]]);
  assert.equal('reference' in given.members[0]!, false);
  assert.deepEqual(pendingDecision(scene.run)?.evidence.items, given);
  assert.equal(pendingDecision(scene.run)?.evidence.request, 'An empty month needs a file.\nWith a second line.');

  answerDecision(scene.run, ada('revise', 'Shorter.'));
  await scene.steps({ planner: [plan()] });
  assert.deepEqual(scene.tasks[1]?.inputs.items, given);
  for (const task of scene.tasks) {
    assert.equal(task.objective.includes('example.org'), false);
    assert.equal(String(task.inputs.request).includes('example.org'), false);
  }

  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(pendingDecision(scene.run)?.evidence.items, given);
  // The implementer and the reviewer work from the approved plan.
  assert.deepEqual(scene.tasks.map((task) => [task.role, 'items' in task.inputs]), [['planner', true], ['planner', true], ['implementer', false], ['reviewer', false]]);
  for (const task of scene.tasks.slice(2)) assert.equal(JSON.stringify(task).includes('example.org'), false);
});

test('CHANGE-082: a change for an item that is not taken up ends as stopped, says why, and hands out no task and makes no branch', async () => {
  const scene = changeScene();
  const directory = scene.repository.directory;
  allowDeciding(scene);
  const dropped = await put(directory, { kind: 'idea', text: 'Dropped.' });
  await decide(directory, dropped, 'drop');
  const putOff = await put(directory, { kind: 'idea', text: 'Later.' });
  await decide(directory, putOff, 'put-off');
  const never = await put(directory, { kind: 'idea', text: 'Never decided.' });
  const waiting = await put(directory, { kind: 'idea', text: 'Waiting.' });
  const waitingRun = await ask(directory, waiting);
  const reopened = await put(directory, { kind: 'idea', text: 'Taken.' });
  await decide(directory, reopened, 'take-up');
  const unseen = await put(directory, { kind: 'idea', text: 'Unseen.' });
  await put(directory, { kind: 'idea', text: 'They are one.', repeats: `${reopened} ${unseen}` });

  const cases: [string, RegExp][] = [
    ['abcdef12:1.1', /No log in \.automa\/runs\/ holds an item with this name\./],
    [dropped, /It was dropped in the run /],
    [putOff, /It is open: it was put off in the run /],
    [never, /It is open: no judge has decided it\./],
    [waiting, new RegExp(`It is open: the run ${waitingRun} waits for a judge`)],
    [reopened, /It is open again: an item that no judge was given has joined it/],
  ];
  for (const [item, says] of cases) {
    for (const request of [{}, { request: 'Do it anyway.' }]) {
      scene.startFor({ item, ...request });
      assert.equal(await scene.steps(), 'done');
      assert.equal(scene.run.snapshot().value, 'stopped');
      assert.match(String(eventsIn(scene.file).at(-1)?.reason), says);
      assert.deepEqual(typesIn(scene.file), ['run.started', 'base.recorded', 'items.unavailable']);
      assert.deepEqual(scene.tasks, []);
    }
  }
  assert.equal(scene.repository.git('branch', '--list', 'automa/*'), '');

  const { context, text } = commandsIn(directory);
  assert.equal(await start(context, 'change', { item: dropped, base: 'main' }), 1);
  assert.match(text(), /The run ended as stopped\.\nNo change is started for "\S+"\. It was dropped in the run /);
});

/** A change whose reviews are made through a harness, so they are given the items of the inbox. */
function reviewedThrough(answers: ((turn: number) => Record<string, unknown>)[], options: { rounds?: number } = {}) {
  const prompts: string[] = [];
  const scene = changeScene({
    policy: { reviewRounds: options.rounds ?? 1, acceptance: { mode: 'ask', judges: ['person'] } },
    reviewing: {
      identity: { name: 'stand-in', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        const verdict = { id: 'EXPORT-002', verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] };
        return { summary: 'Reviewed.', findings: [], suggestions: [], verdicts: [verdict], ...answers[prompts.length - 1]?.(prompts.length) };
      },
    },
  });
  return { scene, directory: scene.repository.directory, prompts };
}

const found = (severity: string, text: string, repeats: string[], file = 'export.mjs') => ({ severity, file, line: 1, text, repeats });
const second: Edit = (write) => write('notes.txt', 'second round\n');

async function toTheJudge(scene: Scene, work: Edit[] = [goodWork]) {
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: work });
  assert.equal(scene.run.snapshot().value, 'accepting');
  return pendingDecision(scene.run)?.evidence as { repeatedItems?: unknown };
}

test('CHANGE-083: the judge of a result is given the name, kind and text of what a finding repeats, as the reviewer was given them', async () => {
  let name = '';
  const { scene, directory } = reviewedThrough([() => ({ findings: [found('fault', 'A header line.', [name])] })]);
  name = await put(directory, { kind: 'issue', text: 'Headers are wrong.' });

  const evidence = await toTheJudge(scene);

  const expected = [{ name, kind: 'issue', text: 'Headers are wrong.' }];
  assert.deepEqual(evidence.repeatedItems, expected);
  assert.deepEqual(eventsIn(scene.file).find((event) => event.type === 'plan-review.returned')?.repeated, expected);
  // The inbox changed since: the request comes from the log.
  rmSync(join(directory, '.automa', 'runs', readdirSync(join(directory, '.automa', 'runs')).find((file) => file.startsWith(name.slice(0, 8)))!));
  scene.restart();
  assert.deepEqual(pendingDecision(scene.run)?.evidence.repeatedItems, expected);
});

test('CHANGE-083: a kept remark and an earlier fault that is not corrected keep what they repeat', async () => {
  let remarked = '';
  let faulted = '';
  const { scene, directory } = reviewedThrough(
    [
      () => ({ findings: [found('remark', 'Vague.', [remarked]), found('fault', 'A header line.', [faulted], 'export.mjs')] }),
      // The verdict is kept, so the review of the correction is asked for none.
      () => ({ verdicts: [], earlier: [{ fault: 'F1', answer: 'not corrected', reason: 'Still there.' }] }),
    ],
    { rounds: 2 },
  );
  remarked = await put(directory, { kind: 'idea', text: 'Clearer names.' });
  faulted = await put(directory, { kind: 'issue', text: 'Headers are wrong.' });

  const evidence = await toTheJudge(scene, [goodWork, second]);

  const sorted = [...(evidence.repeatedItems as { name: string }[])].sort((one, other) => one.name.localeCompare(other.name));
  const expected = [{ name: remarked, kind: 'idea', text: 'Clearer names.' }, { name: faulted, kind: 'issue', text: 'Headers are wrong.' }];
  assert.deepEqual(sorted, expected.sort((one, other) => one.name.localeCompare(other.name)));
});

test('CHANGE-083: an answer cannot state what its findings repeat', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));

  await scene.steps({
    implementer: [goodWork],
    reviewer: [
      (task) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], ...verdicts(task), suggestions: [], repeated: [{ name: 'x', kind: 'idea', text: 'Made up.' }] }),
      (task) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], ...verdicts(task), suggestions: [] }),
    ],
  });

  assert.deepEqual(eventsIn(scene.file).find((event) => event.type === 'task.failed')?.issues, ['repeated: a worker cannot state this field']);
});

test('CHANGE-012: a reviewer of the whole change whose answer names an item the task did not list is told which name, and is not recorded as failed', async () => {
  for (const [wrong, says] of [
    [{ findings: [found('remark', 'Vague.', ['abcdef12:3.1'])] }, /a finding repeats "abcdef12:3\.1", which the task did not list as an item/],
    [{ suggestions: [{ title: 'T', text: 'x', repeats: ['abcdef12:3.2'] }] }, /a suggestion repeats "abcdef12:3\.2"/],
  ] as const) {
    for (const kind of ['plan', 'code']) {
      const prompts: string[] = [];
      const scene = changeScene({
        policy: { reviews: [{ kind, role: 'reviewer' }], acceptance: { mode: 'ask', judges: ['person'] } },
        reviewing: {
          identity: { name: 'stand-in', harness: 'simulated', model: null },
          run: async ({ prompt }) => {
            prompts.push(prompt);
            const verdicts = kind === 'plan' ? { verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] }] } : {};
            return { summary: 'Reviewed.', findings: [], suggestions: [], ...verdicts, ...(prompts.length === 1 ? wrong : {}) };
          },
        },
      });
      await scene.steps({ planner: [plan()] });
      answerDecision(scene.run, ada('approve'));
      await scene.steps({ implementer: [goodWork] });

      const failed = eventsIn(scene.file).find((event) => event.type === 'task.failed');
      assert.equal(failed?.reason, 'invalid-result', kind);
      assert.match(String((failed?.issues as string[])[0]), says);
      assert.equal(prompts.length, 2);
      assert.match(prompts[1] ?? '', /"correct": \[\n\s+"The answer says that a /);
    }
  }
});

test('INBOX-023: the list of what was decided shows each change started for an item of a group, oldest first, with how it stands', async () => {
  const { scene, directory, one, two } = await takenUp();
  // The first run of the scene was started for a request and no item, so it is not shown.
  scene.startFor({ item: one });
  const rejected = scene.id;
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('reject'));
  await scene.steps();
  scene.startFor({ item: two });
  await scene.steps({ planner: [plan()] });

  const shown = decidedIn(directory).split('\n').filter((line) => /^    In the run |Changes started/.test(line));
  assert.deepEqual(shown, ['  Changes started for it:', `    In the run ${rejected}: ended without being integrated.`, `    In the run ${scene.id}: has not ended.`]);
});

test('INBOX-023: an integrated change is shown as integrated, and a run that was refused at its start is not shown', async () => {
  const scene = changeScene();
  const directory = scene.repository.directory;
  allowDeciding(scene);
  const item = await put(directory, { kind: 'idea', text: 'Export an empty month.' });
  scene.startFor({ item });
  const refused = scene.id;
  await scene.steps();
  await decide(directory, item, 'take-up');
  assert.match(decidedIn(directory), /No change was started for it\./);

  scene.startFor({ item });
  await carriedOut(scene);
  assert.equal(scene.run.snapshot().value, 'integrated');

  const decided = decidedIn(directory);
  assert.match(decided, new RegExp(`Changes started for it:\\n    In the run ${scene.id}: integrated\\.`));
  assert.equal(decided.includes(refused), false);
});

test('INBOX-024: a group that was taken up without a change is shown with the command that starts one, and a dropped one with neither', async () => {
  const { directory, one } = await takenUp();
  const dropped = await put(directory, { kind: 'idea', text: 'Not this.' });
  await decide(directory, dropped, 'drop');

  const [taken = '', other = ''] = decidedIn(directory).split('\n\n');

  assert.match(taken, new RegExp(`  No change was started for it\\. Start one with: automa start change --item ${one} --base <branch>`));
  assert.doesNotMatch(other, /change/i);
  assert.deepEqual(inboxIn(directory).decided.map(({ changes }) => changes), [[], []]);
});
