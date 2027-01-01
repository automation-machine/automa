// The harness adapters, with a stand-in program for the harness. The tests
// show what an adapter asks of its harness and what the runtime does with the
// answer; they need no model.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { claudeCode } from '../src/adapters/claude-code.ts';
import { openCode } from '../src/adapters/opencode.ts';
import { jsonIn } from '../src/adapters/process.ts';
import { pendingDecision } from '../src/kernel/run.ts';
import type { Harness } from '../src/runtime/workspace.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import { writesChange } from '../src/runtime/writing.ts';
import { newRepository } from './helpers/repository.ts';
import { broken, eventsIn, feature, scene, typesIn } from './helpers/scene.ts';

const fake = [process.execPath, fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url))];
const claude = (options = {}) => claudeCode({ command: [...fake, 'claude'], ...options });
const opencode = (options = {}) => openCode({ command: [...fake, 'opencode'], model: 'openrouter/z-ai/glm-5.3', ...options });

type Recorded = { kind: string; args: string[]; prompt: string; files: string[]; value: string | null; environment: { disable: string | null; config: string | null }; configuration: { agents: Record<string, { permissions: unknown[] }> } | null };

/** Makes the stand-in behave in a way, and returns how to read what it recorded. */
function behave(behavior: string): () => Recorded {
  const file = join(mkdtempSync(join(tmpdir(), 'automa-fake-')), 'record.json');
  process.env.FAKE_HARNESS = behavior;
  process.env.FAKE_HARNESS_RECORD = file;
  return () => JSON.parse(readFileSync(file, 'utf8'));
}

afterEach(() => {
  delete process.env.FAKE_HARNESS;
  delete process.env.FAKE_HARNESS_RECORD;
});

/** The models the stand-in for Claude Code says a session used. */
const USED = ['claude-sonnet-5-6-20261101', 'claude-haiku-5-5[1m]'];

/** Passes when the file holds exactly the bytes that were committed. */
const passingWhenBroken = { name: 'bytes', run: `node -e "process.exit(require('fs').readFileSync('value.txt','latin1') === 'broken' + String.fromCharCode(10) ? 0 : 1)"`, timeoutMs: 30_000 };

async function review(harness: Harness, behavior = 'ok', change = feature, policy = {}) {
  const made = scene(change, policy);
  const record = behave(behavior);
  const status = await made.steps(readsCandidate(made.repository.directory, harness));
  return { ...made, status, record };
}

for (const [name, harness, identity] of [
  ['Claude Code', claude({ model: 'claude-sonnet-5-6', effort: 'medium' }), { name: 'claude-code', harness: 'claude-code', model: 'claude-sonnet-5-6#medium' }],
  ['OpenCode', opencode(), { name: 'opencode', harness: 'opencode', model: 'openrouter/z-ai/glm-5.3' }],
] as const) {
  test(`${name} reviews a candidate, and the log names it as the worker`, async () => {
    const { candidate, file, run, status } = await review(harness);

    assert.equal(status, 'waiting');
    assert.equal(run.snapshot().value, 'deciding');
    const { usage, ...returned } = (eventsIn(file)[3] ?? {}) as Record<string, unknown>;
    const reportedModels = name === 'Claude Code' ? USED : null;
    assert.deepEqual(returned, { type: 'review.returned', worker: identity, reportedModels, candidate, summary: 'Reviewed by the fake harness.', findings: [], suggestions: [] });
    // What the harness says the task used is recorded with the result.
    assert.deepEqual(usage, name === 'Claude Code' ? { cost: 0.25, input: 1500, output: 300, cached: 20000 } : { cost: 0.003, input: 1000, output: 300, cached: 8000 });
    // Who did the work, and what it used, is in the log and not in what the judge is given.
    assert.equal(JSON.stringify(pendingDecision(run)).includes(identity.harness), false);
    assert.equal(JSON.stringify(pendingDecision(run)).includes('"usage"') || JSON.stringify(pendingDecision(run)).includes('"cached"'), false);
  });

  test(`${name} is given the task, the changes and the form of the answer`, async () => {
    const { candidate, base, record } = await review(harness);

    const { prompt } = record();
    assert.match(prompt, /^Review the changes of the candidate against the base and report what you find\./);
    assert.match(prompt, /\+new/);
    assert.match(prompt, /"findings"/);
    assert.equal(prompt.includes(`"candidate": "${candidate}"`) && prompt.includes(`"base": "${base}"`), true);
  });

  test(`${name} reads the committed candidate in a directory of its own, not the working tree`, async () => {
    const made = scene(broken, { checks: [] });
    made.repository.write('value.txt', 'ok\n');
    made.repository.write('untracked.txt', 'not committed\n');
    const record = behave('ok');

    await made.steps(readsCandidate(made.repository.directory, harness));

    assert.equal(record().value, 'broken\n');
    assert.equal(record().files.includes('untracked.txt'), false);
    assert.equal(record().files.includes('check.mjs'), true);
  });

  test(`${name} fails the task when it changes or adds a file it was only allowed to read`, async () => {
    for (const behavior of ['writes', 'adds']) {
      const { file, run } = await review(harness, behavior, broken, { attempts: 1, checks: [] });

      assert.equal(run.snapshot().value, 'stopped');
      const { usage: _, ...failed } = (eventsIn(file)[3] ?? {}) as Record<string, unknown>;
      assert.deepEqual(failed, {
        type: 'task.failed',
        worker: identity,
        reportedModels: name === 'Claude Code' ? USED : null,
        role: 'reviewer',
        reason: 'worker-failed',
        issues: ['The worker changed files in a task that only let it read'],
      });
    }
  });

  test(`${name} that crashes, reports an error or answers without JSON has failed the task`, async () => {
    for (const [behavior, issue] of [
      ['crashes', /could not reach its model/],
      ['refuses', /Ran out of turns|No credit left/],
    ] as const) {
      const { file, run } = await review(harness, behavior, feature, { attempts: 1 });

      assert.equal(run.snapshot().value, 'stopped');
      assert.equal(eventsIn(file)[3]?.reason, 'worker-failed');
      assert.match(String((eventsIn(file)[3]?.issues as string[])[0]), issue);
    }
  });

  test(`${name} is stopped when the review takes longer than the policy allows`, async () => {
    const started = Date.now();
    const { file, run } = await review(harness, 'slow', feature, { attempts: 1, reviewTimeoutMs: 500 });

    assert.equal(run.snapshot().value, 'stopped');
    assert.deepEqual(eventsIn(file)[3]?.issues, ['The worker did not answer within 500 ms']);
    assert.equal(Date.now() - started < 30_000, true);
  });
}

test('the candidate is exported with the bytes of its commit, whatever line endings the machine is set to', async () => {
  // As on a Windows machine whose Git converts line endings on checkout.
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true' });
  try {
    const { file, record, run } = await review(claude(), 'ok', broken, { checks: [passingWhenBroken] });

    assert.equal(record().value, 'broken\n');
    assert.equal(run.snapshot().value, 'deciding');
    assert.equal(eventsIn(file)[3]?.type, 'review.returned');
  } finally {
    for (const name of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[name];
  }
});

test('Claude Code is started with only the tools that read, and with nothing of the user\'s own configuration', async () => {
  const { record } = await review(claude({ model: 'claude-sonnet-5-6', effort: 'medium' }));

  const { args } = record();
  const after = (flag: string) => args[args.indexOf(flag) + 1];
  assert.equal(after('--tools'), 'Read,Grep,Glob');
  assert.equal(after('--permission-mode'), 'dontAsk');
  assert.equal(after('--setting-sources'), '');
  assert.equal(after('--model'), 'claude-sonnet-5-6');
  assert.equal(after('--effort'), 'medium');
  assert.equal(after('--output-format'), 'json');
  assert.equal(args.includes('--strict-mcp-config') && args.includes('--no-session-persistence') && args.includes('--print'), true);
  const form = JSON.parse(after('--json-schema') ?? '{}');
  assert.deepEqual(Object.keys(form.properties), ['summary', 'findings', 'suggestions']);
  // Claude Code refuses a schema that names its dialect.
  assert.equal('$schema' in form, false);
  assert.equal(args.includes('--dangerously-skip-permissions'), false);
});

test('Claude Code that answers in text is read for the JSON object in it', async () => {
  const { run } = await review(claude(), 'text');

  assert.equal(run.snapshot().value, 'deciding');
});

test('OpenCode is started with an agent that is denied everything but reading, defined beside the candidate', async () => {
  const { record } = await review(opencode());

  const { args, configuration, files } = record();
  assert.deepEqual(args, ['run', '--standalone', '--archived', '--format', 'json', '--agent', 'automa-read', '--model', 'openrouter/z-ai/glm-5.3']);
  assert.deepEqual(configuration?.agents['automa-read']?.permissions, [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'read', resource: '*', effect: 'allow' },
    { action: 'glob', resource: '*', effect: 'allow' },
    { action: 'grep', resource: '*', effect: 'allow' },
  ]);
  assert.equal(files.includes('opencode.json'), false);
});

test('OpenCode is told not to read the configuration of the directory it runs in, so a candidate cannot widen the agent', async () => {
  const made = scene((repository) => {
    feature(repository);
    // As a candidate would, to give the reviewing agent every permission.
    repository.write('opencode.json', JSON.stringify({ agents: { 'automa-read': { permissions: [{ action: '*', resource: '*', effect: 'allow' }] } } }));
  });
  const record = behave('ok');

  await made.steps(readsCandidate(made.repository.directory, opencode()));

  const { environment, files } = record();
  assert.equal(environment.disable, '1');
  assert.match(environment.config ?? '', /opencode\.json$/);
  // The file the agents come from is the runtime's, beside the directory, and not the candidate's in it.
  assert.equal(files.includes('opencode.json'), true);
  assert.equal(dirname(environment.config ?? '') === process.cwd(), false);
});

test('OpenCode that answers without a JSON object has failed the task', async () => {
  const { file, run } = await review(opencode(), 'text', feature, { attempts: 1 });

  assert.equal(run.snapshot().value, 'stopped');
  assert.deepEqual(eventsIn(file)[3]?.issues, ['The answer holds no JSON object']);
});

test('the harness can be replaced without a change to the flow, the policy or the record of the run', async () => {
  const first = await review(claude());
  const second = await review(opencode());

  const shape = (file: string) => eventsIn(file).map(({ type }) => type);
  assert.deepEqual(shape(first.file), shape(second.file));
  assert.deepEqual(typesIn(first.file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned']);
  assert.deepEqual(first.run.decisions().map((decision) => decision.to), second.run.decisions().map((decision) => decision.to));
});

test('a task that lets a worker do more than read is refused by a worker that only reads', async () => {
  const worker = readsCandidate('.', claude());
  const task = { role: 'implementer', objective: 'Fix it', inputs: { candidate: 'abc', base: 'def' }, permissions: ['read', 'write'], binding: {}, timeoutMs: 1000, result: 'x', form: null };

  await assert.rejects(async () => worker(task, { signal: new AbortController().signal }), /only reads, and the task gives the permissions \["read","write"\]/);
});

test('the JSON object is found in an answer with text or a code fence around it', () => {
  assert.deepEqual(jsonIn('```json\n{"a": {"b": 1}}\n```'), { a: { b: 1 } });
  assert.deepEqual(jsonIn('Here: {"a": 1} Done.'), { a: 1 });
  assert.throws(() => jsonIn('nothing here'), /holds no JSON object/);
  assert.throws(() => jsonIn('{ not json }'), /holds no valid JSON object/);
});

test('SUGGEST-012: a reviewer is given the suggestions made before, and an answer that repeats one nobody made has failed', async () => {
  const made = scene(feature, { attempts: 1 });
  const before = made.rerun();
  await before.steps((task) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], suggestions: [{ title: 'Name the spec', text: 'It was missing.', repeats: [] }] }));
  const known = `${before.run.id.slice(0, 8)}:3.1`;
  const record = behave('ok');

  await made.steps(readsCandidate(made.repository.directory, claude()));

  const { prompt } = record();
  assert.match(prompt, /The suggestions made before, with how often each was made and what was decided\./);
  assert.equal(prompt.includes(`"name": "${known}"`) && prompt.includes('"title": "Name the spec"') && prompt.includes('"made": 1') && prompt.includes('"decided": "not decided"'), true);

  const other = made.rerun();
  behave('repeats-unknown');
  await other.steps(readsCandidate(made.repository.directory, claude()));
  const failed = eventsIn(`${made.repository.directory}/.automa/runs/${other.run.id}.jsonl`)[3];
  assert.deepEqual(failed?.issues, ['The answer says that a suggestion repeats "abcdef12:3.1", which no earlier suggestion is named']);
});

// A task that lets a worker write, through each adapter.
for (const [name, harness] of [['Claude Code', claude()], ['OpenCode', opencode()]] as const) {
  test(`WRITE-018: ${name} is asked which files shall be removed, is given tools that change files and none that removes one or runs a command, and the runtime commits what it changed`, async () => {
    const repository = newRepository(null);
    const from = repository.git('rev-parse', 'HEAD');
    const record = behave('edits');
    const task = {
      role: 'implementer', objective: 'Make value.txt say fixed.', inputs: { from, branch: 'automa/trial', title: 'Fix the value', protected: [] },
      permissions: ['read', 'write'], binding: {}, timeoutMs: 30_000, result: 'work.returned', form: { type: 'object', properties: { summary: {} } },
    };
    let used: unknown = null;

    const result = (await writesChange(repository.directory, harness)(task, { signal: new AbortController().signal, report: (usage) => (used = usage) })) as { commit: string; files: string[] };

    assert.deepEqual(result.files, ['value.txt']);
    assert.equal(repository.git('show', `${result.commit}:value.txt`), 'fixed');
    assert.equal(repository.git('rev-parse', 'automa/trial'), result.commit);
    assert.notEqual(used, null);
    const { args, configuration, prompt } = record();
    assert.match(prompt, /You may read and change them, and add files\. You may not run commands or use the network\./);
    assert.match(prompt, /give its path from the root of the files under remove in your answer\. The runtime removes these files/);
    if (name === 'Claude Code') {
      const after = (flag: string) => args[args.indexOf(flag) + 1];
      assert.equal(after('--tools'), 'Read,Grep,Glob,Edit,Write');
      assert.equal(after('--permission-mode'), 'acceptEdits');
      assert.equal(args.includes('--dangerously-skip-permissions') || args.join(' ').includes('Bash'), false);
    } else {
      assert.equal(args[args.indexOf('--agent') + 1], 'automa-write');
      assert.deepEqual(configuration?.agents['automa-write']?.permissions, [
        { action: '*', resource: '*', effect: 'deny' },
        { action: 'read', resource: '*', effect: 'allow' },
        { action: 'glob', resource: '*', effect: 'allow' },
        { action: 'grep', resource: '*', effect: 'allow' },
        { action: 'edit', resource: '*', effect: 'allow' },
      ]);
    }
  });
}

test('a harness that reports nothing leaves no record of what the task used, and Claude Code without a model is recorded without one', async () => {
  const { file } = await review(claude({ effort: 'medium' }), 'text');

  const returned = eventsIn(file)[3] ?? { type: '' };
  assert.equal(returned.type, 'review.returned');
  assert.equal('usage' in returned, false);
  assert.deepEqual(returned.worker, { name: 'claude-code', harness: 'claude-code', model: null });
});
