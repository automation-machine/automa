// A judge's answer: how the person who gave it was recognized, and a policy
// that requires a verified person. The verified answers come from the test, as
// they would from code around the runtime.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { answer, inbox, show, start } from '../src/commands.ts';
import type { Options } from '../src/commands.ts';
import { inbox as inboxFlow } from '../src/flows/inbox.ts';
import { flows } from '../src/flows/index.ts';
import { place as placeFlow } from '../src/flows/place.ts';
import { prReview } from '../src/flows/pr-review.ts';
import { checkAnswered } from '../src/kernel/decision.ts';
import type { Answer, Recognized } from '../src/kernel/decision.ts';
import type { Flow } from '../src/kernel/flow.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, EventRefused, pendingDecision, resumeRun } from '../src/kernel/run.ts';
import type { Worker, WorkerTask } from '../src/kernel/runner.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { ada, changeScene, fine, goodWork, plan } from './helpers/change-scene.ts';
import { newRepository } from './helpers/repository.ts';
import { eventsIn, feature, person, scene } from './helpers/scene.ts';

const checked: Recognized = { how: 'verified', verifier: 'github', right: 'write', where: 'https://example.invalid/comment/1' };

/** The answer of a person that code around the runtime has verified. */
const verified = (option: string): Answer => ({ option, by: { kind: 'person', name: 'Ada', recognized: checked }, through: 'a pack', reason: 'It is what we want.' });

const REFUSED = /by: the control point requires a verified person, and this name is declared/;

/** A PR review that asks a person who has to be verified. */
const requiring = { approval: { mode: 'ask', judges: ['person'], person: 'verified' } };

function commandsIn(directory: string) {
  const lines: string[] = [];
  const context = { repository: directory, print: (line: string) => lines.push(line) };
  return { context, text: () => lines.splice(0).join('\n') };
}

const answersIn = (file: string) => eventsIn(file).filter((event) => event.type === 'decision.answered');

/** Starts a run through the command, and returns what it printed and where its log is. */
async function begin(directory: string, flow: string, input: Record<string, string>) {
  const { context, text } = commandsIn(directory);
  await start(context, flow, input);
  const printed = text();
  const run = /Started run ([0-9a-f-]{36})/.exec(printed)?.[1] ?? '';
  return { printed, run, file: join(directory, '.automa', 'runs', `${run}.jsonl`) };
}

/** Puts an item in, and returns its name. */
async function put(directory: string): Promise<string> {
  const { printed } = await begin(directory, 'intake', { by: 'Ada', kind: 'idea', text: 'Export a year.' });
  return /It is in the inbox as (\S+)\.\n/.exec(printed)?.[1] ?? '';
}

/** A declared answer is refused and leaves no trace; a verified one is accepted. */
async function takesOnlyVerified(directory: string, flow: Flow, asked: { run: string; file: string }, option: string) {
  const before = readFileSync(asked.file, 'utf8');
  await assert.rejects(answer(commandsIn(directory).context, asked.run, { option, reason: 'Yes.', by: 'Ada' }), (error) => error instanceof EventRefused && REFUSED.test(error.message));
  assert.equal(readFileSync(asked.file, 'utf8'), before);

  const run = resumeRun(flow, openLog(asked.file));
  assert.notEqual(pendingDecision(run), null);
  answerDecision(run, verified(option));
  assert.equal(pendingDecision(run), null);
}

test('ANSWER-001: an answer given with the command is recorded as declared, with where the name came from, and the command says so', async () => {
  const cases: { configured: string | null; given: Options; name: string; from: string }[] = [
    { configured: 'Ada Lovelace', given: {}, name: 'Ada Lovelace', from: 'git' },
    { configured: 'Ada Lovelace', given: { by: 'Grace' }, name: 'Grace', from: 'by' },
    { configured: null, given: {}, name: 'unknown', from: 'nowhere' },
    // Nothing that is given makes the command record a verified person.
    { configured: null, given: { by: 'Grace', recognized: 'verified', how: 'verified', verifier: 'github', right: 'write', where: 'here' }, name: 'Grace', from: 'by' },
  ];
  for (const { configured, given, name, from } of cases) {
    const { repository, file, run, steps } = scene(feature);
    await steps();
    if (configured !== null) repository.git('config', 'user.name', configured);
    const { context, text } = commandsIn(repository.directory);

    // A computer may be set up with a name for every repository, which is not what this test is about.
    const empty = join(repository.directory, '.git', 'no-config');
    writeFileSync(empty, '');
    const before = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };
    Object.assign(process.env, { GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1' });
    try {
      await answer(context, run.id, { option: 'reject', reason: 'No.', ...given });
    } finally {
      for (const [key, value] of [['GIT_CONFIG_GLOBAL', before.global], ['GIT_CONFIG_NOSYSTEM', before.system]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }

    assert.deepEqual(answersIn(file)[0]?.by, { kind: 'person', name, recognized: { how: 'declared', from } });
    assert.match(text(), new RegExp(`^Recorded the answer "reject" by ${name}\\. The name is declared and not verified\\.`));
  }
});

test('ANSWER-002: a verified person is recorded with who verified them, their right and where the answer is', async () => {
  const { file, run, steps, restarted } = scene(feature, { approval: { mode: 'ask', judges: ['person', 'agent'] } });
  await steps();
  const before = readFileSync(file, 'utf8');

  for (const field of ['verifier', 'right', 'where']) {
    for (const value of [undefined, '']) {
      const lacking = JSON.parse(JSON.stringify({ ...checked, [field]: value })) as Recognized;
      assert.throws(() => answerDecision(run, { ...verified('approve'), by: { kind: 'person', name: 'Ada', recognized: lacking } }), EventRefused);
    }
  }
  for (const recognized of [checked, { how: 'declared', from: 'git' } as const]) {
    assert.throws(() => answerDecision(run, { ...verified('approve'), by: { kind: 'agent', name: 'judge-1', recognized } }), /only the answer of a person says how they were recognized/);
    // A policy answers only a request in the mode `auto`, so the request is looked at in that mode.
    const request = { ...pendingDecision(run), mode: 'auto' };
    const ofPolicy = { request, option: 'approve', through: 'policy', reason: 'No risk.' };
    assert.equal(checkAnswered({ ...ofPolicy, by: { kind: 'policy', name: 'auto' } }).ok, true);
    assert.equal(checkAnswered({ ...ofPolicy, by: { kind: 'policy', name: 'auto', recognized } }).ok, false);
  }
  assert.equal(readFileSync(file, 'utf8'), before);

  answerDecision(run, verified('approve'));

  assert.deepEqual(answersIn(file)[0]?.by, { kind: 'person', name: 'Ada', recognized: checked });
  assert.equal(restarted().run.snapshot().value, run.snapshot().value);
});

test('ANSWER-003: the approval of a PR review that requires a verified person refuses a declared answer, and the command does not end with 0', async () => {
  const { repository, file, run, steps, restarted } = scene(feature, requiring);
  await steps();
  const before = readFileSync(file, 'utf8');

  assert.throws(() => answerDecision(run, person), REFUSED);
  const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const refused = spawnSync(process.execPath, [cli, 'answer', run.id, '--option', 'approve', '--reason', 'Yes.'], { cwd: repository.directory, encoding: 'utf8' });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, REFUSED);
  assert.equal(readFileSync(file, 'utf8'), before);

  const again = restarted();
  assert.equal(again.run.snapshot().value, 'deciding');
  answerDecision(again.run, verified('approve'));
  assert.equal(await again.steps(), 'done');
  assert.equal(again.run.snapshot().value, 'approved');
});

test('ANSWER-003: the approval of a plan and the acceptance of a change each require a verified person only when their own setting says so', async () => {
  for (const point of ['planApproval', 'acceptance'] as const) {
    const control = (name: string) => ({ mode: 'ask', judges: ['person'], ...(name === point ? { person: 'verified' } : {}) });
    const made = changeScene({ policy: { planApproval: control('planApproval'), acceptance: control('acceptance') } });
    const decide = (name: string, option: string) => {
      if (name === point) {
        const before = readFileSync(made.file, 'utf8');
        assert.throws(() => answerDecision(made.run, ada(option)), REFUSED);
        assert.equal(readFileSync(made.file, 'utf8'), before);
        answerDecision(made.run, verified(option));
      } else answerDecision(made.run, ada(option));
    };

    await made.steps({ planner: [plan()] });
    decide('planApproval', 'approve');
    assert.equal(await made.steps({ implementer: [goodWork], reviewer: [fine] }), 'waiting');
    decide('acceptance', 'accept');
    assert.equal(await made.steps(), 'done');
    assert.equal(made.run.snapshot().value, 'integrated');
  }
});

test('ANSWER-003: the decision of an item that requires a verified person refuses a declared answer', async () => {
  const repository = newRepository(null);
  repository.write('.automa/policies/inbox.json', JSON.stringify({ format: 1, judges: ['person'], person: 'verified' }));
  repository.commit('The policy of the inbox');
  const item = await put(repository.directory);
  const asked = await begin(repository.directory, 'inbox', { item, base: 'main' });

  await takesOnlyVerified(repository.directory, inboxFlow, asked, 'take-up');
});

test('ANSWER-003: the decision of a place that requires a verified person refuses a declared answer, and the inbox that does not require it takes one', async () => {
  const milestones = '# Milestones\n\nWhat comes in which order.\n\n## first: The first\n\nThe outcome.\n\nGoal: [The goal](goals/fast-month-end.md)\n';
  const { repository } = changeScene({
    files: {
      'docs/milestones.md': milestones,
      '.automa/policies/inbox.json': JSON.stringify({ format: 1, judges: ['person'] }),
      '.automa/policies/place.json': JSON.stringify({ format: 1, judges: ['person'], person: 'verified' }),
    },
  });
  const item = await put(repository.directory);
  const decided = await begin(repository.directory, 'inbox', { item, base: 'main' });
  assert.equal(await answer(commandsIn(repository.directory).context, decided.run, { option: 'take-up', reason: 'Yes.', by: 'Ada' }), 0);
  const asked = await begin(repository.directory, 'place', { item, milestone: 'first', base: 'main' });

  await takesOnlyVerified(repository.directory, placeFlow, asked, 'place');
});

test('ANSWER-004: what an agent or the policy may decide is the same with the requirement as without it', async () => {
  const { run, steps } = scene(feature, { approval: { mode: 'ask', judges: ['person'] } });
  await steps();
  const plain = pendingDecision(run);
  assert.ok(plain !== null);
  const agent = { kind: 'agent', name: 'judge-1' };
  const policy = { kind: 'policy', name: 'auto' };
  const cases = [
    { judges: ['agent'], mode: 'ask', risks: [], by: agent, ok: true },
    { judges: ['person'], mode: 'ask', risks: [], by: agent, ok: false },
    { judges: ['person'], mode: 'auto', risks: [], by: policy, ok: true },
    { judges: ['person'], mode: 'auto', risks: ['A risk.'], by: policy, ok: false },
    { judges: ['person'], mode: 'ask', risks: [], by: policy, ok: false },
  ];
  for (const { by, ok, ...over } of cases) {
    const fields = (request: object) => ({ request, option: 'approve', by, through: 'test', reason: 'Yes.' });
    const without = checkAnswered(fields({ ...plain, ...over }));
    const having = checkAnswered(fields({ ...plain, ...over, person: 'verified' }));
    assert.equal(without.ok, ok);
    assert.equal(having.ok, ok);
    assert.deepEqual(having.ok ? [] : having.issues, without.ok ? [] : without.issues);
  }

  // In a run, the policy takes the recommendation of a request without a risk, and an agent the policy names answers.
  const automatic = scene(feature, { approval: { mode: 'auto', judges: ['person'], person: 'verified' } });
  assert.equal(await automatic.steps(), 'done');
  assert.deepEqual(answersIn(automatic.file)[0]?.by, { kind: 'policy', name: 'auto' });

  const judged = scene(feature, { approval: { mode: 'ask', judges: ['agent'], person: 'verified' } });
  await judged.steps();
  answerDecision(judged.run, { option: 'approve', by: { kind: 'agent', name: 'judge-1' }, through: 'test', reason: 'Yes.' });
  assert.equal(await judged.steps(), 'done');

  const faulty: Worker = (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'One fault.', findings: [{ severity: 'fault', file: 'src/feature.txt', text: 'Wrong.' }], suggestions: [] });
  const risky = scene(feature, { approval: { mode: 'auto', judges: ['person'], person: 'verified' } });
  assert.equal(await risky.steps(faulty), 'waiting');
});

test('ANSWER-005: a printed request says that a person has to be verified, and does not show the command that answers', async () => {
  const { repository, file, run, steps } = scene(feature, requiring);
  await steps();
  const { context, text } = commandsIn(repository.directory);

  assert.equal(show(context, run.id), 0);

  const printed = text();
  assert.match(printed, /A person who answers has to be verified here\. `automa answer` cannot give such an answer/);
  assert.doesNotMatch(printed, /Answer with: automa answer/);
  assert.equal(pendingDecision(run)?.person, 'verified');
  answerDecision(run, verified('reject'));
  assert.equal((answersIn(file)[0]?.request as { person?: string }).person, 'verified');
});

test('ANSWER-005: the list of the inbox does not show the command that answers a run that takes only a verified person', async () => {
  const repository = newRepository(null);
  repository.write('.automa/policies/inbox.json', JSON.stringify({ format: 1, judges: ['person'], person: 'verified' }));
  repository.commit('The policy of the inbox');
  const item = await put(repository.directory);
  const asked = await begin(repository.directory, 'inbox', { item, base: 'main' });
  assert.match(asked.printed, /A person who answers has to be verified here\./);
  assert.doesNotMatch(asked.printed, /Answer with: automa answer/);
  const { context, text } = commandsIn(repository.directory);

  assert.equal(inbox(context), 0);

  const listed = text();
  assert.match(listed, /A person who answers has to be verified there\. See the request with: automa show /);
  assert.doesNotMatch(listed, /Answer with: automa answer/);
});

test('ANSWER-006: a log with a declared answer where a verified person is required is refused at that answer, and lets nothing be integrated', async () => {
  const { repository, file, run, steps } = scene(feature, requiring);
  await steps();
  answerDecision(run, verified('approve'));
  await steps();
  const written = readFileSync(file, 'utf8');
  const lines = written.trimEnd().split('\n').map((line) => JSON.parse(line));
  const at = lines.findIndex((line) => line.event.type === 'decision.answered');
  const check = () => checkIntegration({ repository: repository.directory, flows, candidate: 'HEAD', base: 'main' });
  repository.commit('Record the run');
  assert.deepEqual(check().problems, []);

  for (const recognized of [{ how: 'declared', from: 'git' }, undefined]) {
    lines[at].event.by = { kind: 'person', name: 'Ada', recognized };
    writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    repository.commit('Change the log');
    const expected = new RegExp(`Entry ${at}: "decision\\.answered" is not valid: ${REFUSED.source}`);

    assert.throws(() => resumeRun(prReview, openLog(file)), expected);
    const refused = check();
    assert.equal(refused.accepted, null);
    assert.match(refused.logs[0]?.problems.join('\n') ?? '', expected);
  }
  assert.equal(readdirSync(join(repository.directory, '.automa', 'runs')).length, 1);
});

test('ANSWER-007: without the setting a declared answer is enough, and a run and its log from before the record hold', async () => {
  for (const setting of [{}, { person: 'declared' }]) {
    const { repository, file, run, steps, restarted } = scene(feature, { approval: { mode: 'ask', judges: ['person'], ...setting } });
    await steps();
    assert.equal(Object.hasOwn(pendingDecision(run) ?? {}, 'person'), false);

    // The run waits, and is taken up from its log. An answer without the record is what an earlier log holds.
    const again = restarted();
    answerDecision(again.run, person);
    assert.deepEqual(answersIn(file)[0]?.by, { kind: 'person', name: 'Ada' });
    assert.equal(await again.steps(), 'done');
    assert.equal(restarted().run.snapshot().value, 'approved');
    repository.commit('Record the run');
    assert.deepEqual(checkIntegration({ repository: repository.directory, flows, candidate: 'HEAD', base: 'main' }).problems, []);
  }

  const waiting = scene(feature);
  await waiting.steps();
  assert.equal(await answer(commandsIn(waiting.repository.directory).context, waiting.run.id, { option: 'approve', reason: 'Yes.', by: 'Ada' }), 0);
});
