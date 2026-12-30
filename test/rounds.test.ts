// The rounds of the change flow: failed rounds and rounds with faults are
// counted apart, and a fault the implementer was given is not sent back again.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sameFault } from '../src/flows/faults.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { ada, changeScene, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;
type Finding = { file: string; line?: number; text: string };

const both = { reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }] };
const person = { mode: 'ask', judges: ['person'] };

async function approved(scene: Scene) {
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));
}

const reports = (...findings: Finding[]) => (task: WorkerTask) => ({
  candidate: task.inputs.candidate,
  summary: 'Reviewed.',
  findings: findings.map((finding) => ({ severity: 'fault', ...finding })),
  ...verdicts(task),
  suggestions: [],
});
const clean = reports();
// `verdicts` also answers that each earlier fault is corrected, in a code review too.
const notShown = (reason: string) => (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Judged.', findings: [], ...verdicts(task, 'not shown', reason), suggestions: [] });
const invalid = () => ({ nothing: true });

const header: Finding = { file: 'export.mjs', line: 1, text: 'The file has a header line.' };
const leftover: Finding = { file: 'leftover.mjs', text: 'The file is empty and should be removed.' };

/** Work that fulfils the plan and leaves a file the later rounds do not touch. */
const first: Edit = (put, directory, task) => {
  goodWork(put, directory, task);
  put('leftover.mjs', '\n');
};
/** A round that changes export.mjs and nothing else. */
const next = (mark: string): Edit => (put) => put('export.mjs', `export const lines = []; // ${mark}\n`);
const breaks = (mark: string): Edit => (put) => {
  next(mark)(put, '', undefined as never);
  put('value.txt', 'broken\n');
};
const mends: Edit = (put) => put('value.txt', 'ok\n');

const corrections = (scene: Scene) => scene.tasks.filter((task) => task.role === 'implementer').map((task) => task.inputs.correct);
const risks = (scene: Scene) => pendingDecision(scene.run)?.risks ?? [];
const couldNot = (fault: string) => `The worker could not correct this fault: ${fault}`;

test('CHANGE-060: work that is not valid, a criterion without a test and a review without a result leave every round with faults', async () => {
  const scene = changeScene({ policy: { checkRounds: 4, reviewRounds: 2 } });
  await approved(scene);
  const nothing: Edit = () => {};
  const untested: Edit = (put) => put('export.mjs', 'export const lines = [];\n');

  await scene.steps({ implementer: [nothing, untested, goodWork, next('corrected')], reviewer: [invalid, reports(header), clean] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(corrections(scene).at(-1), ['export.mjs:1: The file has a header line.']);
});

test('CHANGE-060: a round with a fault takes no failed round, and a judge who asks for a change gives both kinds again', async () => {
  const scene = changeScene({ policy: { checkRounds: 2, reviewRounds: 2, acceptance: person } });
  await approved(scene);
  const other: Finding = { file: 'export.mjs', line: 1, text: 'The lines are not exported.' };

  await scene.steps({ implementer: [goodWork, breaks('a'), mends], reviewer: [reports(header), reports(other)] });
  assert.equal(scene.run.snapshot().value, 'accepting');
  answerDecision(scene.run, ada('change', 'Once more.'));
  const third: Finding = { file: 'export.mjs', line: 1, text: 'The month is not named.' };
  await scene.steps({ implementer: [breaks('b'), mends, next('c')], reviewer: [reports(third), clean] });

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(corrections(scene).at(-1), ['export.mjs:1: The month is not named.']);
  assert.deepEqual(risks(scene), []);
});

test('CHANGE-061: a policy that lacks one of the three limits, or gives one below one or not whole, is not valid', async () => {
  for (const name of ['attempts', 'checkRounds', 'reviewRounds']) {
    for (const value of [undefined, 0, 1.5]) {
      const scene = changeScene({ policy: { [name]: value } });

      await assert.rejects(scene.steps({ planner: [plan()] }), /refused/, `${name}: ${value}`);

      assert.equal(scene.run.snapshot().value, 'recording');
      assert.deepEqual(scene.tasks, []);
    }
  }
});

test('CHANGE-061: the limit for plans does not limit the rounds, and the limits for rounds do not limit the plans', async () => {
  const rounds = changeScene({ policy: { attempts: 1, checkRounds: 2, reviewRounds: 2 } });
  await approved(rounds);
  const broken: Edit = (put, directory, task) => {
    goodWork(put, directory, task);
    put('value.txt', 'broken\n');
  };
  await rounds.steps({ implementer: [broken, mends, next('b')], reviewer: [reports(header), clean] });
  assert.equal(rounds.run.snapshot().value, 'integrated');

  const plans = changeScene({ policy: { attempts: 2, checkRounds: 1, reviewRounds: 1 } });
  await plans.steps({ planner: [plan({ goal: 'world-peace' }), plan()] });
  assert.equal(plans.run.snapshot().value, 'approving');
});

test('CHANGE-062: when every fault is repeated, a judge is asked at once, also when rounds with faults are left', async () => {
  const scene = changeScene();
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [first, next('a')], reviewer: [reports(leftover), reports({ ...leftover, text: 'An empty file is left.' })] }), 'waiting');

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.equal(corrections(scene).length, 2);
});

test('CHANGE-062: with a new fault beside a repeated one, the work goes back with the new one alone, also the next time', async () => {
  const scene = changeScene({ policy: both });
  await approved(scene);
  const month: Finding = { file: 'export.mjs', line: 1, text: 'The month is not named.' };

  await scene.steps({
    implementer: [first, next('a'), next('b')],
    reviewer: [reports(leftover), reports(leftover), reports(leftover)],
    'code-reviewer': [clean, reports(month), clean],
  });

  assert.deepEqual(corrections(scene).slice(1), [['leftover.mjs: The file is empty and should be removed.'], ['export.mjs:1: The month is not named.']]);
  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(risks(scene).filter((risk) => risk.startsWith('The worker could not')), [couldNot('leftover.mjs: The file is empty and should be removed.')]);
});

test('CHANGE-063: a fault in a file no round changed is repeated in other words, unless the two reports name different lines', () => {
  const earlier = { file: 'src/a.ts', line: 3, text: 'The name is wrong.' };
  const reworded = { file: 'src/a.ts', text: 'It is named badly.' };

  assert.equal(sameFault(earlier, reworded, []), true);
  assert.equal(sameFault(earlier, { ...reworded, line: 3 }, ['src/other.ts']), true);
  assert.equal(sameFault(earlier, { ...reworded, line: 9 }, []), false);
  assert.equal(sameFault(earlier, reworded, ['src/a.ts']), false);
  assert.equal(sameFault(earlier, { ...reworded, file: 'src/b.ts' }, []), false);
});

test('CHANGE-063: a fault with the same text in the same file, or a criterion still not shown, is repeated also after a change', () => {
  const earlier = { file: 'src/a.ts', line: 3, text: 'The name is wrong.' };

  assert.equal(sameFault(earlier, { file: 'src/a.ts', line: 9, text: '  the NAME is\nwrong. ' }, ['src/a.ts']), true);
  assert.equal(sameFault(earlier, { ...earlier, file: 'src/b.ts' }, []), false);
  assert.equal(sameFault({ criterion: 'EXPORT-002', reason: 'No test.' }, { criterion: 'EXPORT-002', reason: 'The test is empty.' }, ['src/a.ts']), true);
  assert.equal(sameFault({ criterion: 'EXPORT-002', reason: 'No test.' }, { criterion: 'EXPORT-003', reason: 'No test.' }, []), false);
});

test('CHANGE-063: the changes of every round since the last reviewed candidate count, and a replay gives the same answer', async () => {
  const scene = changeScene();
  await approved(scene);

  // export.mjs is changed in the round that fails its check, not in the one after it.
  await scene.steps({ implementer: [goodWork, breaks('a'), mends, next('b')], reviewer: [reports(header), reports({ ...header, text: 'A heading comes first.' }), clean] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(corrections(scene).at(-1), ['export.mjs:1: A heading comes first.']);
  const state = scene.run.snapshot().value;
  scene.restart();
  assert.equal(scene.run.snapshot().value, state);
});

test('CHANGE-048 and CHANGE-052: after a moved base a fault that was given before counts as new and is sent back', async () => {
  const goal: [string, string] = ['docs/goals/fast-month-end.md', '# The month end takes an hour\n'];
  const cases: { name: string; moved: [string, string][]; corrected: Edit[] }[] = [
    { name: 'the base changed the file of the fault', moved: [['export.mjs', 'export const lines = null;\n\n\n\n\n\n\n\n// the end\n'], goal], corrected: [] },
    { name: 'the base left the file of the fault alone', moved: [['elsewhere.txt', 'someone else\n'], goal], corrected: [] },
    // The base touches nothing the reviews rest on, and the check fails on the updated candidate.
    { name: 'a correction ended the carry-over', moved: [['value.txt', 'broken\n']], corrected: [mends] },
  ];
  for (const { name, moved, corrected } of cases) {
    const scene = changeScene({ policy: { acceptance: person, reviewRounds: 2 } });
    scene.repository.write('export.mjs', 'export const lines = null;\n\n\n\n\n\n\n\n// end\n');
    scene.repository.commit('An export');
    await approved(scene);
    const top: Edit = (put) => {
      put('export.mjs', 'export const lines = [];\n\n\n\n\n\n\n\n// end\n');
      put('test/empty-month.test.mjs', '// EXPORT-002\n');
    };
    // The fault is reported again and is repeated, so the judge accepts a result with a fault that was given before.
    await scene.steps({ implementer: [top, (put) => put('test/more.test.mjs', '// EXPORT-002\n')], reviewer: [reports(header), reports(header)] });
    for (const [path, text] of moved) scene.repository.write(path, text);
    scene.repository.commit('Another change');
    answerDecision(scene.run, ada('accept'));

    // The same words as before the move: the fault is sent back, and the corrected candidate is reviewed.
    await scene.steps({ reviewer: [reports(header), clean], implementer: [...corrected, next('a')] });

    assert.equal(scene.run.snapshot().value, 'accepting', name);
    assert.equal(corrections(scene).length, 3 + corrected.length, name);
    assert.deepEqual(corrections(scene).at(-1), ['export.mjs:1: The file has a header line.'], name);
    assert.deepEqual(risks(scene), [], name);
  }
});

test('CHANGE-064: a judge is told each repeated fault as a risk of its own, and no other fault so', async () => {
  const scene = changeScene({ policy: { ...both, reviewRounds: 2 } });
  await approved(scene);
  const month: Finding = { file: 'export.mjs', line: 1, text: 'The month is not named.' };

  await scene.steps({ implementer: [first, next('a')], reviewer: [notShown('The test is empty.'), notShown('It still checks nothing.')], 'code-reviewer': [reports(leftover), reports(leftover, month)] });

  assert.deepEqual(risks(scene), [
    'The reviews report 3 faults that the rounds of work did not correct.',
    couldNot('EXPORT-002 is not shown: It still checks nothing.'),
    couldNot('leftover.mjs: The file is empty and should be removed.'),
  ]);

  // The judge who asks for a change sends the repeated faults along with the reason.
  answerDecision(scene.run, ada('change', 'Empty the file.'));
  await scene.steps({ implementer: [next('b')], reviewer: [clean], 'code-reviewer': [clean] });
  assert.deepEqual(corrections(scene).at(-1), [
    'The judge asked for a change: Empty the file.',
    'EXPORT-002 is not shown: It still checks nothing.',
    'leftover.mjs: The file is empty and should be removed.',
    'export.mjs:1: The month is not named.',
  ]);
  assert.equal(eventsIn(scene.file).at(-1)?.type, 'change.integrated');
});
