// Publishing to a host: the question about an item of the inbox and the answer
// to a proposal, beside the approval of a review.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// The items of a group have a real order in time.
import './helpers/clock.ts';
import { gitHub } from '../src/adapters/github.ts';
import { answer, resume, start } from '../src/commands.ts';
import { inbox as inboxFlow } from '../src/flows/inbox.ts';
import type { DecisionRequest } from '../src/kernel/decision.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, pendingDecision, resumeRun, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import type { Host, Publication } from '../src/runtime/host.ts';
import { inboxIn } from '../src/runtime/inbox.ts';
import { localHost } from '../src/runtime/local-host.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import type { SimulatedHost } from '../src/runtime/simulated-host.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { eventsIn, feature, honest, person, scene, typesIn } from './helpers/scene.ts';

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

test('PUBLISH-008: the GitHub host refuses a question and an answer to a proposal, and asks nothing of GitHub', async () => {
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
