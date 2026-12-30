// What becomes of the tests of a criterion a plan rewords or retires, with
// simulated workers.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { flows } from '../src/flows/index.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { ada, changeScene, faulty, fine, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;

const asked = { acceptance: { mode: 'ask', judges: ['person'] } };
const FILE = 'test/export.test.mjs';
const PLAIN = 'test/cases.txt';

const spec = (...ids: string[]) =>
  `# Export\n\nFor the accountant.\n\n## Acceptance criteria\n\n${ids.map((id) => `### ${id}: Criterion ${id.slice(-1)}\n\nIt holds.`).join('\n\n')}\n`;

/** A test on one line, so that its line in a file is its place among the others. */
const one = (name: string, body: string) => `test('${name}', () => { ${body}(); });`;
const file = (...lines: string[]) => `${lines.join('\n')}\n`;

function scene(files: Record<string, string>, ids = ['EXPORT-001'], policy: Record<string, unknown> = asked) {
  return changeScene({ policy, files: { 'docs/specs/export.md': spec(...ids), ...files } });
}

const reword = (behavior: 'changes' | 'text only') => ({ id: 'EXPORT-001', title: 'Every invoice has a line', text: 'Each invoice has one line.', behavior, reason: 'A line is what is promised.' });
const rewording = (behavior: 'changes' | 'text only') => plan({ criteria: [], rewords: [reword(behavior)], refers: [] });
const retiring = () => plan({ criteria: [], retires: [{ id: 'EXPORT-001', reason: 'Nobody needs it.' }], refers: [] });

/** Work that writes the behavior and the given files. */
const work =
  (files: Record<string, string> = {}, remove: string[] = []): Edit =>
  (put) => {
    put('export.mjs', `export const lines = []; // ${Object.keys(files).join(' ')}\n`);
    for (const [path, text] of Object.entries(files)) put(path, text);
    return remove;
  };

async function approved(made: Scene, proposed: unknown) {
  await made.steps({ planner: [proposed] });
  answerDecision(made.run, ada('approve'));
}

const eventsOf = (made: Scene, type: string) => eventsIn(made.file).filter((event) => event.type === type) as any[];
const evidenceOf = (made: Scene) => (pendingDecision(made.run)?.evidence ?? {}) as Record<string, any>;
const tasksOf = (made: Scene, role: string): WorkerTask[] => made.tasks.filter((task) => task.role === role);
const implementerIsTold = (made: Scene, what: RegExp) => assert.match(tasksOf(made, 'implementer')[0]?.objective ?? '', what);
const ABOUT_THE_TESTS = /Under testsOfChanged are the tests that name a criterion the plan rewords or retires, or, after a verification, what became of each of them\./;

test('CHANGE-072: a plan says of each rewording whether the behavior changes, and everyone who judges or works on it is told', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001: a line', 'a')) });
  const { behavior: _, ...silent } = reword('text only');

  await made.steps({ planner: [plan({ criteria: [], rewords: [silent], refers: [] }), plan({ criteria: [], rewords: [{ ...silent, behavior: 'perhaps' }], refers: [] }), rewording('text only')] });

  const failed = eventsOf(made, 'task.failed');
  assert.equal(failed.length, 2);
  for (const each of failed) assert.match(each.issues.join('\n'), /behavior/);
  assert.equal(evidenceOf(made).changed[0].behavior, 'text only');

  answerDecision(made.run, ada('approve'));
  await made.steps({ implementer: [work()], reviewer: [fine] });

  const told = [tasksOf(made, 'implementer')[0]?.inputs, tasksOf(made, 'reviewer')[0]?.inputs, evidenceOf(made)];
  for (const given of told) {
    const [changed] = (given as { changed: any[] }).changed;
    assert.deepEqual([changed.behavior, changed.old.text, changed.new.text], ['text only', 'It holds.', 'Each invoice has one line.']);
  }
});

test('CHANGE-073: the judge of the plan and the implementer are told which tests name the criteria, and after a verification what became of them', async () => {
  const made = scene(
    { [FILE]: file(one('EXPORT-001: every invoice', 'a'), `describe('EXPORT-001 group', () => {\n  ${one('the last one', 'b')}\n});`), [PLAIN]: 'EXPORT-001\n' },
    ['EXPORT-001', 'EXPORT-002'],
  );
  const named = [
    {
      id: 'EXPORT-001',
      tests: [{ file: PLAIN }, { file: FILE, line: 1, name: 'EXPORT-001: every invoice' }, { file: FILE, line: 3, name: 'EXPORT-001 group > the last one' }],
    },
    { id: 'EXPORT-002', tests: [] },
  ];
  await made.steps({ planner: [plan({ criteria: [], rewords: [reword('text only')], retires: [{ id: 'EXPORT-002', reason: 'Nobody needs it.' }], refers: [] })] });
  assert.deepEqual(evidenceOf(made).testsOfChanged, named);
  answerDecision(made.run, ada('approve'));

  await made.steps({ implementer: [work({ 'test/new.test.mjs': file(one('EXPORT-002: header', 'c')) }), work({}, ['test/new.test.mjs'])], reviewer: [fine] });

  const [first, second] = tasksOf(made, 'implementer');
  assert.deepEqual(first?.inputs.testsOfChanged, named);
  assert.deepEqual(second?.inputs.testsOfChanged, eventsOf(made, 'work.verified')[0].tests);
  assert.deepEqual((second?.inputs.testsOfChanged as any[])[1], {
    id: 'EXPORT-002', change: 'retired', tests: [], added: [{ file: 'test/new.test.mjs', line: 1, name: 'EXPORT-002: header' }],
  });
});

test('CHANGE-074: the log holds one outcome for each test of the base that names a reworded criterion, and the tests that are new', async () => {
  const made = scene({
    [FILE]: file(one('EXPORT-001: kept', 'a'), one('EXPORT-001: moved', 'b'), one('EXPORT-001: altered', 'c'), one('EXPORT-001: unnamed', 'd'), one('EXPORT-001: removed', 'e')),
    [PLAIN]: 'EXPORT-001\n',
  });
  await approved(made, rewording('text only'));

  await made.steps({
    implementer: [
      work({
        [FILE]: file(one('EXPORT-001: kept', 'a'), one('EXPORT-001: altered', 'c2'), one('unnamed', 'd2'), one('EXPORT-001: brand new', 'f')),
        'test/other.test.mjs': file(one('EXPORT-001: moved', 'b')),
      }),
    ],
    reviewer: [fine],
  });

  implementerIsTold(made, ABOUT_THE_TESTS);
  const at = (line: number, name: string, path = FILE) => ({ file: path, line, name });
  const none = { named: [], untested: [], names: [] };
  assert.deepEqual(eventsOf(made, 'work.verified')[0].tests, [
    {
      id: 'EXPORT-001',
      change: 'reworded',
      behavior: 'text only',
      tests: [
        { file: PLAIN, outcome: 'kept', now: { file: PLAIN } },
        { ...at(1, 'EXPORT-001: kept'), outcome: 'kept', now: at(1, 'EXPORT-001: kept') },
        { ...at(2, 'EXPORT-001: moved'), outcome: 'moved', now: at(1, 'EXPORT-001: moved', 'test/other.test.mjs') },
        { ...at(3, 'EXPORT-001: altered'), outcome: 'altered', now: at(2, 'EXPORT-001: altered'), text: "test('EXPORT-001: altered', () => { c(); })" },
        { ...at(4, 'EXPORT-001: unnamed'), outcome: 'no longer names it', now: at(3, 'unnamed'), text: "test('EXPORT-001: unnamed', () => { d(); })", dropped: none },
        { ...at(5, 'EXPORT-001: removed'), outcome: 'removed', text: "test('EXPORT-001: removed', () => { e(); })", dropped: none },
      ],
      added: [at(4, 'EXPORT-001: brand new')],
    },
  ]);
});

test('CHANGE-074: a file in place of a test gets its outcome by its path, its content and whether it holds the ID', async () => {
  const cases: [string, Edit, string][] = [
    ['moved', work({ 'test/moved.txt': 'EXPORT-001\n' }, [PLAIN]), 'moved'],
    ['altered', work({ [PLAIN]: 'EXPORT-001 again\n' }), 'altered'],
    ['no ID', work({ [PLAIN]: 'nothing\n', 'test/more.txt': 'EXPORT-001 too\n' }), 'no longer names it'],
    ['removed', work({ 'test/more.txt': 'EXPORT-001 too\n' }, [PLAIN]), 'removed'],
  ];
  for (const [name, edit, outcome] of cases) {
    const made = scene({ [FILE]: '// nothing\n', [PLAIN]: 'EXPORT-001\n' });
    await approved(made, rewording('text only'));

    await made.steps({ implementer: [edit], reviewer: [fine] });

    implementerIsTold(made, ABOUT_THE_TESTS);
    const [found] = eventsOf(made, 'work.verified')[0].tests[0].tests;
    assert.deepEqual([found.file, found.outcome], [PLAIN, outcome], name);
  }
});

test('CHANGE-074: a name of nothing but IDs is the same name apart from acceptance IDs', async () => {
  const group = (...lines: string[]) => `describe('group', () => {\n  ${lines.join('\n  ')}\n});\n`;
  // Each keeps the body of neither, and the new ones stand in the other order, so that the exact name decides first.
  const made = scene({ [FILE]: group(one('EXPORT-001', 'a'), one('EXPORT-002', 'b')) }, ['EXPORT-001', 'EXPORT-002', 'EXPORT-003']);
  await approved(made, retiring());

  await made.steps({ implementer: [work({ [FILE]: group(one('EXPORT-002', 'b2'), one('EXPORT-003', 'a2')) })], reviewer: [fine] });

  const [found] = eventsOf(made, 'work.verified')[0].tests;
  assert.deepEqual(found.tests, [
    {
      file: FILE,
      line: 2,
      name: 'group > EXPORT-001',
      outcome: 'no longer names it',
      now: { file: FILE, line: 3, name: 'group > EXPORT-003' },
      text: "test('EXPORT-001', () => { a(); })",
      dropped: { named: [], untested: [], names: ['EXPORT-003'] },
    },
  ]);
});

test('CHANGE-058: a run that stops on a test of a retired criterion says so, and not that a new criterion lacks a test', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001: a line', 'a')) }, ['EXPORT-001'], { ...asked, checkRounds: 1 });
  await approved(made, retiring());

  await made.steps({ implementer: [work()] });

  assert.equal(made.run.snapshot().value, 'stopped');
  assert.equal(
    eventsIn(made.file).at(-1)?.reason,
    `The tests still do not follow the criteria, and the rounds the policy allows are used.\n${FILE} names EXPORT-001, which is retired`,
  );
});

test('CHANGE-075: a rewording that changes the behavior goes back while every test has the text of one of the base, also under a new name', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001: a line', 'a')) });
  await approved(made, rewording('changes'));
  const renamed = one('EXPORT-001: a line each', 'a');

  await made.steps({ implementer: [work({ [FILE]: file(renamed) }), work({ [FILE]: file(renamed, one('EXPORT-001: one each', 'b')) })], reviewer: [fine] });

  implementerIsTold(made, /A reworded criterion whose behavior changes needs a test that names it and whose text, apart from its name, no test of the base has; a new name alone is not enough\./);
  const problem = `EXPORT-001: the plan says that its behavior changes, and every test that names it has, apart from its name, the text of a test of the base: "EXPORT-001: a line each" in ${FILE}, line 1`;
  assert.deepEqual(eventsOf(made, 'work.verified')[0].linkProblems, [problem]);
  assert.deepEqual(tasksOf(made, 'implementer')[1]?.inputs.correct, [problem]);
  // The old test that was kept beside the new one does not send the work back.
  assert.deepEqual(eventsOf(made, 'work.verified')[1].linkProblems, []);
  assert.equal(made.run.snapshot().value, 'accepting');
});

test('CHANGE-075: a file in place of its tests is enough when it is new or changed, and a corrected text sends nothing back', async () => {
  const cases: ['changes' | 'text only', Edit, number][] = [
    ['changes', work(), 1],
    ['changes', work({ [PLAIN]: 'EXPORT-001 more\n' }), 0],
    ['changes', work({ 'test/new.txt': 'EXPORT-001 new\n' }), 0],
    ['text only', work(), 0],
    // Changed to what another test file of the base holds, or added as a copy of one: both are enough.
    ['changes', work({ [PLAIN]: 'EXPORT-001 other\n' }), 0],
    ['changes', work({ 'test/copy.txt': 'EXPORT-001\n' }), 0],
    // Only moved: a new name alone is not enough.
    ['changes', work({ 'test/moved.txt': 'EXPORT-001\n' }, [PLAIN]), 1],
  ];
  for (const [behavior, edit, problems] of cases) {
    const made = scene({ [FILE]: '// nothing\n', [PLAIN]: 'EXPORT-001\n', 'test/other.txt': 'EXPORT-001 other\n' }, ['EXPORT-001'], { ...asked, checkRounds: 1 });
    await approved(made, rewording(behavior));

    await made.steps({ implementer: [edit], reviewer: [fine] });

    assert.equal(eventsOf(made, 'work.verified')[0].linkProblems.length, problems);
    assert.equal(made.run.snapshot().value, problems === 0 ? 'accepting' : 'stopped');
    // A run that stops on kept tests says so, and not that a new criterion lacks a test.
    if (problems > 0) {
      assert.match(String(eventsIn(made.file).at(-1)?.reason), /^The tests still do not follow the criteria, and the rounds the policy allows are used\.\nEXPORT-001: the plan says that its behavior changes/);
    }
  }
});

test('CHANGE-076: the judge is told which tests of a changed criterion were removed or no longer name it', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001 EXPORT-002: header', 'a'), one('EXPORT-001 EXPORT-003: total', 'b')) }, ['EXPORT-001', 'EXPORT-002', 'EXPORT-003']);
  await approved(made, retiring());

  await made.steps({ implementer: [work({ [FILE]: file(one('EXPORT-003: total', 'b')) })], reviewer: [fine] });

  implementerIsTold(made, ABOUT_THE_TESTS);
  const risks = pendingDecision(made.run)?.risks.filter((risk) => risk.startsWith('Tests of'));
  assert.deepEqual(risks, [
    `Tests of EXPORT-001, which was retired, were dropped: "EXPORT-001 EXPORT-002: header" in ${FILE} was removed; other criteria it named: EXPORT-002 (no test names EXPORT-002 any more); criteria it names now: none. ` +
      `"EXPORT-001 EXPORT-003: total" in ${FILE} no longer names it; other criteria it named: EXPORT-003; criteria it names now: EXPORT-003.`,
  ]);
});

test('CHANGE-077: every review and the judge are given what became of the tests, and the plan review is asked to hold them to the criteria', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001: a line', 'a')) }, ['EXPORT-001'], { ...asked, reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }] });
  await approved(made, rewording('text only'));

  await made.steps({ implementer: [work(), work({ 'other.txt': 'corrected\n' })], reviewer: [faulty, fine], 'code-reviewer': [fine, fine] });

  const records = eventsOf(made, 'work.verified').map((event) => event.tests);
  for (const role of ['reviewer', 'code-reviewer']) {
    assert.deepEqual(tasksOf(made, role).map((task) => task.inputs.testsOfChanged), records, role);
    assert.ok(tasksOf(made, role)[1]?.inputs.since, role);
  }
  assert.deepEqual(evidenceOf(made).testsOfChanged, records[1]);
  for (const task of tasksOf(made, 'reviewer')) {
    assert.match(task.objective, /Hold each kept or moved test of a reworded criterion against its new text, and do not give a verdict of shown because such a test passes when the test does not show the new text\./);
    assert.match(task.objective, /Report a fault when a test that was removed or no longer names its criterion showed behavior that an accepted criterion still promises and no remaining test shows\./);
  }
});

test('CHANGE-078: the integration check holds what became of the tests to the repository', async () => {
  const made = scene({ [FILE]: file(one('EXPORT-001: a line', 'a'), one('EXPORT-001: another', 'b')) });
  await approved(made, rewording('text only'));
  await made.steps({ implementer: [work({ [FILE]: file(one('EXPORT-001: a line', 'a2'), one('EXPORT-001: another', 'b')) })], reviewer: [fine] });
  answerDecision(made.run, ada('accept'));
  await made.steps();
  assert.equal(made.run.snapshot().value, 'integrated');
  implementerIsTold(made, ABOUT_THE_TESTS);
  const log = readFileSync(made.file, 'utf8');

  const checkerOf = (of: Scene) => (text: string) => {
    writeFileSync(of.file, text);
    of.repository.git('add', '--force', '.automa/runs');
    of.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
    return checkIntegration({ repository: of.repository.directory, flows, candidate: 'main', base: of.base });
  };
  const checked = checkerOf(made);
  const alteredIn = (of: string, type: string, alter: (event: any) => void) =>
    of
      .trimEnd()
      .split('\n')
      .map((line) => {
        const entry = JSON.parse(line);
        if (entry.event.type === type) alter(entry.event);
        return JSON.stringify(entry);
      })
      .join('\n') + '\n';
  const altered = (type: string, alter: (event: any) => void) => alteredIn(log, type, alter);

  assert.deepEqual(checked(log).problems, []);

  const record = 'what became of the tests of the reworded and retired criteria is not what is recorded';
  const verified = (alter: (tests: any[]) => void) => altered('work.verified', (event) => alter(event.tests[0].tests));
  const forged: [string, string][] = [
    [verified((tests) => void tests.pop()), record],
    [verified((tests) => void tests.push({ ...tests[1], line: 9 })), record],
    [verified((tests) => (tests[0].outcome = 'kept')), record],
    [verified((tests) => (tests[0].now.line = 9)), record],
    [verified((tests) => (tests[0].text = 'another')), record],
    [altered('plan.checked', (event) => event.tests[0].tests.pop()), 'the tests of the base that name the reworded and retired criteria are not the ones recorded'],
  ];
  for (const [text, problem] of forged) {
    const problems = checked(text).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, `${problem}: ${problems.join('; ')}`);
  }

  // A log that leaves out why work was sent back would have gone on with it.
  const wrong = 'what is wrong between the criteria and the tests is not what is recorded';
  const sentBack: [unknown, Edit, Edit][] = [
    [rewording('changes'), work({ [FILE]: file(one('EXPORT-001: renamed', 'a')) }), work({ [FILE]: file(one('EXPORT-001: renamed', 'b')) })],
    [retiring(), work(), work({ [FILE]: '// nothing\n' })],
  ];
  for (const [proposed, first, second] of sentBack) {
    const other = scene({ [FILE]: file(one('EXPORT-001: a line', 'a')) });
    await approved(other, proposed);
    await other.steps({ implementer: [first, second], reviewer: [fine] });
    answerDecision(other.run, ada('accept'));
    await other.steps();
    const own = readFileSync(other.file, 'utf8');
    const check = checkerOf(other);
    assert.deepEqual(check(own).problems, []);

    const problems = check(alteredIn(own, 'work.verified', (event) => (event.linkProblems = []))).logs[0]?.problems ?? [];

    assert.equal(problems.some((each) => each.endsWith(wrong)), true, problems.join('; '));
  }
});
