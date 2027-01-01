// The environment of the checks: a command on a candidate is given the common
// variables and those the policy names. The workers are simulated; the commands
// are real, and each writes down the environment it was given.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { policy as changeFlowPolicy } from '../src/flows/change.ts';
import { policy as prReviewPolicy } from '../src/flows/pr-review.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import { environmentFor } from '../src/runtime/environment.ts';
import { ada, changePolicy, changeScene, fine, plan } from './helpers/change-scene.ts';
import { defaultPolicy } from './helpers/repository.ts';
import { feature, scene } from './helpers/scene.ts';

/** The common variables, as the spec lists them. Beside these, every name that begins with LC_ is common. */
const COMMON = (
  'PATH HOME USER LOGNAME SHELL TZ LANG LANGUAGE TMPDIR TEMP TMP PATHEXT SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC OS ' +
  'USERPROFILE HOMEDRIVE HOMEPATH USERNAME USERDOMAIN LOGONSERVER APPDATA LOCALAPPDATA PROGRAMDATA ALLUSERSPROFILE ' +
  'PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 COMMONPROGRAMFILES COMMONPROGRAMFILES(X86) COMMONPROGRAMW6432 ' +
  'PROCESSOR_ARCHITECTURE NUMBER_OF_PROCESSORS'
).split(' ');

/** What a shell or the system adds to the environment of a process it starts. */
const ADDED_BY_THE_SYSTEM = ['PWD', 'OLDPWD', 'SHLVL', '_', 'PROMPT', '__CF_USER_TEXT_ENCODING'];

const fold = (name: string) => (process.platform === 'win32' ? name.toUpperCase() : name);
const isCommon = (name: string) => COMMON.includes(fold(name)) || fold(name).startsWith('LC_');

/** Sets variables of the runtime for one test. */
function holding(t: TestContext, variables: Record<string, string>) {
  const before = Object.keys(variables).map((name) => [name, process.env[name]] as const);
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

type Dump = { label: string; env: Record<string, string> };

/** A script that writes down the environment it was given, under the label in its argument. */
function dumping() {
  const file = join(mkdtempSync(join(tmpdir(), 'automa-env-')), 'seen.jsonl').replaceAll('\\', '/');
  const script = `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(file)}, JSON.stringify({ label: process.argv[2], env: { ...process.env } }) + '\\n');
`;
  const seen = (): Dump[] => readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  return { script, seen };
}

/** Holds what a command was given to the common variables, the named ones and those the runtime sets for it. */
function assertGiven({ label, env }: Dump, named: string[], set: string[] = []) {
  const given = new Map(Object.entries(env).map(([name, value]) => [fold(name), value]));
  for (const [name, value] of Object.entries(process.env)) {
    if ((isCommon(name) || named.map(fold).includes(fold(name))) && !set.includes(fold(name))) {
      assert.equal(given.get(fold(name)), value, `${label}: ${name}`);
    }
  }
  const others = [...given.keys()].filter((name) => !isCommon(name) && ![...named, ...set, ...ADDED_BY_THE_SYSTEM].map(fold).includes(name));
  assert.deepEqual(others, [], label);
}

const check = (run: string) => ({ name: 'env', run, timeoutMs: 30_000 });

test('ENVIRONMENT-001: a check of the PR review flow is given the common variables and the named ones, and no other', async (t) => {
  holding(t, { AUTOMA_CHECK_NAMED: 'named', AUTOMA_CHECK_SECRET: 'secret', LC_AUTOMA: 'common', NODE_V8_COVERAGE: mkdtempSync(join(tmpdir(), 'automa-coverage-')) });
  const dump = dumping();
  const named = ['AUTOMA_CHECK_NAMED'];
  const made = scene((repository) => repository.write('dump.mjs', dump.script), { checks: [check('node dump.mjs check')], environment: named });

  await made.steps();

  assert.equal(made.run.snapshot().value, 'deciding');
  const [given] = dump.seen();
  assertGiven(given!, named);
  assert.equal(given!.env.AUTOMA_CHECK_NAMED, 'named');
  assert.equal(given!.env.AUTOMA_CHECK_SECRET, undefined);
  assert.equal(given!.env.NODE_V8_COVERAGE, undefined);
});

const REPORT = { form: 'junit' as const, path: 'report.xml' };
const REPORTERS = `'--test-reporter=junit', '--test-reporter-destination=report.xml'`;
const ALL = `import { spawnSync } from 'node:child_process';
process.exitCode = spawnSync(process.execPath, ['--test', ${REPORTERS}, 'test/*.test.mjs'], { stdio: 'inherit' }).status ?? 1;
`;
const ONE = `import { spawnSync } from 'node:child_process';
process.exitCode = spawnSync(process.execPath, ['--test', ${REPORTERS}, process.env.AUTOMA_TEST_FILE], { stdio: 'inherit' }).status ?? 1;
`;

test('ENVIRONMENT-001: the checks of the change flow and the commands of the controlled faults are given the same, with what the runtime sets for the faults', async (t) => {
  holding(t, { AUTOMA_CHECK_NAMED: 'named', AUTOMA_CHECK_SECRET: 'secret', AUTOMA_TEST_FILE: 'of the runtime', AUTOMA_TEST_NAME: 'of the runtime' });
  const dump = dumping();
  // The variables the runtime sets are common or named here as well.
  const named = ['AUTOMA_CHECK_NAMED', 'AUTOMA_TEST_FILE', 'AUTOMA_TEST_NAME'];
  const made = changeScene({
    policy: {
      environment: named,
      checks: [{ name: 'tests', run: 'node dump.mjs check && node all.mjs', timeoutMs: 60_000, report: REPORT }],
      faults: { prepare: 'node dump.mjs prepare', run: 'node dump.mjs run && node one.mjs', files: ['*.mjs'], runTimeoutMs: 30_000, timeoutMs: 300_000, faultsPerTest: 10 },
    },
    files: { 'dump.mjs': dump.script, 'all.mjs': ALL, 'one.mjs': ONE, 'test/export.test.mjs': "import { test } from 'node:test';\ntest('EXPORT-001: every invoice', () => {});\n" },
  });
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));

  await made.steps({
    implementer: [
      (put) => {
        put('export.mjs', 'export function isEmpty(month) {\n  return month.length === 0;\n}\n');
        put('test/empty-month.test.mjs', "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { isEmpty } from '../export.mjs';\ntest('EXPORT-002: an empty month is empty', () => { assert.equal(isEmpty([]), true); });\n");
      },
    ],
    reviewer: [fine],
  });

  assert.equal(made.run.snapshot().value, 'integrated');
  const seen = dump.seen();
  assert.deepEqual([...new Set(seen.map(({ label }) => label))], ['check', 'prepare', 'run']);
  // The runtime asks for coverage of the run without a fault, which comes first, and of no other.
  const [alone, ...faulted] = seen.filter(({ label }) => label === 'run');
  assert.match(basename(alone!.env.NODE_V8_COVERAGE ?? ''), /^coverage-/);
  assert.ok(faulted.length > 0);
  for (const { env } of faulted) assert.equal(env.NODE_V8_COVERAGE, undefined);
  for (const given of seen) {
    const temporary = given.label === 'check' ? [] : ['TMPDIR', 'TEMP', 'TMP'];
    const ofTest = given.label === 'run' ? ['AUTOMA_TEST_FILE', 'AUTOMA_TEST_NAME'] : [];
    const coverage = given === alone ? ['NODE_V8_COVERAGE'] : [];
    assertGiven(given, named, [...temporary, ...ofTest, ...coverage]);
    assert.equal(given.env.AUTOMA_CHECK_SECRET, undefined);
    for (const name of temporary) assert.equal(basename(given.env[name]!), 'tmp', `${given.label}: ${name}`);
    if (given.label === 'run') {
      assert.equal(given.env.AUTOMA_TEST_FILE, 'test/empty-month.test.mjs');
      assert.equal(given.env.AUTOMA_TEST_NAME, 'EXPORT-002: an empty month is empty');
    }
  }
});

test('ENVIRONMENT-002: the common variables are one fixed list, and only Windows matches a name in any case', () => {
  const names = ['NAMED'];
  const common = [...COMMON, 'LC_ALL', 'LC_ANYTHING'];
  const own = Object.fromEntries([...common, ...names, 'LC', 'XLC_ALL', 'PATHS', 'CI', 'HTTPS_PROXY', 'NODE_OPTIONS', 'GITHUB_TOKEN'].map((name) => [name, `value of ${name}`]));

  for (const platform of ['linux', 'darwin', 'win32'] as const) {
    assert.deepEqual(Object.keys(environmentFor(own, names, platform)), [...common, ...names], platform);
  }

  const otherCase = { Path: 'a', ComSpec: 'b', lc_all: 'c', Named: 'd', Secret: 'e' };
  assert.deepEqual(environmentFor(otherCase, names, 'win32'), { Path: 'a', ComSpec: 'b', lc_all: 'c', Named: 'd' });
  assert.deepEqual(environmentFor(otherCase, names, 'linux'), {});
  assert.deepEqual(environmentFor(otherCase, ['Named'], 'linux'), { Named: 'd' });
});

test('ENVIRONMENT-003: a policy of either flow names variables or leaves the setting out, and one with a value beside a name runs nothing', async () => {
  for (const [policy, chosen] of [[prReviewPolicy, defaultPolicy], [changeFlowPolicy, changePolicy]] as const) {
    const parsed = (environment?: unknown) => policy.safeParse(environment === undefined ? chosen : { ...chosen, environment });
    assert.equal(parsed().success, true);
    assert.equal(parsed().data?.environment, undefined);
    assert.equal(parsed([]).success, true);
    assert.deepEqual(parsed(['CI', 'DATABASE_URL']).data?.environment, ['CI', 'DATABASE_URL']);
    for (const name of ['', '=', 'CI=1', 'CI\0']) assert.equal(parsed(['CI', name]).success, false, JSON.stringify(name));
  }
  assert.deepEqual(environmentFor({ CI: '1' }, undefined, 'linux'), {});

  const reviewed = scene(feature, { environment: ['CI=1'] });
  await assert.rejects(reviewed.steps(), /returned an event that was refused/);
  const changed = changeScene({ policy: { environment: ['CI=1'] } });
  await assert.rejects(changed.steps(), /returned an event that was refused/);
});

test('ENVIRONMENT-004: a named variable that the runtime does not have is left out, and the check ends as its command does', async () => {
  delete process.env.AUTOMA_CHECK_ABSENT;
  process.env.AUTOMA_CHECK_PRESENT = 'here';
  const named = ['AUTOMA_CHECK_ABSENT', 'AUTOMA_CHECK_PRESENT'];
  const dump = dumping();
  const without = scene((repository) => repository.write('dump.mjs', dump.script), { checks: [check('node dump.mjs check')], environment: named });

  await without.steps();

  const { env } = dump.seen()[0]!;
  assert.equal(Object.hasOwn(env, 'AUTOMA_CHECK_ABSENT'), false);
  // Only the one the runtime does not have is left out: a named one it has and the common ones are still there.
  assert.equal(env.AUTOMA_CHECK_PRESENT, 'here');
  assert.ok(Object.keys(env).some((name) => name.toUpperCase() === 'PATH'), 'the common variables are given');
  delete process.env.AUTOMA_CHECK_PRESENT;
  assert.equal(without.run.snapshot().value, 'deciding');
  assert.deepEqual(pendingDecision(without.run)?.risks, []);

  // A check that needs the variable fails as any check does.
  const needing = scene((repository) => repository.write('need.mjs', 'process.exitCode = process.env.AUTOMA_CHECK_ABSENT === undefined ? 1 : 0;\n'), { checks: [check('node need.mjs')], environment: named });
  await needing.steps();
  assert.equal(needing.run.snapshot().value, 'rejected');
});
