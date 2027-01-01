// The evidence from the tests: a check names a report, and the runtime reads
// it. The workers are simulated. The checks are real commands, and one test
// reads a report that the installed Node writes.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { policy } from '../src/flows/change.ts';
import { flows } from '../src/flows/index.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import { runTests } from '../src/runtime/checks.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { testsNaming } from '../src/runtime/report.ts';
import { ada, changePolicy, changeScene, faulty, fine, goodWork, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;

/** The check of the scene writes what the work put into report.json, and ends as that says. */
const SCRIPT = `import { existsSync, readFileSync, writeFileSync } from 'node:fs';
if (existsSync('report.json')) {
  const { xml, exit = 0 } = JSON.parse(readFileSync('report.json', 'utf8'));
  if (xml !== undefined) writeFileSync('report.xml', xml);
  console.log('the tests ran');
  process.exitCode = exit;
}
`;
const REPORT = { form: 'junit', path: 'report.xml' };
const reporting = { name: 'tests', run: 'node report.mjs', timeoutMs: 30_000, report: REPORT };

const scene = (over: Record<string, unknown> = {}, files: Record<string, string> = {}) =>
  changeScene({ policy: { checks: [reporting], ...over }, files: { 'report.mjs': SCRIPT, ...files } });

type Case = [name: string, mark?: 'failure' | 'skipped' | 'todo'];

const xmlOf = (...cases: Case[]) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<testsuites>\n${cases
    .map(([name, mark]) => {
      if (mark === undefined) return `<testcase name="${name}" time="0.1"/>`;
      const inner = mark === 'failure' ? '<failure message="not so">trace</failure>' : `<skipped type="${mark}" message="true"/>`;
      return `<testcase name="${name}">${inner}</testcase>`;
    })
    .join('\n')}\n</testsuites>\n`;

const passing = xmlOf(['EXPORT-002: an empty month']);

/** The good work, with what the check is to write and how it is to end. */
const work =
  (report: { xml?: string; exit?: number }): Edit =>
  (put, directory, task) => {
    goodWork(put, directory, task);
    put('report.json', JSON.stringify(report));
  };

async function approved(made: Scene, proposed = plan()) {
  await made.steps({ planner: [proposed] });
  answerDecision(made.run, ada('approve'));
}

const checksOf = (made: Scene) => eventsIn(made.file).filter((event) => event.type === 'checks.finished') as any[];
const implementerTasks = (made: Scene) => made.tasks.filter((task) => task.role === 'implementer');
const correctionsOf = (made: Scene) => (implementerTasks(made)[1]?.inputs.correct as string[]).join('\n');

/** Runs one bad round and a good one, and returns what the implementer was told in between. */
async function sentBack(bad: Edit, proposed = plan(), good: Edit = work({ xml: passing }), made = scene({ checkRounds: 2 })) {
  await approved(made, proposed);
  await made.steps({ implementer: [bad, good], reviewer: [fine] });
  assert.equal(made.run.snapshot().value, 'integrated');
  return correctionsOf(made);
}

test('EVIDENCE-001: a policy names the report of one check, and the runtime reads it after that check', async () => {
  const made = scene();
  await approved(made);
  await made.steps({ implementer: [work({ xml: passing })], reviewer: [fine] });

  assert.equal(made.run.snapshot().value, 'integrated');
  assert.deepEqual(checksOf(made)[0].evidence, {
    check: 0,
    problem: null,
    criteria: [{ id: 'EXPORT-002', tests: [{ name: 'EXPORT-002: an empty month', outcome: 'passed' }] }],
  });

  const valid = (checks: unknown[]) => policy.safeParse({ ...changePolicy, checks }).success;
  assert.equal(valid([reporting, { ...changePolicy.checks[0] }]), true);
  assert.equal(valid([{ ...reporting, report: { ...REPORT, path: 'out/tests/report.xml' } }]), true);
  assert.equal(valid([{ ...reporting, report: { ...REPORT, form: 'tap' } }]), false);
  for (const path of ['../report.xml', 'out/../../report.xml', 'out\\..\\..\\report.xml', '/tmp/report.xml', 'C:\\report.xml', '.', 'out/']) {
    assert.equal(valid([{ ...reporting, report: { ...REPORT, path } }]), false, path);
  }
  assert.equal(valid([reporting, { ...reporting, name: 'more' }]), false);

  const refused = scene({ checks: [{ ...reporting, report: { ...REPORT, path: '../report.xml' } }] });
  await assert.rejects(refused.steps(), /returned an event that was refused/);
});

test('EVIDENCE-002: a check passes only when every criterion has tests that ran and all of them passed', async () => {
  const bad: [Case[], RegExp][] = [
    [[['EXPORT-001: another']], /- EXPORT-002: the report holds no test that names it/],
    [[['EXPORT-002: a', 'failure']], /- EXPORT-002: "EXPORT-002: a" failed/],
    [[['EXPORT-002: a', 'skipped']], /- EXPORT-002: "EXPORT-002: a" skipped/],
    [[['EXPORT-002: a', 'todo']], /- EXPORT-002: "EXPORT-002: a" todo/],
    [[['EXPORT-002: a'], ['EXPORT-002: b', 'skipped']], /- EXPORT-002: "EXPORT-002: a" passed, "EXPORT-002: b" skipped/],
  ];
  for (const [cases, told] of bad) {
    const correct = await sentBack(work({ xml: xmlOf(...cases) }));
    assert.match(correct, /^The check "tests" \(node report\.mjs\) failed:\nthe tests ran\n/);
    assert.match(correct, told);
  }

  // A command that failed does not pass whatever its report shows.
  assert.doesNotMatch(await sentBack(work({ xml: passing, exit: 1 })), /acceptance criteria/);
});

test('EVIDENCE-002: several criteria that are not shown, with a command that failed too, use one failed round', async () => {
  const [first] = plan().criteria;
  const two = plan({ criteria: [first, { ...first, id: 'EXPORT-003', title: 'A second case' }] });
  const both: Edit = (put, directory, task) => {
    work({ xml: xmlOf(['EXPORT-002: a'], ['EXPORT-003: b']) })(put, directory, task);
    put('test/second.test.mjs', '// EXPORT-003\n');
  };
  const bad: Edit = (put, directory, task) => {
    both(put, directory, task);
    put('report.json', JSON.stringify({ xml: xmlOf(), exit: 1 }));
  };

  // With a limit of two failed rounds, a run that used more than one would stop.
  const correct = await sentBack(bad, two, (put) => put('report.json', JSON.stringify({ xml: xmlOf(['EXPORT-002: a'], ['EXPORT-003: b']) })));

  assert.match(correct, /- EXPORT-002: the report holds no test that names it\n- EXPORT-003: the report holds no test that names it/);
});

test('EVIDENCE-003: a test names a criterion by its own name or that of a group around it, and by no other text', () => {
  const tests = ['EXPORT-002 > empty', 'EXPORT-0021: longer', 'export > EXPORT-002 and EXPORT-003', 'XEXPORT-002', 'untitled'].map((name) => ({ name, outcome: 'passed' as const }));

  assert.deepEqual(
    testsNaming(tests, ['EXPORT-002', 'EXPORT-003']).map(({ id, tests }) => [id, tests.map(({ name }) => name)]),
    [
      ['EXPORT-002', ['EXPORT-002 > empty', 'export > EXPORT-002 and EXPORT-003']],
      ['EXPORT-003', ['export > EXPORT-002 and EXPORT-003']],
    ],
  );
});

test('EVIDENCE-003: an ID that stands only in the text of a test file does not count', async () => {
  // The work writes a test file with the ID in a comment, and the report holds a test without it.
  assert.match(await sentBack(work({ xml: xmlOf(['an empty month']) })), /- EXPORT-002: the report holds no test that names it/);
});

test('EVIDENCE-003: the report the installed Node writes is read with its groups, outcomes and escaped names', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'automa-report-'));
  writeFileSync(
    join(directory, 'cases.test.mjs'),
    `import { describe, test } from 'node:test';
describe('EXPORT-001 group', () => {
  test('passes', () => {});
  test('fails', () => { throw new Error('<not> "so" & -- not'); });
});
test('EXPORT-002: skipped', { skip: 'not here' }, () => {});
test('EXPORT-003: to do', { todo: true }, () => {});
test('EXPORT-004: a < b > c & "d" -- e', (t) => { t.diagnostic('a note -- with dashes'); });
describe('EXPORT-005 group to do', { todo: true }, () => { test('passes inside', () => {}); });
describe('EXPORT-006 group skipped', { skip: true }, () => { test('never runs', () => {}); });
`,
  );

  // A runner that a test starts would otherwise report to the runner of these tests and write no report of its own.
  // The variable is removed here and not when the file is loaded, where it would take these tests out of the report too.
  delete process.env.NODE_TEST_CONTEXT;
  const ran = await runTests('node --test --test-reporter=junit --test-reporter-destination=report.xml cases.test.mjs', directory, 60_000, { form: 'junit', path: 'report.xml' }, { env: process.env });

  assert.equal(ran.problem, null);
  assert.equal(ran.exitCode, 1);
  assert.deepEqual(
    ran.tests.map(({ name, outcome }) => [name.replaceAll('&quot;', '"'), outcome]),
    [
      ['EXPORT-001 group > passes', 'passed'],
      ['EXPORT-001 group > fails', 'failed'],
      ['EXPORT-002: skipped', 'skipped'],
      ['EXPORT-003: to do', 'todo'],
      ['EXPORT-004: a < b > c & "d" -- e', 'passed'],
      // A test in a group that is marked as still to be done has that mark. A skipped group is one skipped test, without those inside it.
      ['EXPORT-005 group to do > passes inside', 'todo'],
      ['EXPORT-006 group skipped', 'skipped'],
    ],
  );
});

test('EVIDENCE-004: a report that is missing, cut off or in another form fails a check that ended with 0', async () => {
  const bad: [string | undefined, RegExp][] = [
    [undefined, /The test report report\.xml cannot be read: there is no file at this path\./],
    [passing.slice(0, -14), /The test report report\.xml cannot be read: it is empty or cut off\./],
    [passing.slice(0, 80), /The test report report\.xml cannot be read: it is not well-formed XML, or it is cut off\./],
    ['ok 1 - EXPORT-002\n', /The test report report\.xml cannot be read: it holds text outside its root\./],
    ['<html></html>', /The test report report\.xml cannot be read: it is not a JUnit report/],
  ];
  for (const [xml, told] of bad) assert.match(await sentBack(work(xml === undefined ? {} : { xml })), told);
});

test('EVIDENCE-002: a run that stops on a criterion the report does not show says which one', async () => {
  const made = scene({ checkRounds: 1 });
  await approved(made);

  await made.steps({ implementer: [work({ xml: xmlOf(['EXPORT-002: a', 'skipped']) })] });

  assert.equal(made.run.snapshot().value, 'stopped');
  assert.match(String(eventsIn(made.file).at(-1)?.reason), /^A required check still fails, and the rounds the policy allows are used\.\n.*\n- EXPORT-002: "EXPORT-002: a" skipped$/);
});

test('EVIDENCE-002: a reworded criterion whose test did not pass sends the work back, and its tests are recorded', async () => {
  const reword = { id: 'EXPORT-001', title: 'Every invoice has a line', text: 'Each invoice of the month has one line.', behavior: 'text only', reason: 'A line is what is promised.' };
  const reworded = plan({ criteria: [], rewords: [reword], refers: [] });
  // The plan adds no criterion, so no test may name a new one, as that of the good work does.
  const made = (cases: Case[]): Edit => (put) => {
    put('export.mjs', 'export const lines = [];\n');
    put('report.json', JSON.stringify({ xml: xmlOf(...cases) }));
  };
  const run = scene({ checkRounds: 2 });

  const correct = await sentBack(made([['EXPORT-001: a line', 'skipped']]), reworded, made([['EXPORT-001: a line']]), run);

  assert.match(correct, /- EXPORT-001: "EXPORT-001: a line" skipped/);
  assert.deepEqual(checksOf(run).at(-1).evidence.criteria, [{ id: 'EXPORT-001', tests: [{ name: 'EXPORT-001: a line', outcome: 'passed' }] }]);
  // The round after the verification is given what became of the tests, and is told so.
  const second = implementerTasks(run)[1];
  assert.match(second?.objective ?? '', /after a verification, what became of each of them/);
  assert.deepEqual(second?.inputs.testsOfChanged, (eventsIn(run.file).find((event) => event.type === 'work.verified') as any).tests);
});

test('EVIDENCE-004: a command that failed and left no report gives its output and no complaint about the report', async () => {
  const correct = await sentBack(work({ exit: 1 }));

  assert.equal(correct, 'The check "tests" (node report.mjs) failed:\nthe tests ran\n');
});

test('EVIDENCE-005: a report the check did not write does not count, from the candidate or from an earlier check', async () => {
  const earlier = { name: 'earlier', run: 'node earlier.mjs', timeoutMs: 30_000 };
  const scenes: [Scene, number][] = [
    [scene({ checkRounds: 1 }, { 'report.xml': passing }), 0],
    [scene({ checkRounds: 1, checks: [earlier, reporting] }, { 'earlier.mjs': `import { writeFileSync } from 'node:fs';\nwriteFileSync('report.xml', ${JSON.stringify(passing)});\n` }), 1],
  ];
  for (const [made, check] of scenes) {
    await approved(made);

    await made.steps({ implementer: [work({})] });

    assert.equal(made.run.snapshot().value, 'stopped');
    assert.deepEqual(checksOf(made)[0].evidence, { check, problem: 'The test report report.xml cannot be read: there is no file at this path.', criteria: [] });
  }
});

test('EVIDENCE-006: every review and the judge are given the tests of each criterion, also where a verdict is kept', async () => {
  const made = scene({ acceptance: { mode: 'ask', judges: ['person'] } });
  await approved(made);

  await made.steps({ implementer: [work({ xml: passing }), (put) => put('other.mjs', 'export const other = 1;\n')], reviewer: [faulty, fine] });

  const [first, second] = made.tasks.filter((task) => task.role === 'reviewer');
  const criteria = [{ id: 'EXPORT-002', tests: [{ name: 'EXPORT-002: an empty month', outcome: 'passed' }] }];
  const [before, after] = checksOf(made);
  assert.deepEqual(first?.inputs.tests, { candidate: before.candidate, criteria });
  assert.deepEqual(second?.inputs.verdictsFor, []);
  assert.deepEqual(second?.inputs.tests, { candidate: after.candidate, criteria });
  assert.deepEqual(pendingDecision(made.run)?.evidence.tests, { candidate: after.candidate, criteria });
  assert.deepEqual(after.evidence.criteria, criteria);
});

test('EVIDENCE-007: without a report a check passes on its exit code, and the judge is told without a risk', async () => {
  const said = 'No check of the policy names a test report, so no report shows that the tests of the criteria ran.';
  const asked = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(asked);
  await asked.steps({ implementer: [goodWork], reviewer: [fine] });

  const request = pendingDecision(asked.run);
  assert.equal(request?.evidence.tests, said);
  assert.deepEqual(request?.risks, []);
  assert.equal(checksOf(asked)[0].evidence, undefined);
  assert.equal(asked.tasks.find((task) => task.role === 'reviewer')?.inputs.tests, undefined);

  const auto = changeScene();
  await approved(auto);
  await auto.steps({ implementer: [goodWork], reviewer: [fine] });
  assert.equal(auto.run.snapshot().value, 'integrated');
});

test('EVIDENCE-008: the integration check holds the recorded evidence to the plan, the policy and the candidate', async () => {
  const made = scene();
  await approved(made);
  await made.steps({ implementer: [work({ xml: passing })], reviewer: [fine] });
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
        if (entry.event.type === 'checks.finished') alter(entry.event);
        return JSON.stringify(entry);
      })
      .join('\n') + '\n';

  assert.deepEqual(checked(log).problems, []);

  const lacks = 'the checks the run went on from lack the evidence of the test report';
  const forged: [string, string][] = [
    [altered((event) => void delete event.evidence), lacks],
    [altered((event) => (event.candidate = made.base)), 'the evidence names another candidate than the one that was verified'],
    [altered((event) => (event.evidence.criteria = [])), 'the criteria of the evidence are not the ones the plan adds and rewords'],
    [altered((event) => event.evidence.criteria.push({ id: 'EXPORT-001', tests: [{ name: 'EXPORT-001', outcome: 'passed' }] })), 'the criteria of the evidence are not the ones the plan adds and rewords'],
    [altered((event) => (event.evidence.criteria[0].tests[0].name = 'an empty month')), 'the evidence lists a test for EXPORT-002 whose names do not hold the ID'],
    [altered((event) => (event.evidence.criteria[0].tests = [])), 'the evidence shows EXPORT-002 without a test'],
    [altered((event) => (event.evidence.criteria[0].tests[0].outcome = 'skipped')), 'the evidence shows EXPORT-002 with a test that did not pass'],
    // The log agrees with itself on a criterion that no test file of the candidate names.
    [log.replaceAll('EXPORT-002', 'EXPORT-009'), 'no test file of the candidate names EXPORT-009, which the evidence shows'],
  ];
  for (const [text, problem] of forged) {
    const problems = checked(text).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, `${problem}: ${problems.join('; ')}`);
  }
});
