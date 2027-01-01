// Publishing to a host: the question a run asks a judge and the answer to a
// proposal, beside the approval of a review.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// The items of a group have a real order in time.
import './helpers/clock.ts';
import { gitHub } from '../src/adapters/github.ts';
import { answer, resume, show, start } from '../src/commands.ts';
import { change as changeFlow } from '../src/flows/change.ts';
import { inbox as inboxFlow } from '../src/flows/inbox.ts';
import { place as placeFlow } from '../src/flows/place.ts';
import { prReview } from '../src/flows/pr-review.ts';
import type { DecisionRequest } from '../src/kernel/decision.ts';
import { checkRun } from '../src/kernel/integration.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import { answerDecision, pendingDecision, resumeRun, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import type { Host, Publication } from '../src/runtime/host.ts';
import { inboxIn } from '../src/runtime/inbox.ts';
import { localHost } from '../src/runtime/local-host.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import type { SimulatedHost } from '../src/runtime/simulated-host.ts';
import { ada, changeScene, faulty, fine, goodWork, plan } from './helpers/change-scene.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { broken, eventsIn, feature, honest, person, scene, typesIn } from './helpers/scene.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';

const WITH_HOST = { format: 1, judges: ['person'], host: 'local' };
const WITHOUT_HOST = { format: 1, judges: ['person'] };

/** A repository with a policy of the inbox on the branch `deciding`. */
function deciding(policy: Record<string, unknown> = WITH_HOST): Repository {
  const repository = newRepository(null);
  repository.git('switch', '--quiet', '--create', 'deciding');
  repository.write('.automa/policies/inbox.json', JSON.stringify(policy));
  repository.git('add', '.automa/policies/inbox.json');
  repository.git('commit', '--quiet', '--message', 'The policy of the inbox');
  repository.git('switch', '--quiet', 'main');
  return repository;
}

function commandsIn(directory: string) {
  const lines: string[] = [];
  const context = { repository: directory, print: (line: string) => lines.push(line) };
  const text = () => lines.splice(0).join('\n');
  return { context, text };
}

/** Puts an item in through the command, and returns its name. */
async function put(directory: string, input: Record<string, string>): Promise<string> {
  const { context, text } = commandsIn(directory);
  assert.equal(await start(context, 'intake', { kind: 'idea', by: 'Ada', ...input }), 0);
  return /It is in the inbox as (\S+)\.\n/.exec(text())?.[1] ?? '';
}

const logOf = (directory: string, run: string) => join(directory, '.automa', 'runs', `${run}.jsonl`);

/** Starts a decision through the command. */
async function ask(directory: string, item: string) {
  const { context, text } = commandsIn(directory);
  const code = await start(context, 'inbox', { item, base: 'deciding' });
  const printed = text();
  const run = /Started run ([0-9a-f-]{36})/.exec(printed)?.[1] ?? '';
  return { code, printed, run, file: logOf(directory, run) };
}

async function reply(directory: string, run: string, option: string, reason = 'Because.') {
  const { context, text } = commandsIn(directory);
  const code = await answer(context, run, { option, reason, by: 'Ada' });
  return { code, printed: text() };
}

const publicationsIn = (directory: string) => join(directory, '.git', 'automa', 'publications');

type Kept = { key: string; reference: string; publication: Publication };

/** What the local host keeps, by key. */
function kept(directory: string): Kept[] {
  const publications = publicationsIn(directory);
  if (!existsSync(publications)) return [];
  return readdirSync(publications)
    .sort()
    .map((file) => JSON.parse(readFileSync(join(publications, file), 'utf8')) as Kept);
}

/** Puts a file where the local host keeps its publications, so it fails until the returned function is called. */
function unreachable(directory: string): () => void {
  const publications = publicationsIn(directory);
  const aside = `${publications}.aside`;
  mkdirSync(publications, { recursive: true });
  renameSync(publications, aside);
  writeFileSync(publications, '');
  return () => {
    rmSync(publications);
    renameSync(aside, publications);
  };
}

/** A run of the inbox flow that publishes to a host of the test. */
function running(directory: string, host: Host, item: string) {
  const { id, file } = newRunLog(directory);
  startRun(inboxFlow, openLog(file), { item, base: 'deciding' }, id);
  /** Takes the run up from its log, as a new process would. */
  const taken = () => resumeRun(inboxFlow, openLog(file));
  const steps = () => runSteps(taken(), { workers: {}, performers: performers(directory, { local: host }) });
  return { id, file, taken, steps };
}

/** The host, made to fail at one publication of a kind, before or after it stored it. */
function failingAt(host: SimulatedHost, kind: Publication['kind'], nth: number, when: 'before' | 'after'): Host {
  let calls = 0;
  return {
    find: host.find,
    publish(key, publication) {
      if (publication.kind === kind && (calls += 1) === nth) {
        if (when === 'before') host.failBeforePublishing();
        else host.failAfterPublishing();
      }
      return host.publish(key, publication);
    },
  };
}

const judgement = (option: string) => ({ option, by: { kind: 'person' as const, name: 'Ada' }, through: 'test', reason: 'Because.' });

/** A group of four items from two places and from none. */
async function fromPlaces(directory: string) {
  const first = await put(directory, { text: 'Export a year.', reference: '  TICKET-1  ' });
  const second = await put(directory, { text: 'A year at once.', reference: 'https://example.invalid/issues/2', repeats: first });
  const third = await put(directory, { text: 'Still no year.', reference: '  TICKET-1  ', repeats: first });
  const fourth = await put(directory, { text: 'Only said.', repeats: first });
  return { first, second, third, fourth };
}

test('PUBLISH-001: the host holds the question, the whole request with the name of the run, before a judge is asked', async () => {
  const { directory } = deciding();
  const item = await put(directory, { text: 'Export a year.' });

  const asked = await ask(directory, item);

  assert.match(asked.printed, /Decision needed/);
  const [held, ...others] = kept(directory);
  assert.deepEqual(others, []);
  const waits = pendingDecision(resumeRun(inboxFlow, openLog(asked.file)));
  assert.deepEqual(held?.publication, { kind: 'question', run: asked.run, request: JSON.parse(JSON.stringify(waits)) as DecisionRequest });
  assert.deepEqual(typesIn(asked.file), ['run.started', 'policy.recorded', 'item.read', 'question.published']);
  assert.deepEqual(eventsIn(asked.file).at(-1), { type: 'question.published', host: 'local', key: `${asked.run}:2`, reference: held?.reference, found: false });

  await reply(directory, asked.run, 'take-up');

  const answered = eventsIn(asked.file).find((event) => event.type === 'decision.answered');
  assert.deepEqual(held?.publication.kind === 'question' ? held.publication.request : null, answered?.request);
});

test('PUBLISH-002: one answer is published for each place the items came from, with those items only, and none for an item without a reference', async () => {
  for (const option of ['take-up', 'drop', 'put-off']) {
    const { directory } = deciding();
    const { first, second, third } = await fromPlaces(directory);
    const asked = await ask(directory, first);

    await reply(directory, asked.run, option, 'Said once.');

    const answers = kept(directory).filter(({ publication }) => publication.kind === 'answer');
    const by = (eventsIn(asked.file).find((event) => event.type === 'decision.answered') as { by?: unknown }).by;
    const answered = { kind: 'answer', choice: option, reason: 'Said once.', by };
    assert.deepEqual(
      answers.map(({ publication }) => publication),
      [
        { ...answered, reference: '  TICKET-1  ', items: [first, third] },
        { ...answered, reference: 'https://example.invalid/issues/2', items: [second] },
      ],
      option,
    );
    const published = eventsIn(asked.file).at(-1);
    assert.equal(published?.type, 'answers.published');
    assert.deepEqual(
      published?.answers,
      answers.map(({ key, reference }, index) => ({ to: ['  TICKET-1  ', 'https://example.invalid/issues/2'][index], key, reference, found: false })),
    );
    const run = resumeRun(inboxFlow, openLog(asked.file));
    assert.equal(run.snapshot().status, 'done');
  }

  const { directory } = deciding();
  const item = await put(directory, { text: 'Export a year.' });
  const asked = await ask(directory, item);
  await reply(directory, asked.run, 'take-up');

  assert.deepEqual(kept(directory).map(({ publication }) => publication.kind), ['question']);
  assert.equal(typesIn(asked.file).at(-1), 'decision.answered');
});

test('PUBLISH-003: an interrupted approval or question is published once for its key, whether or not the host had stored it', async () => {
  for (const when of ['before', 'after'] as const) {
    const fail = (host: SimulatedHost) => (when === 'before' ? host.failBeforePublishing() : host.failAfterPublishing());

    const approval = scene(feature);
    await approval.steps();
    answerDecision(approval.run, person);
    fail(approval.host);
    await assert.rejects(approval.steps());
    await approval.restarted().steps();
    assert.equal(approval.host.publications.length, 1, when);
    assert.equal(eventsIn(approval.file).at(-1)?.found, when === 'after', when);

    const { directory } = deciding();
    const item = await put(directory, { text: 'Export a year.' });
    const host = simulatedHost();
    const made = running(directory, host, item);
    fail(host);
    await assert.rejects(made.steps());
    assert.equal(await made.steps(), 'waiting');
    assert.equal(host.publications.length, 1, when);
    assert.equal(eventsIn(made.file).at(-1)?.found, when === 'after', when);
  }
});

test('PUBLISH-003: each of several answers has a key of its own, and is published once however the run was interrupted', async () => {
  for (const nth of [1, 2]) {
    for (const when of ['before', 'after'] as const) {
      const { directory } = deciding();
      const { first } = await fromPlaces(directory);
      const host = simulatedHost();
      const made = running(directory, failingAt(host, 'answer', nth, when), first);
      await made.steps();
      answerDecision(made.taken(), judgement('drop'));

      await assert.rejects(made.steps());
      assert.equal(await made.steps(), 'done');

      const answers = host.publications.filter(({ publication }) => publication.kind === 'answer');
      assert.deepEqual(answers.map(({ key }) => key), [`${made.id}:4:1`, `${made.id}:4:2`], `${nth} ${when}`);
      // What the host held before the interruption is found: every answer before the failed one, and that one too
      // when it had been stored.
      const held = when === 'after' ? nth : nth - 1;
      assert.deepEqual(
        (eventsIn(made.file).at(-1)?.answers as { found: boolean }[]).map(({ found }) => found),
        [held >= 1, held >= 2],
        `${nth} ${when}`,
      );
    }
  }
});

test('PUBLISH-004: the local host keeps an approval, a question and an answer each in a file of its own in the Git directory', async () => {
  const made = scene(feature);
  const { directory } = made.repository;
  const approve = () => runSteps(made.run, { workers: { reviewer: honest }, performers: performers(directory, { local: localHost(directory) }) });
  await approve();
  answerDecision(made.run, person);
  await approve();

  made.repository.git('switch', '--quiet', '--create', 'deciding');
  made.repository.write('.automa/policies/inbox.json', JSON.stringify(WITH_HOST));
  made.repository.git('add', '.automa/policies/inbox.json');
  made.repository.git('commit', '--quiet', '--message', 'The policy of the inbox');
  made.repository.git('switch', '--quiet', 'change');
  // A reference that is a file: nothing reads it or writes to it.
  const ticket = join(directory, '.git', 'ticket.txt');
  writeFileSync(ticket, 'As it was.\n');
  const reference = ` ${ticket} `;
  const item = await put(directory, { text: 'Export a year.', reference });
  const asked = await ask(directory, item);
  await reply(directory, asked.run, 'take-up');

  const held = kept(directory);
  assert.deepEqual(held.map(({ publication }) => publication.kind).sort(), ['answer', 'approval', 'question']);
  assert.equal(new Set(held.map(({ key }) => key)).size, 3);
  const recorded = [
    eventsIn(made.file).find((event) => event.type === 'decision.published'),
    eventsIn(asked.file).find((event) => event.type === 'question.published'),
    ...(eventsIn(asked.file).find((event) => event.type === 'answers.published')?.answers as { key: string; reference: string }[]),
  ];
  for (const each of recorded) {
    const file = String(each?.reference).replace(/^local:/, '');
    assert.equal(file.startsWith(publicationsIn(directory)), true, file);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).key, each?.key);
  }
  const answered = held.find(({ publication }) => publication.kind === 'answer')?.publication;
  assert.equal(answered?.kind === 'answer' ? answered.reference : '', reference);
  assert.equal(readFileSync(ticket, 'utf8'), 'As it was.\n');
  // Beside the logs of the runs, the working tree holds nothing new.
  const untracked = made.repository.git('status', '--porcelain', '--untracked-files=all').split('\n').filter(Boolean);
  assert.deepEqual(untracked.filter((line) => !line.includes('.automa/runs/')), []);
});

test('PUBLISH-005: while the question cannot be published the run stops and takes no answer, and it asks the judge once it is taken up', async () => {
  const { directory } = deciding();
  const item = await put(directory, { text: 'Export a year.' });
  const restore = unreachable(directory);

  const asked = await ask(directory, item);

  assert.equal(asked.code, 1);
  assert.match(asked.printed, /The run stopped with a fault in state "publishing": .*publications/);
  assert.match(asked.printed, new RegExp(`When the fault is gone, take the run up with: automa resume ${asked.run}`));
  assert.doesNotMatch(asked.printed, /Decision needed/);
  await assert.rejects(reply(directory, asked.run, 'take-up'), /waits on no decision/);

  restore();
  const { context, text } = commandsIn(directory);
  assert.equal(await resume(context, asked.run), 0);

  assert.match(text(), /Decision needed/);
  assert.deepEqual(kept(directory).map(({ publication }) => publication.kind), ['question']);
});

test('PUBLISH-006: a decision counts when its answer cannot be published, and the answer is published when the run is taken up', async () => {
  const { directory } = deciding();
  const item = await put(directory, { text: 'Export a year.', reference: 'TICKET-1' });
  const asked = await ask(directory, item);
  const restore = unreachable(directory);

  const answered = await reply(directory, asked.run, 'take-up', 'Needed.');

  assert.equal(answered.code, 1);
  assert.match(answered.printed, /The run stopped with a fault in state "answering": /);
  assert.deepEqual(inboxIn(directory).decided.map(({ id, decided }) => [id, decided?.choice]), [[item, 'take-up']]);

  restore();
  const { context, text } = commandsIn(directory);
  assert.equal(await resume(context, asked.run), 0);

  const printed = text();
  assert.match(printed, /The run ended as taken-up\.\nCommit .*\nGive it a place in the order of the work with: /);
  assert.doesNotMatch(printed, /Decision needed/);
  assert.deepEqual(kept(directory).map(({ publication }) => publication.kind).sort(), ['answer', 'question']);
  assert.equal(typesIn(asked.file).filter((type) => type === 'decision.answered').length, 1);
});

test('PUBLISH-007: without a host nothing is published, and a log of that form replays, counts and can still be answered', async () => {
  const { directory } = deciding(WITHOUT_HOST);
  const item = await put(directory, { text: 'Export a year.', reference: 'TICKET-1' });
  const asked = await ask(directory, item);

  // The flow has the version it had, and the log holds the events an earlier one held, with its policy as it was.
  const [started, recorded, ...rest] = eventsIn(asked.file);
  assert.equal(started?.version, '1');
  assert.deepEqual(recorded?.policy, WITHOUT_HOST);
  assert.deepEqual(rest.map((event) => event.type), ['item.read']);
  assert.equal(resumeRun(inboxFlow, openLog(asked.file)).snapshot().value, 'deciding');

  assert.equal((await reply(directory, asked.run, 'take-up')).code, 0);

  assert.deepEqual(typesIn(asked.file), ['run.started', 'policy.recorded', 'item.read', 'decision.answered']);
  assert.equal(resumeRun(inboxFlow, openLog(asked.file)).snapshot().value, 'taken-up');
  assert.deepEqual(inboxIn(directory).decided.map(({ id }) => id), [item]);
  assert.equal(existsSync(publicationsIn(directory)), false);
});

test('PUBLISH-008: the GitHub host refuses every kind but an approval, and asks nothing of GitHub', async () => {
  const state = join(mkdtempSync(join(tmpdir(), 'automa-gh-')), 'state.json');
  const untouched = JSON.stringify({ pulls: {}, comments: {}, calls: [] });
  writeFileSync(state, untouched);
  process.env.FAKE_GH_STATE = state;
  const command = [process.execPath, fileURLToPath(new URL('./helpers/fake-gh.mjs', import.meta.url))];
  const host = gitHub(newRepository(null).directory, { command });
  const request: DecisionRequest = { point: 'item', title: 'T', question: 'Q', options: [], evidence: {}, risks: [], recommendation: null, binding: {}, mode: 'ask', judges: ['person'] };
  const publications: Publication[] = [
    { kind: 'question', run: 'a-run', request },
    { kind: 'answer', reference: 'TICKET-1', items: ['abcdef12:1.1'], choice: 'drop', reason: 'No.', by: { kind: 'person', name: 'Ada' } },
    { kind: 'candidate', run: 'a-run', flow: 'change', title: 'T', summary: 'S', candidate: { name: 'work', commit: 'a' }, base: { name: 'main', commit: 'b' }, commits: [], files: [], removed: [] },
    { kind: 'outcome', run: 'a-run', flow: 'pr-review', outcome: 'stopped', base: 'main', reason: 'No.', candidate: null, published: null },
  ];

  try {
    for (const publication of publications) {
      const refused = new RegExp(`publishes only approvals, not a publication of the kind "${publication.kind}"`);
      await assert.rejects(host.find('a-run:2', publication), refused);
      await assert.rejects(host.publish('a-run:2', publication), refused);
    }
    assert.equal(readFileSync(state, 'utf8'), untouched);
  } finally {
    delete process.env.FAKE_GH_STATE;
  }
});

test('PUBLISH-009: the commands print the same and end the same whether or not something is published', async () => {
  /** What is printed and returned for one item, without the names and times of runs. */
  const decided = async (policy: Record<string, unknown>, option: string) => {
    const { directory } = deciding(policy);
    const item = await put(directory, { text: 'Export a year.', reference: 'TICKET-1' });
    const asked = await ask(directory, item);
    const answered = await reply(directory, asked.run, option);
    const plain = (text: string) =>
      text
        .replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<run>')
        .replaceAll(/\b[0-9a-f]{8}\b/g, '<short>')
        .replaceAll(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?/g, '<time>');
    return { codes: [asked.code, answered.code], asked: plain(asked.printed), answered: plain(answered.printed), published: kept(directory).length };
  };

  for (const option of ['take-up', 'drop', 'put-off']) {
    const { published, ...withHost } = await decided(WITH_HOST, option);
    const { published: none, ...withoutHost } = await decided(WITHOUT_HOST, option);

    assert.deepEqual([published, none], [2, 0]);
    assert.deepEqual(withHost, withoutHost, option);
    assert.match(withHost.asked, /Answer with: automa answer <run> /);
    assert.match(withHost.answered, /Commit \.automa\/runs\/<run>\.jsonl so the decision is kept with the repository\./);
  }
});

// --- The questions of the change, PR review and place flows ---

const ASK = { mode: 'ask', judges: ['person'] };
const AUTO = { mode: 'auto', judges: ['person'] };

/** As a log or a file holds a value. */
const asRecorded = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

const local = (directory: string) => ({ local: localHost(directory) });

/** A change whose policy names a host for its questions, with both control points asking a judge. */
function changing(policy: Record<string, unknown> = {}, hosts: (directory: string) => Record<string, Host> = local) {
  return changeScene({ policy: { host: 'local', acceptance: ASK, ...policy }, hosts });
}

/** A review whose reviewer is counted, so a test can tell that it was not asked again. */
function reviewingWith(policy: Record<string, unknown>, host?: (directory: string) => Host) {
  const made = scene(feature, policy);
  const { directory } = made.repository;
  const held = simulatedHost();
  const used = host?.(directory) ?? held;
  let reviews = 0;
  const reviewer = (task: WorkerTask) => {
    reviews += 1;
    return honest(task);
  };
  const taken = () => resumeRun(prReview, openLog(made.file));
  const steps = (worker: (task: WorkerTask) => unknown = reviewer) => runSteps(taken(), { workers: { reviewer: worker }, performers: performers(directory, { local: used }) });
  return { ...made, directory, held, taken, steps, reviews: () => reviews };
}

const reportsFault = (task: WorkerTask) => ({
  candidate: task.inputs.candidate,
  summary: 'One fault.',
  findings: [{ severity: 'fault', file: 'src/feature.txt', line: 1, text: 'Says the wrong thing.' }],
  suggestions: [],
});

/** A project with a milestone and an item that was taken up, whose place policy is the given one. */
async function placing(policy: Record<string, unknown>) {
  const repository = newRepository(null);
  repository.write('.automa/policies/inbox.json', JSON.stringify(WITHOUT_HOST));
  repository.write('.automa/policies/place.json', JSON.stringify(policy));
  repository.write('docs/goals/fast-month-end.md', '# The month end takes a day\n\n**Success:** The books close in a day.\n');
  repository.write('docs/milestones.md', '# Milestones\n\n## first: The first\n\nAn outcome.\n\nGoal: [The goal](goals/fast-month-end.md)\n');
  repository.commit('A project');
  const { directory } = repository;
  const item = await put(directory, { text: 'Export a year.' });
  const { context, text } = commandsIn(directory);
  await start(context, 'inbox', { item, base: 'main' });
  await reply(directory, /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '', 'take-up');
  return { directory, item };
}

/** Proposes the place through the command. */
async function propose(directory: string, item: string) {
  const { context, text } = commandsIn(directory);
  const code = await start(context, 'place', { item, milestone: 'first', base: 'main' });
  const printed = text();
  const run = /Started run ([0-9a-f-]{36})/.exec(printed)?.[1] ?? '';
  return { code, printed, run, file: logOf(directory, run) };
}

const PLACE_WITH_HOST = { format: 1, judges: ['person'], host: 'local' };
const PLACE_WITHOUT_HOST = { format: 1, judges: ['person'] };

test('PUBLISH-001: the change flow publishes the question about each plan and each result, each with a key of its own', async () => {
  const host = simulatedHost();
  const made = changing({}, () => ({ local: host }));
  /** The publication that was made last is the request the run now waits on, and was recorded before the wait. */
  const held = (count: number) => {
    assert.equal(host.publications.length, count);
    const last = host.publications.at(-1);
    assert.deepEqual(asRecorded(last?.publication), asRecorded({ kind: 'question', run: made.id, request: pendingDecision(made.run) }));
    assert.deepEqual(eventsIn(made.file).at(-1), { type: 'question.published', host: 'local', key: last?.key, reference: last?.reference, found: false });
  };

  await made.steps({ planner: [plan()] });
  held(1);
  answerDecision(made.run, ada('revise', 'Say it shorter.'));
  await made.steps({ planner: [plan({ summary: 'Shorter.' })] });
  held(2);
  answerDecision(made.run, ada('approve'));
  await made.steps({ implementer: [goodWork], reviewer: [fine] });
  held(3);
  answerDecision(made.run, ada('change', 'Say why.'));
  await made.steps({ implementer: [(write) => write('export.mjs', 'export const lines = [];\n// As the judge asked.\n')], reviewer: [fine] });
  held(4);
  answerDecision(made.run, ada('accept'));
  assert.equal(await made.steps(), 'done');

  assert.equal(new Set(host.publications.map(({ key }) => key)).size, 4);
  assert.deepEqual(
    eventsIn(made.file).filter(({ type }) => type === 'decision.answered').map(({ request }) => asRecorded(request)),
    host.publications.map(({ publication }) => (publication.kind === 'question' ? asRecorded(publication.request) : null)),
  );
});

test('PUBLISH-001: the PR review flow publishes the question about a review, and a new one when the candidate changed', async () => {
  const made = reviewingWith({ questionHost: 'local' });
  const held = (count: number) => {
    assert.equal(made.held.publications.length, count);
    const last = made.held.publications.at(-1);
    assert.deepEqual(asRecorded(last?.publication), asRecorded({ kind: 'question', run: made.run.id, request: pendingDecision(made.taken()) }));
  };

  assert.equal(await made.steps(), 'waiting');
  held(1);
  assert.deepEqual(typesIn(made.file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned', 'question.published']);
  made.repository.write('src/feature.txt', 'newer\n');
  made.repository.commit('Change again');
  answerDecision(made.taken(), person);
  assert.equal(await made.steps(), 'waiting');
  held(2);
  assert.equal(new Set(made.held.publications.map(({ key }) => key)).size, 2);
});

test('PUBLISH-001: the place flow publishes the question about a place before a judge is asked', async () => {
  const { directory, item } = await placing(PLACE_WITH_HOST);

  const asked = await propose(directory, item);

  assert.match(asked.printed, /Decision needed/);
  const [held, ...others] = kept(directory);
  assert.deepEqual(others, []);
  const waits = pendingDecision(resumeRun(placeFlow, openLog(asked.file)));
  assert.deepEqual(held?.publication, asRecorded({ kind: 'question', run: asked.run, request: waits }));
  assert.deepEqual(typesIn(asked.file), ['run.started', 'policy.recorded', 'place.read', 'question.published']);
});

test('PUBLISH-003: an interrupted question about a plan, a result, a review or a place is published once for its key', async () => {
  for (const when of ['before', 'after'] as const) {
    const fail = (host: SimulatedHost) => (when === 'before' ? host.failBeforePublishing() : host.failAfterPublishing());
    const once = (host: SimulatedHost, count: number, file: string) => {
      assert.equal(host.publications.length, count, when);
      assert.equal(eventsIn(file).at(-1)?.type, 'question.published', when);
      assert.equal(eventsIn(file).at(-1)?.found, when === 'after', when);
    };

    const host = simulatedHost();
    const made = changing({}, () => ({ local: host }));
    fail(host);
    await assert.rejects(made.steps({ planner: [plan()] }));
    made.restart();
    assert.equal(await made.steps(), 'waiting');
    once(host, 1, made.file);
    answerDecision(made.run, ada('approve'));
    fail(host);
    await assert.rejects(made.steps({ implementer: [goodWork], reviewer: [fine] }));
    made.restart();
    assert.equal(await made.steps(), 'waiting');
    once(host, 2, made.file);

    const review = reviewingWith({ questionHost: 'local' });
    fail(review.held);
    await assert.rejects(review.steps());
    assert.equal(await review.steps(), 'waiting');
    once(review.held, 1, review.file);

    const { directory, item } = await placing(PLACE_WITH_HOST);
    const held = simulatedHost();
    const { id, file } = newRunLog(directory);
    startRun(placeFlow, openLog(file), { item, milestone: 'first', base: 'main' }, id);
    const steps = () => runSteps(resumeRun(placeFlow, openLog(file)), { workers: {}, performers: performers(directory, { local: held }) });
    fail(held);
    await assert.rejects(steps());
    assert.equal(await steps(), 'waiting');
    once(held, 1, file);
  }
});

/** Takes a run up through the command while its question could not be published, and once the host works again. */
async function takenUp(directory: string, run: string, state: string, restore: () => void) {
  const first = commandsIn(directory);
  assert.equal(await resume(first.context, run), 1);
  const fault = first.text();
  assert.match(fault, new RegExp(`The run stopped with a fault in state "${state}": .*publications`));
  assert.match(fault, new RegExp(`When the fault is gone, take the run up with: automa resume ${run}`));
  assert.doesNotMatch(fault, /Decision needed/);
  await assert.rejects(reply(directory, run, 'accept'), /waits on no decision/);

  restore();
  const second = commandsIn(directory);
  assert.equal(await resume(second.context, run), 0);
  assert.match(second.text(), /Decision needed/);
}

test('PUBLISH-005: no judge is asked about a plan, a result, a review or a place until its question is published, and no work is done again', async () => {
  const made = changing();
  const { directory } = made.repository;
  let restore = unreachable(directory);
  await assert.rejects(made.steps({ planner: [plan()] }), /publications/);
  await takenUp(directory, made.id, 'publishingPlan', restore);
  made.restart();
  answerDecision(made.run, ada('approve'));
  restore = unreachable(directory);
  await assert.rejects(made.steps({ implementer: [goodWork], reviewer: [fine] }), /publications/);
  await takenUp(directory, made.id, 'publishingAcceptance', restore);
  for (const type of ['plan.proposed', 'work.returned', 'checks.finished', 'plan-review.returned']) {
    assert.equal(typesIn(made.file).filter((each) => each === type).length, 1, type);
  }

  const review = reviewingWith({ questionHost: 'local' }, localHost);
  restore = unreachable(review.directory);
  await assert.rejects(review.steps(), /publications/);
  await takenUp(review.directory, review.run.id, 'publishingQuestion', restore);
  assert.equal(review.reviews(), 1);
  assert.equal(typesIn(review.file).filter((each) => each === 'checks.finished').length, 1);

  const place = await placing(PLACE_WITH_HOST);
  restore = unreachable(place.directory);
  const asked = await propose(place.directory, place.item);
  assert.equal(asked.code, 1);
  assert.doesNotMatch(asked.printed, /Decision needed/);
  await takenUp(place.directory, asked.run, 'publishing', restore);
});

test('PUBLISH-007: the change, PR review and place flows without a host for their questions publish none and take the steps they took', async () => {
  // A run under such a policy writes the log an earlier version wrote: the versions are the same.
  const host = simulatedHost();
  const made = changeScene({ policy: { acceptance: ASK }, hosts: () => ({ local: host }) });
  await made.steps({ planner: [plan()] });
  made.restart();
  assert.equal(made.run.snapshot().value, 'approving');
  answerDecision(made.run, ada('approve'));
  // Under way: taken up from its log, it goes on.
  made.restart();
  await made.steps({ implementer: [goodWork], reviewer: [fine] });
  made.restart();
  assert.equal(made.run.snapshot().value, 'accepting');
  answerDecision(made.run, ada('accept'));
  assert.equal(await made.steps(), 'done');
  assert.equal(eventsIn(made.file)[0]?.version, '21');
  assert.deepEqual(typesIn(made.file), [
    'run.started', 'base.recorded', 'workers.found', 'plan.proposed', 'plan.checked', 'decision.answered', 'spec.written', 'work.returned',
    'work.verified', 'checks.finished', 'plan-review.returned', 'decision.answered', 'change.integrated',
  ]);
  assert.equal(resumeRun(changeFlow, openLog(made.file)).snapshot().value, 'integrated');
  assert.deepEqual(host.publications, []);

  const review = reviewingWith({});
  assert.equal(await review.steps(), 'waiting');
  assert.equal(review.taken().snapshot().value, 'deciding');
  answerDecision(review.taken(), person);
  assert.equal(await review.steps(), 'done');
  assert.equal(eventsIn(review.file)[0]?.version, '12');
  assert.deepEqual(typesIn(review.file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned', 'decision.answered', 'candidate.recorded', 'decision.published']);
  assert.deepEqual(review.held.publications.map(({ publication }) => publication.kind), ['approval']);

  const { directory, item } = await placing(PLACE_WITHOUT_HOST);
  const asked = await propose(directory, item);
  assert.equal(resumeRun(placeFlow, openLog(asked.file)).snapshot().value, 'deciding');
  assert.equal((await reply(directory, asked.run, 'place')).code, 0);
  assert.equal(eventsIn(asked.file)[0]?.version, '1');
  assert.deepEqual(typesIn(asked.file), ['run.started', 'policy.recorded', 'place.read', 'decision.answered']);
  assert.equal(existsSync(publicationsIn(directory)), false);
});

/** What is printed, without what differs between two runs of the same work, and without the setting in the evidence. */
const plainly = (text: string) =>
  text
    .replaceAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<run>')
    .replaceAll(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?/g, '<time>')
    .replaceAll(/\b[0-9a-f]{7,64}\b/g, '<id>')
    .replaceAll(/^ *(?:host|questionHost|candidateHost|outcomeHost): local\n/gm, '');

/** Shows the question of a waiting run and answers it, both through the commands. */
async function shownAndAnswered(directory: string, run: string, option: string) {
  const { context, text } = commandsIn(directory);
  const shown = show(context, run);
  const asked = plainly(text());
  const answered = await reply(directory, run, option);
  return { codes: [shown, answered.code], asked, answered: plainly(answered.printed) };
}

test('PUBLISH-009: the commands of a change, a review and a place print the same and end the same with and without a host', async () => {
  const changed = async (host: boolean, point: 'plan' | 'result', option: string) => {
    const made = changeScene({ policy: { acceptance: ASK, ...(host ? { host: 'local' } : {}) }, hosts: local });
    await made.steps({ planner: [plan()] });
    if (point === 'result') {
      answerDecision(made.run, ada('approve'));
      await made.steps({ implementer: [goodWork], reviewer: [fine] });
    }
    const { directory } = made.repository;
    return { ...(await shownAndAnswered(directory, made.id, option)), published: kept(directory).length };
  };
  for (const [point, option, count] of [['plan', 'reject', 1], ['result', 'accept', 2], ['result', 'reject', 2]] as const) {
    const { published, ...withHost } = await changed(true, point, option);
    const { published: none, ...withoutHost } = await changed(false, point, option);
    assert.deepEqual([published, none], [count, 0], `${point} ${option}`);
    assert.deepEqual(withHost, withoutHost, `${point} ${option}`);
    assert.match(withHost.asked, /Answer with: automa answer <run> /);
  }

  const reviewed = async (host: boolean, option: string) => {
    const made = reviewingWith(host ? { questionHost: 'local' } : {}, localHost);
    await made.steps();
    const seen = await shownAndAnswered(made.directory, made.run.id, option);
    return { ...seen, published: kept(made.directory).filter(({ publication }) => publication.kind === 'question').length };
  };
  for (const option of ['approve', 'reject']) {
    const { published, ...withHost } = await reviewed(true, option);
    const { published: none, ...withoutHost } = await reviewed(false, option);
    assert.deepEqual([published, none], [1, 0], option);
    assert.deepEqual(withHost, withoutHost, option);
  }

  const placed = async (policy: Record<string, unknown>, option: string) => {
    const { directory, item } = await placing(policy);
    const asked = await propose(directory, item);
    const answered = await reply(directory, asked.run, option);
    return { codes: [asked.code, answered.code], asked: plainly(asked.printed), answered: plainly(answered.printed), published: kept(directory).length };
  };
  for (const option of ['place', 'leave']) {
    const { published, ...withHost } = await placed(PLACE_WITH_HOST, option);
    const { published: none, ...withoutHost } = await placed(PLACE_WITHOUT_HOST, option);
    assert.deepEqual([published, none], [1, 0], option);
    assert.deepEqual(withHost, withoutHost, option);
  }
});

test('PUBLISH-010: when the policy takes the recommendation no question is published, and with a risk it is', async () => {
  const both = { planApproval: AUTO, acceptance: AUTO };

  const alone = simulatedHost();
  const accepted = changing(both, () => ({ local: alone }));
  assert.equal(await accepted.steps({ planner: [plan()], implementer: [goodWork], reviewer: [fine] }), 'done');
  assert.deepEqual(alone.publications, []);
  assert.deepEqual(typesIn(accepted.file), [
    'run.started', 'base.recorded', 'workers.found', 'plan.proposed', 'plan.checked', 'decision.answered', 'spec.written', 'work.returned',
    'work.verified', 'checks.finished', 'plan-review.returned', 'decision.answered', 'change.integrated',
  ]);

  const host = simulatedHost();
  const risky = changing(both, () => ({ local: host }));
  assert.equal(await risky.steps({ planner: [plan({ goal: null })] }), 'waiting');
  assert.equal(host.publications.length, 1);
  assert.equal(typesIn(risky.file).at(-1), 'question.published');

  const held = simulatedHost();
  const faulted = changing({ ...both, reviewRounds: 1 }, () => ({ local: held }));
  assert.equal(await faulted.steps({ planner: [plan()], implementer: [goodWork], reviewer: [faulty] }), 'waiting');
  assert.deepEqual(held.publications.map(({ publication }) => publication.kind === 'question' && publication.request.point), ['acceptance']);

  const approved = reviewingWith({ questionHost: 'local', approval: AUTO });
  assert.equal(await approved.steps(), 'done');
  assert.deepEqual(approved.held.publications.map(({ publication }) => publication.kind), ['approval']);
  assert.deepEqual(typesIn(approved.file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned', 'decision.answered', 'candidate.recorded', 'decision.published']);

  const asked = reviewingWith({ questionHost: 'local', approval: AUTO });
  assert.equal(await asked.steps(reportsFault), 'waiting');
  assert.deepEqual(asked.held.publications.map(({ publication }) => publication.kind), ['question']);
});

test('PUBLISH-011: a policy that names a host that cannot publish a question is not valid', async () => {
  // With the host that can, the policy is valid and the run goes on under it: to a judge, or on by itself. A fault
  // that stops such a run is given as its message, so the comparison is what fails.
  const waits = changing();
  assert.equal(await waits.steps({ planner: [plan()] }).catch(String), 'waiting');
  const alone = changing({ planApproval: AUTO, acceptance: AUTO });
  assert.equal(await alone.steps({ planner: [plan()], implementer: [goodWork], reviewer: [fine] }).catch(String), 'done');

  for (const name of ['github', 'elsewhere']) {
    const made = changeScene({ policy: { host: name }, hosts: local });
    await assert.rejects(made.steps(), /host/, name);
    assert.deepEqual(typesIn(made.file), ['run.started'], name);

    const review = reviewingWith({ questionHost: name });
    await assert.rejects(review.steps(), /questionHost/, name);
    assert.deepEqual(typesIn(review.file), ['run.started'], name);

    const { directory, item } = await placing({ ...PLACE_WITHOUT_HOST, host: name });
    const asked = await propose(directory, item);
    assert.equal(asked.code, 1, name);
    assert.match(asked.printed, /policy\.host/, name);
    assert.deepEqual(typesIn(asked.file), ['run.started'], name);
  }
});

test('PUBLISH-011: a review publishes its question to the local host only and its approval to GitHub only', async () => {
  const made = scene(feature, { host: 'github', questionHost: 'local' });
  const here = simulatedHost();
  const gitHubHost = simulatedHost();
  const steps = () => runSteps(made.run, { workers: { reviewer: honest }, performers: performers(made.repository.directory, { local: here, github: gitHubHost }) });

  assert.equal(await steps(), 'waiting');
  answerDecision(made.run, person);
  assert.equal(await steps(), 'done');

  assert.deepEqual(here.publications.map(({ publication }) => publication.kind), ['question']);
  assert.deepEqual(gitHubHost.publications.map(({ publication }) => publication.kind), ['approval']);
});

// --- The candidate and how a run ended ---

const kinds = (host: SimulatedHost) => host.publications.map(({ publication }) => publication.kind);

const eventOf = (file: string, type: string) => eventsIn(file).findLast((event) => event.type === type);

/** What was published last of a kind, as a file would hold it. */
const lastOf = (host: SimulatedHost, kind: Publication['kind']) => asRecorded(host.publications.findLast(({ publication }) => publication.kind === kind)?.publication);

/** A change that publishes to a simulated host under the given settings. */
function publishingChange(policy: Record<string, unknown>, host: SimulatedHost = simulatedHost(), options: { files?: Record<string, string> } = {}, used: Host = host) {
  return { host, made: changeScene({ policy: { acceptance: ASK, ...policy }, hosts: () => ({ local: used }), ...options }) };
}

/** Takes a change to the control point of its result. */
async function toResult(made: ReturnType<typeof changeScene>) {
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
  return made.steps({ implementer: [goodWork], reviewer: [fine] });
}

/** A review of a scene that publishes to a host of the test. */
function publishingReview(policy: Record<string, unknown>, change = feature, used?: Host) {
  const made = scene(change, policy);
  const host = used ?? made.host;
  const taken = () => resumeRun(prReview, openLog(made.file));
  const steps = (reviewer: (task: WorkerTask) => unknown = honest) =>
    runSteps(taken(), { workers: { reviewer }, performers: performers(made.repository.directory, { local: host }) });
  return { ...made, taken, steps };
}

const refusal = { option: 'reject', by: { kind: 'person' as const, name: 'Ada' }, through: 'test', reason: 'Not this way.' };

/** The host, failing the first time each candidate and each ending is published. */
function failingOnce(host: SimulatedHost, when: 'before' | 'after'): Host {
  const failed = new Set<string>();
  return {
    find: host.find,
    publish(key, publication) {
      if ((publication.kind === 'candidate' || publication.kind === 'outcome') && !failed.has(publication.kind)) {
        failed.add(publication.kind);
        if (when === 'before') host.failBeforePublishing();
        else host.failAfterPublishing();
      }
      return host.publish(key, publication);
    },
  };
}

test('PUBLISH-003: an interrupted candidate or ending of a change or a review is published once for its key', async () => {
  for (const when of ['before', 'after'] as const) {
    const found = (file: string) => ['candidate.published', 'outcome.published'].map((type) => eventOf(file, type)?.found);

    const host = simulatedHost();
    const { made } = publishingChange({ candidateHost: 'local', outcomeHost: 'local', acceptance: AUTO }, host, {}, failingOnce(host, when));
    await assert.rejects(toResult(made));
    made.restart();
    await assert.rejects(made.steps());
    made.restart();
    assert.equal(await made.steps(), 'done');
    assert.deepEqual(kinds(host), ['candidate', 'outcome'], when);
    assert.deepEqual(found(made.file), [when === 'after', when === 'after'], when);

    const held = simulatedHost();
    const review = publishingReview({ candidateHost: 'local', outcomeHost: 'local', approval: AUTO }, feature, failingOnce(held, when));
    await assert.rejects(review.steps());
    await assert.rejects(review.steps());
    assert.equal(await review.steps(), 'done');
    assert.deepEqual(kinds(held), ['candidate', 'approval', 'outcome'], when);
    assert.deepEqual(found(review.file), [when === 'after', when === 'after'], when);
  }
});

test('PUBLISH-004: the local host keeps a candidate and how a run ended each in a file of its own beside the questions', async () => {
  const made = changing({ candidateHost: 'local', outcomeHost: 'local' });
  const { directory } = made.repository;
  await toResult(made);
  answerDecision(made.run, ada('accept'));
  assert.equal(await made.steps(), 'done');

  const held = kept(directory);
  assert.deepEqual(held.map(({ publication }) => publication.kind).sort(), ['candidate', 'outcome', 'question', 'question']);
  assert.equal(new Set(held.map(({ key }) => key)).size, 4);
  for (const [type, kind] of [['candidate.published', 'candidate'], ['outcome.published', 'outcome']] as const) {
    const recorded = eventOf(made.file, type);
    const file = String(recorded?.reference).replace(/^local:/, '');
    assert.equal(file.startsWith(publicationsIn(directory)), true, file);
    const stored = JSON.parse(readFileSync(file, 'utf8')) as Kept;
    assert.deepEqual([stored.key, stored.publication.kind], [recorded?.key, kind]);
  }
  assert.doesNotMatch(made.repository.git('status', '--porcelain', '--untracked-files=all'), /^\?\?/m);
});

test('PUBLISH-005: nothing is decided, by a judge or the policy, while the candidate cannot be published', async () => {
  for (const mode of [AUTO, ASK]) {
    const made = changing({ candidateHost: 'local', acceptance: mode });
    const { directory } = made.repository;
    await made.steps({ planner: [plan()] });
    answerDecision(made.run, ada('approve'));
    const restore = unreachable(directory);
    await assert.rejects(made.steps({ implementer: [goodWork], reviewer: [fine] }), /publications/);

    const first = commandsIn(directory);
    assert.equal(await resume(first.context, made.id), 1);
    assert.match(first.text(), new RegExp(`fault in state "publishingCandidate": .*publications[^]*automa resume ${made.id}`));
    await assert.rejects(reply(directory, made.id, 'accept'), /waits on no decision/);
    assert.equal(typesIn(made.file).at(-1), 'plan-review.returned');

    restore();
    const second = commandsIn(directory);
    assert.equal(await resume(second.context, made.id), 0);
    assert.match(second.text(), mode === AUTO ? /The run ended as integrated\./ : /Decision needed/);
    for (const type of ['work.returned', 'checks.finished', 'plan-review.returned']) {
      assert.equal(typesIn(made.file).filter((each) => each === type).length, 1, type);
    }
  }

  const review = reviewingWith({ candidateHost: 'local', approval: AUTO }, localHost);
  const restore = unreachable(review.directory);
  await assert.rejects(review.steps(), /publications/);
  assert.equal(typesIn(review.file).at(-1), 'review.returned');
  restore();
  assert.equal(await review.steps(), 'done');
  assert.equal(review.reviews(), 1);
});

test('PUBLISH-007: each setting publishes its own kind, whichever of the others the policy has', async () => {
  const changes: [Record<string, unknown>, string[]][] = [
    [{}, []],
    [{ host: 'local' }, ['question', 'question']],
    [{ candidateHost: 'local' }, ['candidate']],
    [{ outcomeHost: 'local' }, ['outcome']],
    [{ candidateHost: 'local', outcomeHost: 'local' }, ['candidate', 'outcome']],
  ];
  for (const [policy, expected] of changes) {
    const { made, host } = publishingChange(policy);
    await toResult(made);
    answerDecision(made.run, ada('accept'));
    assert.equal(await made.steps(), 'done');
    assert.deepEqual(kinds(host), expected);
    assert.equal(typesIn(made.file).filter((type) => type.endsWith('.published')).length, expected.length);
    assert.equal(eventsIn(made.file)[0]?.version, '21');
  }

  const reviews: [Record<string, unknown>, string[]][] = [
    [{}, ['approval']],
    [{ questionHost: 'local' }, ['question', 'approval']],
    [{ candidateHost: 'local' }, ['candidate', 'approval']],
    [{ outcomeHost: 'local' }, ['approval', 'outcome']],
  ];
  for (const [policy, expected] of reviews) {
    const review = publishingReview(policy);
    assert.equal(await review.steps(), 'waiting');
    answerDecision(review.taken(), person);
    assert.equal(await review.steps(), 'done');
    assert.deepEqual(kinds(review.host), expected);
    assert.equal(eventsIn(review.file)[0]?.version, '12');
  }
});

test('PUBLISH-009: the commands print the same and end the same under any combination of the settings', async () => {
  const combinations = (names: string[]) =>
    names.reduce<string[][]>((made, name) => [...made, ...made.map((each) => [...each, name])], [[]]).map((chosen) => Object.fromEntries(chosen.map((name) => [name, 'local'])));

  const accepted = async (settings: Record<string, string>) => {
    const made = changeScene({ policy: { acceptance: ASK, ...settings }, hosts: local });
    await toResult(made);
    return shownAndAnswered(made.repository.directory, made.id, 'accept');
  };
  const rejected = async (settings: Record<string, string>) => {
    const made = changeScene({ policy: settings, hosts: local });
    await made.steps({ planner: [plan()] });
    return shownAndAnswered(made.repository.directory, made.id, 'reject');
  };
  const notTakenUp = async (settings: Record<string, string>) => {
    const made = changeScene({ policy: settings, hosts: local });
    made.startFor({ item: 'abcdef12:1.1' });
    const { context, text } = commandsIn(made.repository.directory);
    return { code: await resume(context, made.id), printed: plainly(text()) };
  };
  const [none, ...others] = combinations(['host', 'candidateHost', 'outcomeHost']);
  for (const scenario of [accepted, rejected, notTakenUp]) {
    const expected = await scenario(none ?? {});
    for (const settings of others) assert.deepEqual(await scenario(settings), expected, Object.keys(settings).join());
  }

  const decided = (option: string) => async (settings: Record<string, string>) => {
    const made = reviewingWith(settings, localHost);
    await made.steps();
    return shownAndAnswered(made.directory, made.run.id, option);
  };
  const failedCheck = async (settings: Record<string, string>) => {
    const made = scene(broken, settings);
    const { context, text } = commandsIn(made.repository.directory);
    return { code: await resume(context, made.run.id), printed: plainly(text()) };
  };
  const [without, ...withSome] = combinations(['questionHost', 'candidateHost', 'outcomeHost']);
  for (const scenario of [decided('approve'), decided('reject'), failedCheck]) {
    const expected = await scenario(without ?? {});
    for (const settings of withSome) assert.deepEqual(await scenario(settings), expected, Object.keys(settings).join());
  }
});

test('PUBLISH-011: a host that cannot publish a candidate or an ending is not valid for it, and neither setting moves an approval', async () => {
  for (const setting of ['candidateHost', 'outcomeHost']) {
    for (const name of ['github', 'elsewhere']) {
      const made = changeScene({ policy: { [setting]: name }, hosts: local });
      await assert.rejects(made.steps(), new RegExp(setting), name);
      assert.deepEqual(typesIn(made.file), ['run.started'], name);

      const review = publishingReview({ [setting]: name });
      await assert.rejects(review.steps(), new RegExp(setting), name);
      assert.deepEqual(typesIn(review.file), ['run.started'], name);
    }
  }

  const made = scene(feature, { host: 'github', questionHost: 'local', candidateHost: 'local', outcomeHost: 'local' });
  const here = simulatedHost();
  const gitHubHost = simulatedHost();
  const steps = () => runSteps(made.run, { workers: { reviewer: honest }, performers: performers(made.repository.directory, { local: here, github: gitHubHost }) });
  assert.equal(await steps(), 'waiting');
  answerDecision(made.run, person);
  assert.equal(await steps(), 'done');
  assert.deepEqual(kinds(here), ['candidate', 'question', 'outcome']);
  assert.deepEqual(kinds(gitHubHost), ['approval']);
});

test('PUBLISH-012: a candidate of a change is held by the host before its question, and a later one has a key of its own', async () => {
  const { made, host } = publishingChange({ host: 'local', candidateHost: 'local' }, simulatedHost(), { files: { 'notes.txt': 'Old.\n' } });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
  await made.steps({
    implementer: [(put) => {
      put('export.mjs', 'export const lines = [];\n');
      put('test/empty-month.test.mjs', '// EXPORT-002\n');
      return ['notes.txt'];
    }],
    reviewer: [fine],
  });

  assert.deepEqual(kinds(host), ['question', 'candidate', 'question']);
  assert.deepEqual(typesIn(made.file).slice(-3), ['plan-review.returned', 'candidate.published', 'question.published']);
  const verified = eventOf(made.file, 'work.verified');
  assert.deepEqual(lastOf(host, 'candidate'), {
    kind: 'candidate', run: made.id, flow: 'change', title: plan().title, summary: plan().summary,
    candidate: { name: made.branch, commit: verified?.candidate }, base: { name: 'main', commit: made.base },
    commits: verified?.commits, files: verified?.files, removed: ['notes.txt'],
  });
  const first = host.publications[1];
  assert.deepEqual(eventOf(made.file, 'candidate.published'), { type: 'candidate.published', host: 'local', key: first?.key, reference: first?.reference, found: false });

  answerDecision(made.run, ada('change', 'Say why.'));
  await made.steps({ implementer: [(put) => put('export.mjs', 'export const lines = [];\n// Why.\n')], reviewer: [fine] });
  const candidates = host.publications.filter(({ publication }) => publication.kind === 'candidate');
  assert.equal(new Set(candidates.map(({ key }) => key)).size, 2);
});

test('PUBLISH-012: a candidate is published when the policy decides by itself, and when faults are not sent back', async () => {
  const alone = publishingChange({ candidateHost: 'local', acceptance: AUTO });
  assert.equal(await toResult(alone.made), 'done');
  assert.deepEqual(kinds(alone.host), ['candidate']);
  assert.deepEqual(typesIn(alone.made.file).slice(-4), ['plan-review.returned', 'candidate.published', 'decision.answered', 'change.integrated']);

  const faulted = publishingChange({ candidateHost: 'local', reviewRounds: 1, acceptance: AUTO });
  await faulted.made.steps({ planner: [plan()] });
  answerDecision(faulted.made.run, ada('approve'));
  assert.equal(await faulted.made.steps({ implementer: [goodWork], reviewer: [faulty] }), 'waiting');
  assert.deepEqual(kinds(faulted.host), ['candidate']);
});

test('PUBLISH-012: a candidate of a review is published before its question, and again when it changed after its approval', async () => {
  const review = publishingReview({ candidateHost: 'local', questionHost: 'local' });
  assert.equal(await review.steps(), 'waiting');
  assert.deepEqual(kinds(review.host), ['candidate', 'question']);
  assert.deepEqual(lastOf(review.host, 'candidate'), {
    kind: 'candidate', run: review.run.id, flow: 'pr-review', title: 'Review of change', summary: 'Looks fine.',
    candidate: { name: 'change', commit: review.candidate }, base: { name: 'main', commit: review.base },
    commits: [{ commit: review.candidate, title: 'Change' }], files: ['src/feature.txt'], removed: [],
  });

  review.repository.write('src/feature.txt', 'newer\n');
  review.repository.commit('Change again');
  answerDecision(review.taken(), person);
  assert.equal(await review.steps(), 'waiting');
  assert.deepEqual(kinds(review.host), ['candidate', 'question', 'candidate', 'question']);
  assert.equal(new Set(review.host.publications.map(({ key }) => key)).size, 4);
});

test('PUBLISH-013: a candidate that goes back, or whose run ends before it is decided, is not published', async () => {
  const back = publishingChange({ candidateHost: 'local', acceptance: AUTO });
  await back.made.steps({ planner: [plan()] });
  answerDecision(back.made.run, ada('approve'));
  await back.made.steps({ implementer: [goodWork, (put) => put('export.mjs', 'export const lines = [];\n// No header.\n')], reviewer: [faulty, fine] });
  assert.equal(typesIn(back.made.file).filter((type) => type === 'work.verified').length, 2);
  assert.equal(typesIn(back.made.file).filter((type) => type === 'candidate.published').length, 1);
  assert.deepEqual(back.host.publications.map(({ publication }) => publication.kind === 'candidate' && publication.candidate.commit), [eventOf(back.made.file, 'work.verified')?.candidate]);

  const failing = publishingChange({ candidateHost: 'local', checkRounds: 1 });
  await failing.made.steps({ planner: [plan()] });
  answerDecision(failing.made.run, ada('approve'));
  await failing.made.steps({ implementer: [(put) => {
    put('test/empty-month.test.mjs', '// EXPORT-002\n');
    put('value.txt', 'broken\n');
  }] });
  assert.equal(failing.made.run.snapshot().value, 'stopped');
  assert.deepEqual(failing.host.publications, []);
  assert.ok(!typesIn(failing.made.file).includes('candidate.published'));

  const review = publishingReview({ candidateHost: 'local' }, broken);
  assert.equal(await review.steps(), 'done');
  assert.deepEqual(review.host.publications, []);
  assert.ok(!typesIn(review.file).includes('candidate.published'));
});

test('PUBLISH-013: a candidate whose reviews are carried over after the base moved is not published', async () => {
  const { made, host } = publishingChange({ candidateHost: 'local' });
  await toResult(made);
  made.repository.write('unrelated.txt', 'Elsewhere.\n');
  made.repository.commit('Another change');
  answerDecision(made.run, ada('accept'));

  assert.equal(await made.steps(), 'done');

  assert.ok(typesIn(made.file).includes('acceptance.carried'));
  assert.deepEqual(kinds(host), ['candidate']);
});

test('PUBLISH-014: how a change ended is published as its last step, for every way it can end', async () => {
  const settings = { outcomeHost: 'local' };
  const common = (run: string) => ({ kind: 'outcome', run, flow: 'change', base: 'main' });
  const byJudge = (file: string) => asRecorded(eventOf(file, 'decision.answered')?.by);
  const candidateIn = (file: string) => {
    const verified = eventOf(file, 'work.verified');
    return { commit: verified?.candidate, base: verified?.base };
  };

  const integrated = publishingChange({ ...settings, candidateHost: 'local' });
  await toResult(integrated.made);
  answerDecision(integrated.made.run, ada('accept', 'Ship it.'));
  assert.equal(await integrated.made.steps(), 'done');
  const shown = integrated.host.publications[0];
  assert.deepEqual(typesIn(integrated.made.file).slice(-2), ['change.integrated', 'outcome.published']);
  assert.deepEqual(lastOf(integrated.host, 'outcome'), {
    ...common(integrated.made.id), outcome: 'integrated', reason: 'Ship it.', by: byJudge(integrated.made.file),
    integrated: eventOf(integrated.made.file, 'change.integrated')?.commit, candidate: candidateIn(integrated.made.file),
    published: { commit: eventOf(integrated.made.file, 'work.verified')?.candidate, key: shown?.key, reference: shown?.reference },
  });
  const ending = integrated.host.publications.at(-1);
  assert.deepEqual(eventOf(integrated.made.file, 'outcome.published'), { type: 'outcome.published', host: 'local', key: ending?.key, reference: ending?.reference, found: false });
  assert.equal(integrated.made.run.snapshot().value, 'integrated');

  const planned = publishingChange(settings);
  await planned.made.steps({ planner: [plan()] });
  answerDecision(planned.made.run, ada('reject', 'Not wanted.'));
  assert.equal(await planned.made.steps(), 'done');
  assert.equal(planned.made.run.snapshot().value, 'rejected');
  assert.deepEqual(lastOf(planned.host, 'outcome'), {
    ...common(planned.made.id), outcome: 'rejected', reason: 'Not wanted.', by: byJudge(planned.made.file), rejected: 'plan', candidate: null, published: null,
  });

  const result = publishingChange(settings);
  await toResult(result.made);
  answerDecision(result.made.run, ada('reject', 'Wrong file.'));
  assert.equal(await result.made.steps(), 'done');
  assert.equal(result.made.run.snapshot().value, 'rejected');
  assert.equal(result.made.has(result.made.branch), false);
  assert.deepEqual(lastOf(result.host, 'outcome'), {
    ...common(result.made.id), outcome: 'rejected', reason: 'Wrong file.', by: byJudge(result.made.file), rejected: 'result',
    candidate: candidateIn(result.made.file), published: null,
  });

  const stopped = publishingChange({ ...settings, checkRounds: 1 });
  await stopped.made.steps({ planner: [plan()] });
  answerDecision(stopped.made.run, ada('approve'));
  await stopped.made.steps({ implementer: [(put) => {
    put('test/empty-month.test.mjs', '// EXPORT-002\n');
    put('value.txt', 'broken\n');
  }] });
  assert.equal(stopped.made.run.snapshot().value, 'stopped');
  assert.deepEqual(lastOf(stopped.host, 'outcome'), {
    ...common(stopped.made.id), outcome: 'stopped', reason: eventOf(stopped.made.file, 'work.discarded')?.reason,
    candidate: candidateIn(stopped.made.file), published: null,
  });

  const unknown = publishingChange(settings);
  unknown.made.startFor({ item: 'abcdef12:1.1' });
  assert.equal(await unknown.made.steps(), 'done');
  assert.equal(unknown.made.run.snapshot().value, 'stopped');
  assert.deepEqual(lastOf(unknown.host, 'outcome'), {
    ...common(unknown.made.id), outcome: 'stopped', reason: eventOf(unknown.made.file, 'items.unavailable')?.reason, candidate: null, published: null,
  });
});

test('PUBLISH-014: how a review ended is published as its last step, for every way it can end', async () => {
  const settings = { outcomeHost: 'local' };
  const ended = (review: ReturnType<typeof publishingReview>, state: string) => {
    assert.equal(review.taken().snapshot().value, state);
    assert.equal(typesIn(review.file).at(-1), 'outcome.published');
    assert.equal(kinds(review.host).filter((kind) => kind === 'outcome').length, 1);
    return lastOf(review.host, 'outcome');
  };
  const expected = (review: ReturnType<typeof publishingReview>) => ({
    kind: 'outcome', run: review.run.id, flow: 'pr-review', base: 'main', candidate: { commit: review.candidate, base: review.base }, published: null,
  });
  const byJudge = (file: string) => asRecorded(eventOf(file, 'decision.answered')?.by);

  const approved = publishingReview({ ...settings, candidateHost: 'local' });
  await approved.steps();
  answerDecision(approved.taken(), person);
  await approved.steps();
  const shown = approved.host.publications[0];
  assert.deepEqual(ended(approved, 'approved'), {
    ...expected(approved), outcome: 'approved', reason: person.reason, by: byJudge(approved.file),
    published: { commit: approved.candidate, key: shown?.key, reference: shown?.reference },
  });

  const refused = publishingReview(settings);
  await refused.steps();
  answerDecision(refused.taken(), refusal);
  await refused.steps();
  assert.deepEqual(ended(refused, 'rejected'), { ...expected(refused), outcome: 'rejected', reason: refusal.reason, by: byJudge(refused.file), rejected: 'review' });

  const failed = publishingReview(settings, broken);
  await failed.steps();
  assert.deepEqual(ended(failed, 'rejected'), { ...expected(failed), outcome: 'rejected', reason: 'The required check "value" failed.', check: 'value' });

  const stopped = publishingReview(settings);
  await stopped.steps(() => ({}));
  assert.deepEqual(ended(stopped, 'stopped'), { ...expected(stopped), outcome: 'stopped', reason: 'The review gave no valid result within the attempts the policy allows.' });
});

test('PUBLISH-015: an integrated change stays integrated and is counted while its ending cannot be published', async () => {
  const made = changeScene({ policy: { acceptance: ASK, outcomeHost: 'local' }, hosts: local, files: { '.automa/policies/inbox.json': JSON.stringify(WITHOUT_HOST) } });
  const { directory } = made.repository;
  const item = await put(directory, { text: 'Export an empty month.' });
  const { context, text } = commandsIn(directory);
  await start(context, 'inbox', { item, base: 'main' });
  await reply(directory, /Started run ([0-9a-f-]{36})/.exec(text())?.[1] ?? '', 'take-up');
  made.startFor({ item });
  await toResult(made);
  const restore = unreachable(directory);

  const answered = await reply(directory, made.id, 'accept');

  assert.equal(answered.code, 1);
  assert.match(answered.printed, new RegExp(`fault in state "publishingOutcome": [^]*automa resume ${made.id}`));
  const integrated = made.repository.git('rev-parse', 'main');
  assert.equal(integrated, eventOf(made.file, 'change.integrated')?.commit);
  const counted = () => inboxIn(directory).decided.flatMap(({ changes }) => changes.map(({ state, standing }) => [state, standing]));
  assert.deepEqual(counted(), [['integrated', 'integrated']]);
  assert.match(checkRun(changeFlow, readLog(made.file).entries, {}).problems.join(), /has not ended/);

  restore();
  assert.equal(await resume(context, made.id), 0);
  assert.match(text(), /The run ended as integrated\./);
  assert.deepEqual(counted(), [['integrated', 'integrated']]);
  assert.equal(made.repository.git('rev-parse', 'main'), integrated);
  assert.deepEqual(kept(directory).map(({ publication }) => publication.kind), ['outcome']);
  for (const [type, count] of [['change.integrated', 1], ['decision.answered', 2], ['work.returned', 1], ['checks.finished', 1]] as const) {
    assert.equal(typesIn(made.file).filter((each) => each === type).length, count, type);
  }
});

test('PUBLISH-015: a rejected or stopped change and a review keep how they were settled until the ending is published', async () => {
  const rejected = changing({ outcomeHost: 'local' });
  await toResult(rejected);
  const restore = unreachable(rejected.repository.directory);
  assert.equal((await reply(rejected.repository.directory, rejected.id, 'reject')).code, 1);
  restore();
  const { context, text } = commandsIn(rejected.repository.directory);
  assert.equal(await resume(context, rejected.id), 1);
  assert.match(text(), /The run ended as rejected\./);

  const stopped = publishingChange({ outcomeHost: 'local' });
  stopped.made.startFor({ item: 'abcdef12:1.1' });
  stopped.host.failBeforePublishing();
  await assert.rejects(stopped.made.steps());
  stopped.made.restart();
  assert.equal(await stopped.made.steps(), 'done');
  assert.equal(stopped.made.run.snapshot().value, 'stopped');

  for (const [change, answer, state] of [[feature, person, 'approved'], [feature, refusal, 'rejected'], [broken, null, 'rejected'], [feature, 'invalid', 'stopped']] as const) {
    const host = simulatedHost();
    const review = publishingReview({ outcomeHost: 'local' }, change, failingAt(host, 'outcome', 1, 'before'));
    const reviewer = answer === 'invalid' ? () => ({}) : honest;
    if (typeof answer === 'object' && answer !== null) {
      await review.steps(reviewer);
      answerDecision(review.taken(), answer);
    }
    await assert.rejects(review.steps(reviewer), state);
    assert.match(checkRun(prReview, readLog(review.file).entries, {}).problems.join(), /has not ended/, state);
    const before = typesIn(review.file);
    assert.equal(await review.steps(), 'done', state);
    assert.equal(review.taken().snapshot().value, state);
    assert.deepEqual(typesIn(review.file), [...before, 'outcome.published'], state);
  }
});
