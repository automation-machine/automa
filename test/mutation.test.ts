// Controlled faults: the tests a change creates or alters are run against small
// faults in the code it touched. The workers are simulated. The commands are
// real, and the tests of the scenes run under the installed Node.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { policy } from '../src/flows/change.ts';
import { flows } from '../src/flows/index.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { createdTests, possibleFaults, tryFaults } from '../src/runtime/mutation.ts';
import { ada, changePolicy, changeScene, faulty, fine, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { eventsIn, typesIn } from './helpers/scene.ts';

const REPORT = { form: 'junit' as const, path: 'report.xml' };
const REPORTERS = `'--test-reporter=junit', '--test-reporter-destination=report.xml'`;

/** Runs every test of the project, as its check does. */
const ALL = `import { spawnSync } from 'node:child_process';
process.exitCode = spawnSync(process.execPath, ['--test', ${REPORTERS}, 'test/*.test.mjs'], { stdio: 'inherit' }).status ?? 1;
`;

/** Runs the one test the environment names. */
const ONE = `import { spawnSync } from 'node:child_process';
const name = process.env.AUTOMA_TEST_NAME.replace(/[\\\\^$.*+?()[\\]{}|]/g, '\\\\$&');
process.exitCode = spawnSync(process.execPath, ['--test', ${REPORTERS}, '--test-name-pattern=^' + name + '$', process.env.AUTOMA_TEST_FILE], { stdio: 'inherit' }).status ?? 1;
`;

const SETTING = { run: 'node one.mjs', files: ['*.mjs'], runTimeoutMs: 30_000, timeoutMs: 300_000, faultsPerTest: 10 };

const testFile = (body: string, imports = 'isEmpty') => `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ${imports} } from '../export.mjs';
${body}
`;

const CODE = `export function isEmpty(month) {
  return month.length === 0;
}
`;
const STRONG = `test('EXPORT-002: an empty month is empty', () => { assert.equal(isEmpty([]), true); });`;
/** A test that only calls the code. */
const WEAK = `test('EXPORT-002: an empty month is empty', () => { isEmpty([]); });`;

const workOf =
  (tests: string, code = CODE, imports?: string): Edit =>
  (put) => {
    put('export.mjs', code);
    put('test/empty-month.test.mjs', testFile(tests, imports));
  };

/**
 * A runner that a check starts would otherwise report to the runner of these tests and write no report of its own.
 * The other two are set when a test of this file is itself run alone against faults, and the scenes must not see them.
 */
function ownEnvironment() {
  delete process.env.NODE_TEST_CONTEXT;
  delete process.env.AUTOMA_TEST_FILE;
  delete process.env.AUTOMA_TEST_NAME;
}

function scene(over: Record<string, unknown> = {}, setting: Record<string, unknown> | null = {}) {
  ownEnvironment();
  return changeScene({
    policy: {
      checks: [{ name: 'tests', run: 'node all.mjs', timeoutMs: 60_000, report: REPORT }],
      ...(setting === null ? {} : { faults: { ...SETTING, ...setting } }),
      ...over,
    },
    files: { 'all.mjs': ALL, 'one.mjs': ONE, 'test/export.test.mjs': "import { test } from 'node:test';\ntest('EXPORT-001: every invoice', () => {});\n" },
  });
}

type Scene = ReturnType<typeof scene>;

async function approved(made: Scene) {
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));
}

const faultEvents = (made: Scene) => eventsIn(made.file).filter((event) => event.type === 'faults.finished') as any[];
const reviewTasks = (made: Scene) => made.tasks.filter((task) => task.role === 'reviewer');
const implementerTasks = (made: Scene) => made.tasks.filter((task) => task.role === 'implementer');

/** A repository with a base and a candidate on top of it. */
function commits(base: Record<string, string>, candidate: Record<string, string>) {
  ownEnvironment();
  const repository = newRepository(null);
  const commit = (files: Record<string, string>, message: string) => {
    for (const [path, text] of Object.entries(files)) repository.write(path, text);
    return repository.commit(message);
  };
  const from = commit({ 'one.mjs': ONE, ...base }, 'Files of the base');
  return { repository, base: from, candidate: commit(candidate, 'The change') };
}

/** Takes the step itself on two commits. */
async function tried({ repository, base, candidate }: ReturnType<typeof commits>, setting: Record<string, unknown> = {}, changed: string[] = []) {
  const params = { base, candidate, tests: ['test/**'], testBasis: [], changed, setting: { ...SETTING, ...setting }, report: REPORT };
  const event = (await tryFaults(repository.directory)(params, {} as never)) as any;
  return event.tests as any[];
}

const byName = (tests: any[]) => Object.fromEntries(tests.map((each) => [each.name, each]));
const worktrees = (repository: Repository) => repository.git('worktree', 'list').split('\n').length;

test('MUTATION-001: a policy turns controlled faults on with a command, files and limits, may except files, and needs a test report', async () => {
  const reporting = { name: 'tests', run: 'node all.mjs', timeoutMs: 30_000, report: REPORT };
  const valid = (faults: unknown, checks: unknown[] = [reporting]) => policy.safeParse({ ...changePolicy, checks, faults }).success;

  assert.equal(valid(SETTING), true);
  assert.equal(valid({ ...SETTING, prepare: 'npm ci' }), true);
  assert.equal(valid({ ...SETTING, except: ['io.mjs'] }), true);
  assert.equal(valid({ ...SETTING, except: [] }), true);
  assert.equal(valid({ ...SETTING, except: 'io.mjs' }), false);
  assert.equal(valid({ ...SETTING, except: [''] }), false);
  for (const missing of ['run', 'files', 'runTimeoutMs', 'timeoutMs', 'faultsPerTest']) {
    assert.equal(valid({ ...SETTING, [missing]: undefined }), false, missing);
  }
  assert.equal(valid({ ...SETTING, files: [] }), false);
  for (const number of ['runTimeoutMs', 'timeoutMs', 'faultsPerTest']) {
    assert.equal(valid({ ...SETTING, [number]: 0 }), false, number);
    assert.equal(valid({ ...SETTING, [number]: 1.5 }), false, number);
  }
  assert.equal(valid(SETTING, changePolicy.checks), false);

  const refused = scene({ checks: changePolicy.checks });
  await assert.rejects(refused.steps(), /returned an event that was refused/);
});

test('MUTATION-002: the created and altered tests follow from the two commits', () => {
  const head = "import { describe, it, test } from 'node:test';\n";
  const made = commits(
    {
      'test/a.test.mjs': `${head}test('unchanged', () => {});\ntest('altered', () => { 1; });\ntest('moved', () => {});\n`,
      'test/c.test.ts': `${head}describe('group', () => { it('typed', () => { const n: number = 1; }); });\n`,
    },
    {
      'test/a.test.mjs': `${head}test('unchanged', () => {});\ntest('altered', () => { 2; });\ntest('new', async (t) => { await t.test('inside', () => {}); test('nested', () => {}); });\n// test('in a comment', () => {});\nconst text = "test('in a string', () => {})";\n/x/.test('no test');\n`,
      'test/b.test.mjs': `${head}test('moved', () => {});\ndescribe('other group', () => { test('unchanged', () => {}); });\nfor (const n of [1]) test(\`computed \${n}\`, () => {});\n`,
      'test/c.test.ts': `${head}describe('group', () => { it('typed', () => { const n: number = 1; }); it.skip('added', () => {}); });\n`,
      'test/d.py': 'def test_it(): pass\n',
    },
  );
  const found = () => createdTests(made.repository.directory, made.base, made.candidate, ['test/**']).map(({ file, names, computed }) => [file, names.join(' > '), computed]);

  assert.deepEqual(found(), [
    ['test/a.test.mjs', 'altered', false],
    ['test/a.test.mjs', 'new', false],
    ['test/b.test.mjs', 'other group > unchanged', false],
    ['test/b.test.mjs', '`computed ${n}`', true],
    ['test/c.test.ts', 'group > added', false],
  ]);
  assert.deepEqual(found(), found());
});

test('MUTATION-003: the possible faults are of five kinds, inside functions, on changed lines, in the files allowed', () => {
  const made = commits(
    { 'src/a.mjs': 'export function old(a) {\n  return a == 1;\n}\n' },
    {
      'src/a.mjs': `export function old(a) {
  return a == 1;
}
const top = 1 > 0;
export function f(a, b) {
  const text = 'a > b && true';
  // a < b || false
  const pattern = /a>b&&true/;
  if (a >= b) return;
  const both = a && b || true;
  return a != b;
}
export const g = (a) => a < 2;
`,
      'src/b.ts': 'export function typed(a: Array<string>): Map<string, true> | false {\n  const set: Set<number> = new Set<number>();\n  return a.length <= set.size ? false : new Map<string, true>();\n}\n',
      'other/c.mjs': 'export function c() { return true; }\n',
      'test/a.test.mjs': 'export function t() { return true; }\n',
      'src/basis.mjs': 'export function t() { return true; }\n',
    },
  );
  const patterns = { files: ['src/**', 'test/**'], tests: ['test/**'], testBasis: ['src/basis.mjs'] };
  const list = () => possibleFaults(made.repository.directory, made.base, made.candidate, patterns).map(({ file, line, after }) => `${file}:${line} ${after}`);

  assert.deepEqual(list(), [
    'src/a.mjs:9 if (!(a >= b)) return;',
    'src/a.mjs:9 if (a < b) return;',
    'src/a.mjs:10 const both = a || b || true;',
    'src/a.mjs:10 const both = a && b && true;',
    'src/a.mjs:10 const both = a && b || false;',
    'src/a.mjs:11 return;',
    'src/a.mjs:11 return a == b;',
    'src/a.mjs:13 export const g = (a) => a >= 2;',
    'src/b.ts:3 return;',
    'src/b.ts:3 return a.length > set.size ? false : new Map<string, true>();',
    'src/b.ts:3 return a.length <= set.size ? true : new Map<string, true>();',
  ]);
  assert.deepEqual(list(), list());
});

test('MUTATION-003: a file that the policy both allows and excepts is given no fault', async () => {
  const code = (name: string) => `export function ${name}() {\n  return true;\n}\n`;
  const made = commits(
    {},
    {
      'src/a.mjs': code('a'),
      'src/b.mjs': code('b'),
      'src/io/c.mjs': code('c'),
      'test/a.test.mjs': "import { test } from 'node:test';\nimport { b } from '../src/b.mjs';\ntest('b', () => { b(); });\n",
    },
  );
  const patterns = { files: ['src/**'], except: ['src/b.mjs', 'src/io/**'], tests: ['test/**'], testBasis: [] };

  const faults = possibleFaults(made.repository.directory, made.base, made.candidate, patterns);
  assert.deepEqual([...new Set(faults.map(({ file }) => file))], ['src/a.mjs']);

  // The step goes by the same files.
  const [result] = await tried(made, { files: patterns.files, except: patterns.except });
  assert.deepEqual([result.reason, result.leftOut, result.faults], ['files-left-out', ['src/b.mjs'], []]);
});

test('MUTATION-003: the changed lines do not depend on how Git is set up to show a difference', () => {
  const code = (first: number, last: number) => `export function f(a) {\n  const x = a > ${first};\n  const y = a > 2;\n  const z = a > ${last};\n  return [x, y, z];\n}\n`;
  const made = commits({ 'src/a.mjs': code(1, 3) }, { 'src/a.mjs': code(10, 30) });
  // With this setting Git joins the two changes and shows the line between them as part of one.
  made.repository.git('config', 'diff.interHunkContext', '5');

  const faults = possibleFaults(made.repository.directory, made.base, made.candidate, { files: ['src/**'], tests: [], testBasis: [] });

  assert.deepEqual(faults.map(({ line, after }) => `${line} ${after}`), ['2 const x = a <= 10;', '4 const z = a <= 30;']);
});

test('MUTATION-003: a return whose value ends in a type returns nothing, and the type goes with the value', () => {
  const code = `type T = number;
export function f(x: any) {
  if (x === 1) return x as T;
  if (x === 2) return x as const;
  if (x === 3) return x satisfies T;
  if (x === 4) return x!;
  if (x === 5) return x[0]! as unknown as T; // kept
  return x as {
    a: T;
  }
}
export function g(x: T) {
  return x
  type U = T;
}
`;
  const made = commits({}, { 'src/typed.ts': code });
  const faults = possibleFaults(made.repository.directory, made.base, made.candidate, { files: ['src/**'], tests: [], testBasis: [] });

  assert.deepEqual(
    faults.filter((fault) => fault.replacement === 'return').map(({ line, after }) => `${line} ${after}`),
    ['3 if (x === 1) return;', '4 if (x === 2) return;', '5 if (x === 3) return;', '6 if (x === 4) return;', '7 if (x === 5) return; // kept', '8 return', '13 return'],
  );
  // Every fault leaves code that still parses.
  for (const { start, end, replacement, after } of faults) {
    assert.doesNotThrow(() => stripTypeScriptTypes(code.slice(0, start) + replacement + code.slice(end)), after);
  }
});

test('MUTATION-003: a fault in a typed return of a TypeScript file runs and returns nothing', async () => {
  const made = commits(
    {},
    {
      'export.ts': 'export function first(list: number[]): number {\n  return list[0]!;\n}\n',
      'test/a.test.mjs': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { first } from '../export.ts';\ntest('first', () => { assert.equal(first([1]), 1); });\n",
    },
  );

  const [result] = await tried(made, { files: ['*.ts'] });

  assert.deepEqual(result.faults.map((fault: any) => [fault.after, fault.ended]), [['return;', 'assertion']]);
  assert.equal(result.outcome, 'shown');
});

test('MUTATION-004: the faults are made in a checkout of their own, which is removed, also after a failure or a time-out', async () => {
  const seen = mkdtempSync(join(tmpdir(), 'automa-seen-'));
  const where = join(seen, 'where.txt').replaceAll('\\', '/');
  const record = `import { appendFileSync } from 'node:fs';\nappendFileSync(${JSON.stringify(where)}, process.cwd() + '\\n');\n`;
  const made = commits({ 'record.mjs': record }, { 'export.mjs': CODE, 'test/a.test.mjs': testFile(STRONG) });
  const state = () => [made.repository.git('show-ref'), made.repository.git('status', '--porcelain'), made.repository.git('ls-files', '--stage'), worktrees(made.repository)];
  const before = state();

  for (const setting of [
    {},
    { prepare: 'node -e "process.exit(1)"' },
    { run: 'node record.mjs && node -e "setTimeout(() => {}, 60000)"', runTimeoutMs: 5000 },
    { run: 'node no-such-file.mjs' },
  ]) {
    await tried(made, setting);
    assert.deepEqual(state(), before);
  }
  for (const path of readFileSync(where, 'utf8').trim().split('\n')) assert.equal(existsSync(path), false, path);

  // The checkout of the step is not the one the checks ran in.
  const own = scene({ checks: [{ name: 'tests', run: `node all.mjs && node -e "require('fs').writeFileSync(${JSON.stringify(where).replaceAll('"', "'")}, process.cwd() + '\\n')"`, timeoutMs: 60_000, report: REPORT }] }, { run: `node -e "require('fs').appendFileSync(${JSON.stringify(where).replaceAll('"', "'")}, process.cwd() + '\\n')" && node one.mjs` });
  await approved(own);
  await own.steps({ implementer: [workOf(STRONG)], reviewer: [fine] });
  const [checked, ...faulted] = readFileSync(where, 'utf8').trim().split('\n');
  assert.equal(faulted.length > 0, true);
  assert.equal(faulted.includes(checked!), false);
});

test('MUTATION-005: a test runs alone, first without a fault, then with one fault at a time in the functions it ran', async () => {
  const seen = join(mkdtempSync(join(tmpdir(), 'automa-seen-')), 'runs.jsonl').replaceAll('\\', '/');
  const log = `import { appendFileSync, readFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(seen)}, JSON.stringify({ file: process.env.AUTOMA_TEST_FILE, name: process.env.AUTOMA_TEST_NAME, args: process.argv.slice(2), code: readFileSync('export.mjs', 'utf8') }) + '\\n');
await import('./one.mjs');
`;
  const code = `export function unused(a) {
  return a > 1;
}
export function isEmpty(month) {
  const long = month.length > 9;
  return month.length === 0;
}
`;
  const name = 'an "empty" month; echo pwned > pwned.txt $(exit 1)';
  const made = commits({ 'log.mjs': log }, { 'export.mjs': code, 'test/a.test.mjs': testFile(`test(${JSON.stringify(name)}, () => { assert.equal(isEmpty([]), true); });`) });

  const [result] = await tried(made, { run: 'node log.mjs' });

  const runs = readFileSync(seen, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(runs[0].code, code);
  assert.equal(runs.length, result.faults.length + 1);
  for (const run of runs) assert.deepEqual([run.file, run.name, run.args], ['test/a.test.mjs', name, []]);
  // Each run after the first differs from the code on one line, and never in the function that did not run.
  for (const run of runs.slice(1)) {
    const differing = run.code.split('\n').flatMap((line: string, index: number) => (line === code.split('\n')[index] ? [] : [index + 1]));
    assert.equal(differing.length, 1);
    assert.equal(differing[0] >= 5, true);
  }
  // It stops at the first fault that shows the test.
  assert.equal(result.outcome, 'shown');
  assert.equal(result.faults.at(-1).ended, 'assertion');
  assert.equal(result.faults.filter((fault: any) => fault.ended === 'assertion').length, 1);
});

test('MUTATION-006: only a failed assertion shows a test, and another error, a time-out or no result does not', async () => {
  const code = `export function length(x) {
  if (x === null) return 0;
  return x.length;
}
function ready() {
  return true;
}
if (!ready()) throw new Error('not ready');
export function loaded() {
  return 1 > 0;
}
export function steps(n) {
  let i = 0;
  while (!done(i, n)) i += 1;
  return i;
}
function done(i, n) {
  return i >= n;
}
export function equal(a) {
  return a === 1;
}
`;
  const tests = [
    `test('error', () => { length(null); });`,
    `test('load', () => { loaded(); });`,
    `test('time', () => { steps(3); });`,
    `test('ok', () => { assert.ok(equal(1)); });`,
    `test('rejects', async () => { await assert.rejects(async () => { equal(1); }); });`,
  ].join('\n');
  const made = commits({}, { 'export.mjs': code, 'test/a.test.mjs': testFile(tests, 'length, loaded, steps, equal') });

  const found = byName(await tried(made, { runTimeoutMs: 5000, faultsPerTest: 20 }));
  const endsOf = (name: string) => found[name].faults.map((fault: any) => fault.ended);

  assert.equal(endsOf('error').includes('error'), true);
  assert.equal(endsOf('error').includes('assertion'), false);
  assert.equal(endsOf('load').includes('no-result'), true);
  assert.equal(endsOf('time').includes('timeout'), true);
  assert.equal(found.ok.outcome, 'shown');
  assert.equal(found.ok.faults.at(-1).ended, 'assertion');
  // A test that does not pass alone is not tried.
  assert.equal(found.rejects.reason, 'fails-alone');

  const silent = `import { readFileSync } from 'node:fs';
if (!readFileSync('export.mjs', 'utf8').includes('=== 0')) process.exit(0);
await import('./one.mjs');
`;
  const other = commits({ 'silent.mjs': silent }, { 'export.mjs': CODE, 'test/a.test.mjs': testFile(STRONG) });
  const [result] = await tried(other, { run: 'node silent.mjs' });
  assert.deepEqual(result.faults.map((fault: any) => fault.ended).includes('no-report'), true);
});

test('MUTATION-007: a test that no fault can make fail sends the work back while a failed round is left, and uses one', async () => {
  const two = `${WEAK}\ntest('another that asserts nothing', () => { isEmpty([1]); });`;
  const made = scene({ checkRounds: 2 });
  await approved(made);

  await made.steps({ implementer: [workOf(two), workOf(STRONG)], reviewer: [fine] });

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.equal(faultEvents(made).length, 2);
  assert.equal(reviewTasks(made).length, 1);
  const told = (implementerTasks(made)[1]?.inputs.correct as string[]).join('\n');
  assert.match(told, /"EXPORT-002: an empty month is empty" in test\/empty-month\.test\.mjs:/);
  assert.match(told, /"another that asserts nothing" in test\/empty-month\.test\.mjs:/);
  assert.match(told, /export\.mjs, line 2: `return month\.length === 0;` became `return month\.length !== 0;`/);
  // No review was made of the candidate that was sent back.
  assert.equal(reviewTasks(made)[0]?.inputs.candidate, faultEvents(made)[1].candidate);

  // Each time the work is sent back uses one round, although two tests survive: the third work is at the limit.
  const weak = (month: number) =>
    workOf(`test('EXPORT-002: an empty month is empty', () => { isEmpty([${month}]); });\ntest('another that asserts nothing', () => { isEmpty([${month}]); });`);
  const limited = scene({ checkRounds: 3 });
  await approved(limited);

  await limited.steps({ implementer: [weak(1), weak(2), weak(3)], reviewer: [fine] });

  assert.equal(implementerTasks(limited).length, 3);
  assert.equal(faultEvents(limited).length, 3);
  assert.equal(reviewTasks(limited).length, 1);
  assert.equal(limited.run.snapshot().value, 'accepting');
});

const SURVIVED = (name: string) => `No fault could make the test "${name}" in test/empty-month.test.mjs fail, and no failed round is left. These left it passing: `;
const ON_LINE_2 = 'export.mjs, line 2: `return month.length === 0;` became `return;`; export.mjs, line 2: `return month.length === 0;` became `return month.length !== 0;`.';

test('MUTATION-015: at the limit of failed rounds the reviews follow, and each surviving test is a risk for the judges', async () => {
  const two = `${WEAK}\ntest('another that asserts nothing', () => { isEmpty([1]); });`;
  const made = scene({ checkRounds: 1, acceptance: { mode: 'auto', judges: ['person', 'agent'] } });
  await approved(made);

  await made.steps({ implementer: [workOf(two)], reviewer: [fine] });

  // The run does not stop, and the policy does not accept on its own.
  assert.equal(made.run.snapshot().value, 'accepting');
  assert.equal(implementerTasks(made).length, 1);
  assert.equal(reviewTasks(made).length, 1);
  assert.deepEqual(pendingDecision(made.run)?.risks, [SURVIVED('EXPORT-002: an empty month is empty') + ON_LINE_2, SURVIVED('another that asserts nothing') + ON_LINE_2]);
  assert.deepEqual(pendingDecision(made.run)?.judges, ['person', 'agent']);
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');

  // A fault on a line that does not belong to the test is not listed.
  const few = `test('EXPORT-001: a short month has few', () => { assert.equal(label([]), 'few'); });`;
  const weak = `test('EXPORT-002: an empty month is empty', () => { isEmpty([]); label([]); });`;
  const about = scene({ checkRounds: 1 });
  await approved(about);
  await about.steps({ implementer: [workOf(`${few}\n${weak}`, LABELLED, 'isEmpty, label')], reviewer: [fine] });
  assert.deepEqual(pendingDecision(about.run)?.risks, [SURVIVED('EXPORT-002: an empty month is empty') + ON_LINE_2]);
});

test('MUTATION-016: the tests that survived at the limit go along when the work goes back', async () => {
  const survivor = /"EXPORT-002: an empty month is empty" in test\/empty-month\.test\.mjs:\n  - export\.mjs, line 2: /;
  const toldIn = (made: Scene) => implementerTasks(made)[1]?.inputs.correct as string[];

  const reviewed = scene({ checkRounds: 1 });
  await approved(reviewed);
  await reviewed.steps({ implementer: [workOf(WEAK), workOf(STRONG)], reviewer: [faulty, fine] });
  assert.equal(toldIn(reviewed).length, 2);
  assert.equal(toldIn(reviewed)[0], 'export.mjs:1: The file has a header line.');
  assert.match(String(toldIn(reviewed)[1]), survivor);
  assert.equal(reviewed.run.snapshot().value, 'integrated');

  const judged = scene({ checkRounds: 1 });
  await approved(judged);
  await judged.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });
  answerDecision(judged.run, ada('change', 'Make the test assert.'));
  await judged.steps({ implementer: [workOf(STRONG)], reviewer: [fine] });
  assert.equal(toldIn(judged).length, 2);
  assert.equal(toldIn(judged)[0], 'The judge asked for a change: Make the test assert.');
  assert.match(String(toldIn(judged)[1]), survivor);
  assert.equal(judged.run.snapshot().value, 'integrated');
});

test('MUTATION-008: a test that could not be decided is a risk with its reason, and the work is not sent back', async () => {
  const tests = [
    STRONG,
    `test('untouched EXPORT-002', () => { assert.ok(true); });`,
    `for (const n of [1]) test(\`computed \${n}\`, () => {});`,
    `test('only in all', () => { assert.equal(process.env.AUTOMA_TEST_NAME, undefined); });`,
  ].join('\n');
  const made = scene();
  await approved(made);

  await made.steps({ implementer: [workOf(tests)], reviewer: [fine] });

  // The policy would accept on its own, and does not.
  assert.equal(made.run.snapshot().value, 'accepting');
  assert.equal(implementerTasks(made).length, 1);
  assert.deepEqual(pendingDecision(made.run)?.risks, [
    'It is not shown that 1 test can fail. For each, it exercises no place that can be given a fault in any file. The test: "untouched EXPORT-002" in test/empty-month.test.mjs.',
    'It is not shown that 1 test can fail. For each, its name is computed, so it cannot be run alone. The test: "`computed ${n}`" in test/empty-month.test.mjs.',
    'It is not shown that 1 test can fail. For each, it did not pass alone without a fault. The test: "only in all" in test/empty-month.test.mjs.',
  ]);

  const two = commits({}, { 'export.mjs': CODE, 'test/a.test.mjs': testFile(WEAK) });
  const reasonOf = async (setting: Record<string, unknown>) => (await tried(two, setting))[0].reason;
  assert.equal(await reasonOf({ faultsPerTest: 1 }), 'limit');
  assert.equal(await reasonOf({ timeoutMs: 1 }), 'limit');
  assert.equal(await reasonOf({ prepare: 'node -e "process.exit(1)"' }), 'not-prepared');
});

test('MUTATION-008: a test whose faults only make the code throw is not decided and not sent back', async () => {
  // Both faults of the line make the code reach a property of nothing.
  const code = 'export function f(x) {\n  x === null || x.y;\n}\n';
  const made = commits({}, { 'export.mjs': code, 'test/a.test.mjs': testFile("test('throws', () => { f(null); });", 'f') });

  const [result] = await tried(made);

  assert.deepEqual(result.faults.map((fault: any) => fault.ended), ['error', 'error']);
  assert.deepEqual([result.outcome, result.reason], ['not decided', 'no-verdict']);
});

/**
 * Runs the one test, and after a run in which `return month.length === 0;` was not there, puts a directory where the
 * file was, so that it cannot be put back.
 */
const BREAKS = `node one.mjs && node -e "const fs = require('fs'); if (!fs.readFileSync('export.mjs', 'utf8').includes('month.length === 0;')) { fs.rmSync('export.mjs'); fs.mkdirSync('export.mjs') }"`;

test('MUTATION-008: a test whose file can no longer be given a fault is not decided, and the step goes on', async () => {
  const one = commits({}, { 'export.mjs': CODE, 'test/a.test.mjs': testFile(WEAK) });
  const [gone] = await tried(one, { run: `node one.mjs && node -e "require('fs').rmSync('export.mjs', { force: true })"` });
  assert.deepEqual([gone.outcome, gone.reason, gone.faults], ['not decided', 'not-prepared', []]);

  const two = commits({}, { 'export.mjs': CODE, 'test/a.test.mjs': testFile(`${WEAK}\ntest('second', () => { isEmpty([1]); });`) });
  const [first, second] = await tried(two, { run: BREAKS });
  assert.deepEqual([first.outcome, first.reason, first.faults.map((fault: any) => fault.ended)], ['not decided', 'not-prepared', ['passed']]);
  assert.deepEqual([second.outcome, second.reason, second.faults], ['not decided', 'not-prepared', []]);
});

// --- What a test is about ---

const SPEC = `# Export

For the accountant.

## Acceptance criteria

### EXPORT-001: Every invoice of the month is in the file

It holds.

### EXPORT-002: A month without invoices is empty

It holds.

### EXPORT-003: A month is labelled

It holds.

### EXPORT-004 (retired): A month has a header

It holds.
`;

/** Two functions, each with its two faults: on line 2 and on line 5. */
const LABELLED = `export function isEmpty(month) {
  return month.length === 0;
}
export function label(month) {
  return month.length > 1 ? 'many' : 'few';
}
`;

/** Shown by a fault on line 2, and asserts what the faults on line 5 break. */
const FIRST = `test('EXPORT-002: shown', () => { assert.equal(isEmpty([]), true); assert.equal(label([]), 'few'); });`;
/** Asserts nothing, and runs line 5 only. */
const calls = (name: string) => `test('${name}', () => { label([]); });`;

async function aboutOf(tests: string[], setting: Record<string, unknown> = {}) {
  const made = commits({}, { 'docs/specs/export.md': SPEC, 'export.mjs': LABELLED, 'test/a.test.mjs': testFile(tests.join('\n'), 'isEmpty, label') });
  return byName(await tried(made, setting));
}

const runsOf = (result: any) => result.faults.map((fault: any) => [fault.line, fault.ended]);
const verdictOf = (result: any) => [result.outcome, result.reason];

test('MUTATION-005: the faults that left a test passing are also tried on the shown tests that exercise them, within the limits', async () => {
  const survivor = 'EXPORT-003: calls';

  // The shown test stopped at line 2. One more run, recorded with it, tells whose line 5 is.
  const found = await aboutOf([FIRST, calls(survivor)]);
  assert.deepEqual(runsOf(found['EXPORT-002: shown']), [[2, 'assertion'], [5, 'assertion']]);
  assert.equal(found['EXPORT-002: shown'].outcome, 'shown');
  assert.deepEqual(runsOf(found[survivor]), [[5, 'passed'], [5, 'passed']]);

  // A survivor that names no accepted criterion needs no further run.
  const unnamed = await aboutOf([FIRST, calls('calls')]);
  assert.deepEqual(runsOf(unnamed['EXPORT-002: shown']), [[2, 'assertion']]);

  // The further runs count towards the faults of the test they are made on.
  const late = `test('EXPORT-002: shown', () => { label([]); assert.notEqual(isEmpty([1]), true); });`;
  const limited = await aboutOf([late, calls(survivor)], { faultsPerTest: 2 });
  assert.deepEqual(runsOf(limited['EXPORT-002: shown']), [[2, 'passed'], [2, 'assertion']]);
  assert.deepEqual(verdictOf(limited[survivor]), ['not decided', 'limit']);
});

test('MUTATION-013: a line is not about a new test only when a test of another criterion found a fault on it and none of its own did', async () => {
  const other = ['not decided', 'other-criteria'];
  const survived = ['survived', undefined];

  assert.deepEqual(verdictOf((await aboutOf([FIRST, calls('EXPORT-003: calls')]))['EXPORT-003: calls']), other);
  // The ID in the name of a group counts as one in the name of the test.
  const grouped = `import { describe } from 'node:test';\ndescribe('EXPORT-003', () => { ${calls('calls')} });`;
  assert.deepEqual(verdictOf((await aboutOf([FIRST, grouped]))['EXPORT-003 > calls']), other);

  // A test of the same criterion and one of another both find a fault there: its own keeps the line.
  const few = (id: string) => `test('${id}: few', () => { assert.equal(label([]), 'few'); });`;
  const both = await aboutOf([few('EXPORT-001'), few('EXPORT-002'), calls('EXPORT-002: calls')]);
  assert.deepEqual([both['EXPORT-001: few'].outcome, both['EXPORT-002: few'].outcome], ['shown', 'shown']);
  assert.deepEqual(verdictOf(both['EXPORT-002: calls']), survived);
  // No test of another criterion runs the line, so it belongs to the survivor without a further run.
  assert.deepEqual(verdictOf((await aboutOf([FIRST, calls('EXPORT-002: calls')]))['EXPORT-002: calls']), survived);
  // No ID, a retired one and one no spec has: every line the test runs belongs to it.
  for (const name of ['calls', 'EXPORT-004: calls', 'EXPORT-009: calls']) {
    assert.deepEqual(verdictOf((await aboutOf([FIRST, calls(name)]))[name]), survived, name);
  }
  // A test that names no criterion claims no line.
  const nameless = FIRST.replace('EXPORT-002: shown', 'shown');
  assert.deepEqual(verdictOf((await aboutOf([nameless, calls('EXPORT-003: calls')]))['EXPORT-003: calls']), survived);
  // Running a line is not finding a fault on it: the line belongs to every test that runs it.
  const runsOnly = `test('EXPORT-002: shown', () => { assert.equal(isEmpty([]), true); label([]); });`;
  const unclaimed = await aboutOf([runsOnly, calls('EXPORT-003: calls')]);
  assert.deepEqual(verdictOf(unclaimed['EXPORT-003: calls']), survived);
  assert.deepEqual(runsOf(unclaimed['EXPORT-002: shown']), [[2, 'assertion'], [5, 'passed'], [5, 'passed']]);
});

/** The candidate alters a test file of the base, and adds the code its tests run. */
const alteredFrom = (before: string[], after: string[]) =>
  commits(
    { 'docs/specs/export.md': SPEC, 'test/a.test.mjs': testFile(before.join('\n'), 'isEmpty, label') },
    { 'export.mjs': LABELLED, 'test/a.test.mjs': testFile(after.join('\n'), 'isEmpty, label') },
  );

/** A test of the base that the change alters without changing what it does: only a number in it follows. */
const numbered = (name: string, number: number) => `test('${name}', () => { label([${number}]); });`;

test('MUTATION-013: no line is about a test that stands for one of the base and names only criteria the plan leaves alone', async () => {
  const name = 'EXPORT-003: calls';
  const made = alteredFrom([numbered(name, 1)], [FIRST, numbered(name, 2)]);

  const found = byName(await tried(made, {}, ['EXPORT-002']));
  assert.deepEqual(verdictOf(found[name]), ['not decided', 'unchanged-criteria']);
  assert.deepEqual(runsOf(found[name]), [[5, 'passed'], [5, 'passed']]);
  // No further run is made to settle whom the line belongs to.
  assert.deepEqual(runsOf(found['EXPORT-002: shown']), [[2, 'assertion']]);

  // A criterion the plan adds or changes holds the test, also beside one it leaves alone.
  assert.deepEqual(verdictOf((await tried(alteredFrom([numbered(name, 1)], [numbered(name, 2)]), {}, ['EXPORT-003']))[0]), ['survived', undefined]);
  const two = 'EXPORT-002 EXPORT-003: calls';
  assert.deepEqual(verdictOf((await tried(alteredFrom([numbered(two, 1)], [numbered(two, 2)]), {}, ['EXPORT-002']))[0]), ['survived', undefined]);
  // So is a test that names no accepted criterion.
  for (const none of ['calls', 'EXPORT-004: calls']) {
    assert.deepEqual(verdictOf((await tried(alteredFrom([numbered(none, 1)], [numbered(none, 2)])))[0]), ['survived', undefined], none);
  }
  // A new test that asserts nothing gains nothing by naming an old criterion.
  const [added] = await tried(alteredFrom([numbered(name, 1)], [numbered(name, 1), numbered('EXPORT-003: new', 2)]));
  assert.deepEqual([added.name, ...verdictOf(added)], ['EXPORT-003: new', 'survived', undefined]);
  // Nor does a copy beside a test that was left unchanged.
  const unchanged = `test('${name}', () => { assert.ok(true); });`;
  const copies = await tried(alteredFrom([unchanged], [unchanged, numbered(name, 2)]));
  assert.deepEqual(copies.map(verdictOf), [['survived', undefined]]);
  // At most one test stands for each test of the base.
  const twice = await tried(alteredFrom([numbered(name, 1)], [numbered(name, 2), numbered(name, 3)]));
  assert.deepEqual(twice.map(verdictOf), [['not decided', 'unchanged-criteria'], ['survived', undefined]]);
});

test('MUTATION-013: a test stands for a test of the base with the same names, wherever it is now, and one in its file first', () => {
  const head = "import { describe, test } from 'node:test';\n";
  const made = commits(
    {
      'test/a.test.mjs': `${head}test('moved', () => { 1; });\ndescribe('group', () => { test('regrouped', () => { 1; }); });\ntest('both', () => { 1; });\ntest('renamed', () => { 1; });\n`,
    },
    {
      'test/a.test.mjs': `${head}test('regrouped', () => { 2; });\ntest('both', () => { 2; });\ntest('renamed again', () => { 1; });\n`,
      'test/0.test.mjs': `${head}test('both', () => { 3; });\ntest('moved', () => { 2; });\n`,
    },
  );

  const found = createdTests(made.repository.directory, made.base, made.candidate, ['test/**']).map(({ file, names, stands }) => [file, names.join(' > '), stands]);

  assert.deepEqual(found, [
    ['test/0.test.mjs', 'both', false],
    ['test/0.test.mjs', 'moved', true],
    ['test/a.test.mjs', 'regrouped', false],
    ['test/a.test.mjs', 'both', true],
    ['test/a.test.mjs', 'renamed again', false],
  ]);
});

/**
 * Work that also alters the test the base had, which then runs new code and asserts nothing about it. No other test
 * runs that code, so no test claims its line.
 */
const alters: Edit = (put) => {
  workOf(STRONG, LABELLED)(put, '', {} as never);
  put('test/export.test.mjs', "import { test } from 'node:test';\nimport { label } from '../export.mjs';\ntest('EXPORT-001: every invoice', () => { label([]); });\n");
};

/** A plan that also rewords the criterion the test of the base names. */
const rewording = (behavior: 'changes' | 'text only') =>
  plan({ rewords: [{ id: 'EXPORT-001', title: 'Every invoice of the month is in the file', text: 'Every invoice of the month is a line of the file.', behavior, reason: 'It was unclear.' }] });

test('MUTATION-013: the change flow holds an altered test of the base to its lines only when the plan changes a criterion it names', async () => {
  for (const [behavior, expected] of [['changes', ['survived', undefined]], ['text only', ['not decided', 'unchanged-criteria']]] as const) {
    const made = scene({ checkRounds: 1 });
    await made.steps({ planner: [rewording(behavior)] });
    answerDecision(made.run, ada('approve'));

    await made.steps({ implementer: [alters], reviewer: [fine] });

    const old = faultEvents(made)[0].tests.find((each: any) => each.file === 'test/export.test.mjs');
    assert.deepEqual(verdictOf(old), expected, behavior);
  }
});

test('MUTATION-008: an emptied test of the base whose criteria the plan leaves alone is a risk by name, and the work is not sent back', async () => {
  const made = scene();
  await approved(made);

  await made.steps({ implementer: [alters], reviewer: [fine] });

  assert.equal(made.run.snapshot().value, 'accepting');
  assert.equal(implementerTasks(made).length, 1);
  const risks = pendingDecision(made.run)?.risks ?? [];
  assert.equal(
    risks[0],
    'It is not shown that 1 test can fail. For each, every fault it exercises was tried, at least one left it passing and none showed it, and it stands for a test of the base and names only criteria whose behavior the plan leaves alone. The test: "EXPORT-001: every invoice" in test/export.test.mjs.',
  );
  assert.match(String(risks[1]), /alters or removes tests the base already had/);
  assert.equal(risks.length, 2);
});

test('MUTATION-012: the integration check computes from the commits and the plan which tests may be left alone', async () => {
  const run = async (proposed: ReturnType<typeof plan>) => {
    const made = scene({ checkRounds: 1 });
    await made.steps({ planner: [proposed] });
    answerDecision(made.run, ada('approve'));
    await made.steps({ implementer: [alters], reviewer: [fine] });
    answerDecision(made.run, ada('accept'));
    await made.steps();
    assert.equal(made.run.snapshot().value, 'integrated');
    const log = readFileSync(made.file, 'utf8');
    const checked = (text: string) => {
      writeFileSync(made.file, text);
      made.repository.git('add', '--force', '.automa/runs');
      made.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
      return checkIntegration({ repository: made.repository.directory, flows, candidate: 'main', base: made.base });
    };
    assert.deepEqual(checked(log).problems, []);
    /** The problems the check has with a log that says the test was left alone, with its record changed by `change`. */
    return (name: string, change: (test: any) => object = () => ({})) => {
      const forged = log
        .trimEnd()
        .split('\n')
        .map((line) => {
          const entry = JSON.parse(line);
          if (entry.event.type === 'faults.finished') {
            const test = entry.event.tests.find((each: any) => each.name === name);
            Object.assign(test, { outcome: 'not decided', reason: 'unchanged-criteria' });
            Object.assign(test, change(test));
          }
          return JSON.stringify(entry);
        })
        .join('\n') + '\n';
      return (checked(forged).logs[0]?.problems ?? []).join('\n');
    };
  };
  const notAlone = (name: string) => `the record says "${name}" stands for a test of the base and names only criteria the plan leaves alone, which the commits and the plan do not give`;
  const old = 'EXPORT-001: every invoice';

  const added = await run(plan());
  // A new test stands for none of the base.
  const fresh = 'EXPORT-002: an empty month is empty';
  assert.ok(added(fresh).includes(notAlone(fresh)));
  assert.ok(!added(old).includes(notAlone(old)));
  // Nor can the reason be given to results other than a fault that left the test passing and none that showed it.
  const unfounded = `the record says "${old}" was left alone after a fault left it passing, which its results do not give`;
  assert.ok(!added(old).includes(unfounded));
  const ending = (ended: string) => (test: any) => ({ faults: test.faults.map((fault: any) => ({ ...fault, ended })) });
  for (const change of [
    () => ({ outcome: 'shown' }),
    () => ({ outcome: 'survived' }),
    () => ({ faults: [] }),
    ending('error'),
    (test: any) => ({ faults: [...test.faults, { ...test.faults[0], ended: 'assertion' }] }),
  ]) {
    assert.ok(added(old, change).includes(unfounded), String(change));
  }
  // A test of a criterion whose behavior the plan changes is held.
  const reworded = await run(rewording('changes'));
  assert.ok(reworded(old).includes(notAlone(old)));
});

test('MUTATION-007: a limit on a test of the same criterion leaves a survivor undecided only when another criterion found a fault on the line', async () => {
  const survivor = 'EXPORT-002: calls';
  // Both of its faults on line 2 are made on it, so one of the three is left for the two on line 5.
  const late = `test('EXPORT-002: late', () => { label([]); assert.notEqual(isEmpty([1]), true); });`;

  const runsOnly = `test('EXPORT-001: runs', () => { assert.equal(isEmpty([]), true); label([]); });`;
  const own = await aboutOf([late, runsOnly, calls(survivor)], { faultsPerTest: 3 });
  assert.deepEqual(runsOf(own['EXPORT-002: late']), [[2, 'passed'], [2, 'assertion'], [5, 'passed']]);
  assert.deepEqual(runsOf(own['EXPORT-001: runs']), [[2, 'assertion'], [5, 'passed'], [5, 'passed']]);
  assert.deepEqual(verdictOf(own[survivor]), ['survived', undefined]);

  const asserts = `test('EXPORT-001: few', () => { assert.equal(label([]), 'few'); });`;
  const claimed = await aboutOf([late, asserts, calls(survivor)], { faultsPerTest: 3 });
  assert.deepEqual(verdictOf(claimed[survivor]), ['not decided', 'limit']);
});

test('MUTATION-007: a survivor is sent back with the faults on the lines that belong to it, and no other', async () => {
  const few = `test('EXPORT-001: a short month has few', () => { assert.equal(label([]), 'few'); });`;
  const weak = `test('EXPORT-002: an empty month is empty', () => { isEmpty([]); label([]); });`;
  const made = scene({ checkRounds: 2 });
  await approved(made);

  await made.steps({ implementer: [workOf(`${few}\n${weak}`, LABELLED, 'isEmpty, label'), workOf(`${few}\n${STRONG}`, LABELLED, 'isEmpty, label')], reviewer: [fine] });

  assert.equal(made.run.snapshot().value, 'integrated');
  const told = (implementerTasks(made)[1]?.inputs.correct as string[]).join('\n');
  assert.match(told, /"EXPORT-002: an empty month is empty" in test\/empty-month\.test\.mjs:/);
  assert.match(told, /export\.mjs, line 2: /);
  assert.doesNotMatch(told, /export\.mjs, line 5: /);
  assert.doesNotMatch(told, /a short month has few/);
});

test('MUTATION-008: code of other criteria and files the policy leaves out are reasons of their own', async () => {
  const io = 'export function send() {\n  return true;\n}\n';
  const tests = [`import { send } from '../io.mjs';`, FIRST, calls('EXPORT-003: calls'), `test('sends', () => { send(); });`, `test('nothing', () => {});`].join('\n');
  const made = commits({}, { 'docs/specs/export.md': SPEC, 'export.mjs': LABELLED, 'io.mjs': io, 'test/a.test.mjs': testFile(tests, 'isEmpty, label') });

  const found = byName(await tried(made, { files: ['export.mjs'] }));

  assert.deepEqual(verdictOf(found['EXPORT-003: calls']), ['not decided', 'other-criteria']);
  assert.deepEqual([...verdictOf(found.sends), found.sends.leftOut, found.sends.faults], ['not decided', 'files-left-out', ['io.mjs'], []]);
  assert.deepEqual([...verdictOf(found.nothing), found.nothing.leftOut], ['not decided', 'no-fault', undefined]);
});

/** Work with tests that are not decided for three reasons. `lib/io.mjs` is not among the files that are given faults. */
const partly: Edit = (put) => {
  const tests = [
    `import { send } from '../lib/io.mjs';`,
    `test('EXPORT-001: a short month has few', () => { assert.equal(label([]), 'few'); });`,
    STRONG,
    calls('EXPORT-002: runs the label'),
    `test('sends', () => { send(); });`,
    `test('sends again', () => { send(); });`,
    `test('untouched', () => {});`,
  ].join('\n');
  put('lib/io.mjs', 'export function send() {\n  return true;\n}\n');
  workOf(tests, LABELLED, 'isEmpty, label')(put, '', {} as never);
};

test('MUTATION-014: tests that are not decided for the same reason are one risk', async () => {
  const made = scene();
  await approved(made);

  await made.steps({ implementer: [partly], reviewer: [fine] });

  const where = 'in test/empty-month.test.mjs';
  assert.deepEqual(pendingDecision(made.run)?.risks, [
    `It is not shown that 1 test can fail. For each, every fault that left it passing is on a line that belongs only to other criteria. The test: "EXPORT-002: runs the label" ${where}.`,
    `It is not shown that 2 tests can fail. For each, the only changed code it exercises that has a place for a fault is in files the policy does not allow faults in: lib/io.mjs. The tests: "sends" ${where}; "sends again" ${where}.`,
    `It is not shown that 1 test can fail. For each, it exercises no place that can be given a fault in any file. The test: "untouched" ${where}.`,
  ]);
});

test('MUTATION-012: the integration check holds the reasons that keep a test from being sent back to the record', async () => {
  const made = scene({}, { files: ['*.mjs', 'lib/**'], except: ['lib/**'] });
  await approved(made);
  await made.steps({ implementer: [partly], reviewer: [fine] });
  // The judge accepts the reasons that the check below holds to the record: one risk for each, with its tests.
  assert.deepEqual(
    pendingDecision(made.run)?.risks.map((risk) => risk.split('.')[0]),
    ['It is not shown that 1 test can fail', 'It is not shown that 2 tests can fail', 'It is not shown that 1 test can fail'],
  );
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');
  const log = readFileSync(made.file, 'utf8');
  const checked = (text: string) => {
    writeFileSync(made.file, text);
    made.repository.git('add', '--force', '.automa/runs');
    made.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
    return checkIntegration({ repository: made.repository.directory, flows, candidate: 'main', base: made.base });
  };
  const altered = (name: string, alter: (test: any) => void) =>
    log
      .trimEnd()
      .split('\n')
      .map((line) => {
        const entry = JSON.parse(line);
        if (entry.event.type === 'faults.finished') alter(entry.event.tests.find((each: any) => each.name === name));
        return JSON.stringify(entry);
      })
      .join('\n') + '\n';

  assert.deepEqual(checked(log).problems, []);

  // Without the assertion of the test of the other criterion, the line belongs to the survivor.
  const unfound = altered('EXPORT-001: a short month has few', (test) => Object.assign(test, { outcome: 'not decided', reason: 'limit', faults: [] }));
  const unnamed = 'the record says "sends" exercises only files the policy leaves out, and does not name such files';
  const forged: [string, string][] = [
    [unfound, 'the record says "EXPORT-002: runs the label" survived only on lines of other criteria, which its results do not give'],
    // None, one the policy allows faults in, and one the change did not alter.
    [altered('sends', (test) => delete test.leftOut), unnamed],
    [altered('sends', (test) => (test.leftOut = ['export.mjs'])), unnamed],
    [altered('sends', (test) => (test.leftOut = ['one.mjs'])), unnamed],
  ];
  for (const [text, problem] of forged) {
    const problems = checked(text).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, `${problem}: ${problems.join('; ')}`);
  }
});

test('MUTATION-009: the reviews, the judge and the log hold the record of the faults, also of a test that survived', async () => {
  const limit = scene({ checkRounds: 1 });
  await approved(limit);
  await limit.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });
  const [kept] = faultEvents(limit);
  assert.equal(kept.tests[0].outcome, 'survived');
  assert.deepEqual(kept.tests[0].faults.map((fault: any) => fault.ended), ['passed', 'passed']);
  assert.deepEqual(reviewTasks(limit)[0]?.inputs.controlledFaults, { candidate: kept.candidate, tests: kept.tests });
  assert.deepEqual(pendingDecision(limit.run)?.evidence.controlledFaults, { candidate: kept.candidate, tests: kept.tests });
  assert.match(String(reviewTasks(limit)[0]?.objective), /whether it survived/);

  const made = scene({ acceptance: { mode: 'ask', judges: ['person'] } });
  await approved(made);

  await made.steps({ implementer: [workOf(STRONG)], reviewer: [fine] });

  const [event] = faultEvents(made);
  const record = { candidate: event.candidate, tests: event.tests };
  assert.deepEqual(reviewTasks(made)[0]?.inputs.controlledFaults, record);
  assert.deepEqual(pendingDecision(made.run)?.evidence.controlledFaults, record);
  assert.equal(event.tests[0].outcome, 'shown');
  const fault = event.tests[0].faults.at(-1);
  assert.deepEqual(Object.keys(fault).sort(), ['after', 'before', 'column', 'ended', 'file', 'line']);
  assert.deepEqual(typesIn(made.file).slice(-3), ['checks.finished', 'faults.finished', 'plan-review.returned']);
});

test('MUTATION-010: without the setting no fault is made and the judge is told, without a risk', async () => {
  const off = scene({ acceptance: { mode: 'ask', judges: ['person'] } }, null);
  await approved(off);
  await off.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });

  assert.deepEqual(typesIn(off.file).slice(-3), ['work.verified', 'checks.finished', 'plan-review.returned']);
  assert.equal(pendingDecision(off.run)?.evidence.controlledFaults, 'It was not tried whether the created and altered tests can fail, because the policy does not turn controlled faults on.');
  assert.deepEqual(pendingDecision(off.run)?.risks, []);
  assert.equal(reviewTasks(off)[0]?.inputs.controlledFaults, undefined);

  const auto = scene({}, null);
  await approved(auto);
  await auto.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });
  assert.equal(auto.run.snapshot().value, 'integrated');

  // With the setting and no test that is created or altered, no checkout is made and there is no risk. The check
  // writes a report of its own, so that the change needs no test.
  const marker = join(mkdtempSync(join(tmpdir(), 'automa-seen-')), 'prepared').replaceAll('\\', '/');
  const canned = `node -e "require('fs').writeFileSync('report.xml','<testsuites><testcase name=\\u0022EXPORT-002\\u0022/></testsuites>')"`;
  const none = scene(
    { acceptance: { mode: 'ask', judges: ['person'] }, checks: [{ name: 'tests', run: canned, timeoutMs: 60_000, report: REPORT }] },
    { prepare: `node -e "require('fs').writeFileSync('${marker}', '')"` },
  );
  await approved(none);
  await none.steps({ implementer: [(put) => (put('export.mjs', CODE), put('test/empty-month.test.mjs', '// EXPORT-002\n'))], reviewer: [fine] });
  assert.deepEqual(faultEvents(none)[0].tests, []);
  assert.equal(existsSync(marker), false);
  assert.equal(pendingDecision(none.run)?.evidence.controlledFaults, 'The change creates and alters no test, so no fault was made.');
  assert.deepEqual(pendingDecision(none.run)?.risks, []);
});

test('MUTATION-011: the record is carried over with the reviews, and the faults are tried anew when the reviews run again', async () => {
  const asked = { acceptance: { mode: 'ask', judges: ['person'] } };
  const run = async (files: Record<string, string>) => {
    const made = scene(asked);
    await approved(made);
    await made.steps({ implementer: [workOf(STRONG)], reviewer: [fine] });
    for (const [path, text] of Object.entries(files)) made.repository.write(path, text);
    made.repository.commit('Another change');
    answerDecision(made.run, ada('accept'));
    await made.steps({ reviewer: [fine] });
    return made;
  };

  const carried = await run({ 'other.txt': 'someone else\n' });
  assert.equal(carried.run.snapshot().value, 'integrated');
  assert.equal(faultEvents(carried).length, 1);
  assert.equal(faultEvents(carried)[0].candidate, reviewTasks(carried)[0]?.inputs.candidate);

  const again = await run({ 'docs/goals/fast-month-end.md': '# The month end takes an hour\n' });
  const [first, second] = faultEvents(again);
  assert.notEqual(second.candidate, first.candidate);
  assert.equal(second.candidate, reviewTasks(again)[1]?.inputs.candidate);
});

test('MUTATION-012: the integration check holds the record of the faults to the repository', async () => {
  const made = scene();
  await approved(made);
  await made.steps({ implementer: [workOf(STRONG)], reviewer: [fine] });
  assert.equal(made.run.snapshot().value, 'integrated');
  const log = readFileSync(made.file, 'utf8');

  const checked = (text: string) => {
    writeFileSync(made.file, text);
    made.repository.git('add', '--force', '.automa/runs');
    made.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
    return checkIntegration({ repository: made.repository.directory, flows, candidate: 'main', base: made.base });
  };
  const altered = (alter: (event: any) => void) =>
    log
      .trimEnd()
      .split('\n')
      .map((line) => {
        const entry = JSON.parse(line);
        if (entry.event.type === 'faults.finished') alter(entry.event);
        return JSON.stringify(entry);
      })
      .join('\n') + '\n';
  const without = log
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.event.type !== 'faults.finished')
    .map((entry, index) => JSON.stringify({ ...entry, seq: index }))
    .join('\n') + '\n';

  assert.deepEqual(checked(log).problems, []);

  const name = '"EXPORT-002: an empty month is empty"';
  const forged: [string, string][] = [
    [without, 'the record of the controlled faults the reviews went on from is missing'],
    [altered((event) => (event.candidate = made.base)), 'the record of the controlled faults names another candidate than the one that was reviewed'],
    [altered((event) => (event.tests = [])), 'the tests of the record of the controlled faults are not the ones the change creates and alters'],
    [altered((event) => event.tests.push({ ...event.tests[0], name: 'another' })), 'the tests of the record of the controlled faults are not the ones the change creates and alters'],
    [altered((event) => (event.tests[0].faults[0].after = 'return 1;')), `the record holds a fault for ${name} that is not among the possible ones`],
    [altered((event) => (event.tests[0].faults = Array(11).fill(event.tests[0].faults[0]))), `the record holds more faults for ${name} than the policy allows`],
    [altered((event) => event.tests[0].faults.forEach((fault: any) => (fault.ended = 'error'))), `the record calls ${name} shown without a fault that made an assertion fail`],
    // A failed round was left, so the flow does not go on to the reviews with a test that survived.
    [altered((event) => (event.tests[0].outcome = 'survived')), 'the flow does not allow "plan-review.returned" in state "implementing"'],
  ];
  for (const [text, problem] of forged) {
    const problems = checked(text).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, `${problem}: ${problems.join('; ')}`);
  }
});

test('MUTATION-012: the integration check passes a test that survived at the limit and was accepted, unless the record hides it', async () => {
  const made = scene({ checkRounds: 1 });
  await approved(made);
  await made.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');
  const log = readFileSync(made.file, 'utf8');
  const checked = (text: string) => {
    writeFileSync(made.file, text);
    made.repository.git('add', '--force', '.automa/runs');
    made.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
    return checkIntegration({ repository: made.repository.directory, flows, candidate: 'main', base: made.base });
  };

  assert.deepEqual(checked(log).problems, []);

  const hidden = log
    .trimEnd()
    .split('\n')
    .map((line) => {
      const entry = JSON.parse(line);
      if (entry.event.type === 'faults.finished') Object.assign(entry.event.tests[0], { outcome: 'not decided', reason: 'no-verdict' });
      return JSON.stringify(entry);
    })
    .join('\n') + '\n';
  const problem = 'the record holds "EXPORT-002: an empty month is empty", which no fault could make fail, and does not say that it survived';
  const problems = checked(hidden).logs[0]?.problems ?? [];
  assert.equal(problems.some((each) => each.endsWith(problem)), true, problems.join('; '));
});

test('MUTATION-012: the integration check passes a test that was left undecided after a fault left it passing', async () => {
  const made = scene({}, { run: BREAKS });
  await approved(made);
  await made.steps({ implementer: [workOf(WEAK)], reviewer: [fine] });
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');
  const [tried] = faultEvents(made)[0].tests;
  assert.deepEqual([tried.reason, tried.faults.map((fault: any) => fault.ended)], ['not-prepared', ['passed']]);

  made.repository.git('add', '--force', '.automa/runs');
  made.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');

  assert.deepEqual(checkIntegration({ repository: made.repository.directory, flows, candidate: 'main', base: made.base }).problems, []);
});
