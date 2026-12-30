// A review of a correction: what it is asked, what is kept from earlier
// reviews, and what a judge and the integration check see of it, with
// simulated workers.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { flows } from '../src/flows/index.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { correctionOf } from '../src/runtime/change.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { ada, answers, changeScene, goodWork, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;
type Given = { verdict?: string; files?: string[]; findings?: { severity: string; file: string; line?: number; text: string }[]; answer?: string; why?: string };

const both = { reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }] };
const asked = { acceptance: { mode: 'ask', judges: ['person'] } };

/** A review that gives the verdicts it is asked for, on the files named, and answers every earlier fault. */
const review =
  ({ verdict = 'shown', files = ['export.mjs'], findings = [], answer = 'corrected', why = 'It was looked at.' }: Given = {}) =>
  (task: WorkerTask) => {
    const ids = (task.inputs.verdictsFor as string[] | undefined) ?? ['EXPORT-002'];
    return {
      candidate: task.inputs.candidate,
      summary: 'Reviewed.',
      findings,
      ...answers(task, answer, why),
      ...(task.result === 'plan-review.returned' ? { verdicts: ids.map((id) => ({ id, verdict, reason: 'As seen.', files })) } : {}),
      suggestions: [],
    };
  };
const fault = (text: string, file = 'export.mjs') => ({ severity: 'fault', file, line: 1, text });
const remark = (text: string, file: string) => ({ severity: 'remark', file, text });

/** Work that fulfils the plan, with two files that the verdicts and remarks can rest on. */
const first: Edit = (put, directory, task) => {
  goodWork(put, directory, task);
  put('side.mjs', 'export const side = 1;\n');
  put('notes.txt', 'notes\n');
};
const touches = (path: string, text = `// ${path}\nchanged\n`): Edit => (put) => put(path, text);

async function approved(scene: Scene) {
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));
}

const tasksOf = (scene: Scene, role: string) => scene.tasks.filter((task) => task.role === role);
const evidenceOf = (scene: Scene) => (pendingDecision(scene.run)?.evidence ?? {}) as Record<string, any>;

/** One round of correction after a fault, with the first plan verdict made on `files`. */
async function corrected(work: Edit, files: string[], verdict = 'shown') {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  await scene.steps({ implementer: [first, work], reviewer: [review({ verdict, files, findings: [fault('A header line.', 'notes.txt')] }), review()] });
  return scene;
}

test('CHANGE-065: a verdict of shown is kept while its files and the tests that name the criterion are unchanged', async () => {
  const kept = await corrected(touches('notes.txt'), ['export.mjs', 'side.mjs']);
  const [, second] = tasksOf(kept, 'reviewer');
  assert.deepEqual(second?.inputs.verdictsFor, []);
  assert.equal(kept.run.snapshot().value, 'accepting');

  // A test that does not name the criterion changes nothing.
  const other = await corrected(touches('test/other.test.mjs', '// EXPORT-001\n'), ['export.mjs']);
  assert.deepEqual(tasksOf(other, 'reviewer')[1]?.inputs.verdictsFor, []);
});

test('CHANGE-065: the verdict is asked for again when a file or a test of it was changed, added or removed, when it names a file the candidate lacks, and when it was not shown', async () => {
  const cases: [string, Edit, string[], string][] = [
    ['a named file changed', touches('side.mjs'), ['export.mjs', 'side.mjs'], 'shown'],
    ['a test that names the criterion added', touches('test/more.test.mjs', '// EXPORT-002\n'), ['export.mjs'], 'shown'],
    ['a test that names the criterion changed', touches('test/empty-month.test.mjs', '// EXPORT-002 again\n'), ['export.mjs'], 'shown'],
    ['a file the candidate does not have', touches('notes.txt'), ['export.mjs', 'nowhere.mjs'], 'shown'],
    ['a named file that the correction adds', touches('late.mjs'), ['late.mjs'], 'shown'],
    ['not verified', touches('notes.txt'), ['export.mjs'], 'not verified'],
    ['not shown', touches('notes.txt'), ['export.mjs'], 'not shown'],
  ];
  for (const [name, work, files, verdict] of cases) {
    const scene = await corrected(work, files, verdict);
    assert.deepEqual(tasksOf(scene, 'reviewer')[1]?.inputs.verdictsFor, ['EXPORT-002'], name);
  }
});

test('CHANGE-059: the verdict of a reworded criterion is kept or asked for again as that of an added one', async () => {
  const reword = { id: 'EXPORT-001', title: 'Every invoice has a line', text: 'Each invoice of the month has one line.', behavior: 'text only', reason: 'A line is what is promised.' };
  const judged =
    (findings: { severity: string; file: string; text: string }[]) =>
    (task: WorkerTask) => {
      const ids = (task.inputs.verdictsFor as string[] | undefined) ?? ['EXPORT-001'];
      return { ...review({ findings })(task), verdicts: ids.map((id) => ({ id, verdict: 'shown', reason: 'As seen.', files: ['export.mjs'] })) };
    };
  for (const [path, expected] of [['notes.txt', []], ['export.mjs', ['EXPORT-001']]] as const) {
    const scene = changeScene({ policy: asked });
    await scene.steps({ planner: [plan({ criteria: [], rewords: [reword], refers: [] })] });
    answerDecision(scene.run, ada('approve'));

    // The plan adds no criterion, so no test may name a new one, as that of `goodWork` does.
    const work: Edit = (put) => {
      put('export.mjs', 'export const lines = [];\n');
      put('side.mjs', 'export const side = 1;\n');
      put('notes.txt', 'notes\n');
    };
    await scene.steps({ implementer: [work, touches(path)], reviewer: [judged([fault('A header line.', 'side.mjs')]), judged([])] });

    const [whole, correction] = tasksOf(scene, 'reviewer').map((task) => task.objective);
    assert.match(whole ?? '', /^Review the changes of the candidate against the approved plan.*a reworded one held against its new text/, path);
    assert.match(correction ?? '', /^Review a correction of the candidate against the approved plan.*a reworded one held against its new text/, path);
    assert.deepEqual(tasksOf(scene, 'reviewer')[1]?.inputs.verdictsFor, expected, path);
    assert.equal(scene.run.snapshot().value, 'accepting', path);
  }
});

test('CHANGE-066: a remark is kept while its file is unchanged, and left out when the file changed', async () => {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  const findings = [fault('A header line.'), remark('About the side.', 'side.mjs'), remark('About the notes.', 'notes.txt')];

  // Another line than the first fault, so it is new and goes back.
  const another = { ...fault('Another.'), line: 2 };
  await scene.steps({ implementer: [first, touches('notes.txt'), touches('export.mjs')], reviewer: [review({ findings }), review({ findings: [another] }), review()] });

  const texts = evidenceOf(scene).reviews.plan.findings.map((finding: { text: string }) => finding.text);
  assert.deepEqual(texts, ['About the side.']);
});

test('CHANGE-067: a review of a correction is asked about the faults of its own kind, and answers each once', async () => {
  const scene = changeScene({ policy: { ...both, checkRounds: 4 } });
  await approved(scene);
  const answering = (names: string[]) => (task: WorkerTask) => ({ ...review()(task), earlier: names.map((name) => ({ fault: name, answer: 'corrected', reason: 'It is.' })) });

  await scene.steps({
    implementer: [first, touches('notes.txt')],
    reviewer: [review({ findings: [fault('The plan fault.'), remark('A remark.', 'side.mjs')] }), answering([]), answering(['F1', 'F1']), answering(['F1', 'F2']), review()],
    'code-reviewer': [review({ findings: [fault('The code fault.')] }), review()],
  });

  const given = (role: string) => (tasksOf(scene, role).at(-1)?.inputs.earlier as { fault: string; text: string }[]).map(({ fault, text }) => [fault, text]);
  assert.deepEqual(given('reviewer'), [['F1', 'The plan fault.']]);
  assert.deepEqual(given('code-reviewer'), [['F1', 'The code fault.']]);
  assert.deepEqual(
    eventsIn(scene.file).filter((event) => event.type === 'task.failed').map((event) => event.issues),
    [['earlier: the earlier fault F1 has no answer'], ['earlier: the earlier fault F1 has more than one answer'], ['earlier: "F2" is not an earlier fault the review was asked about']],
  );
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-067: a code review of a correction whose answers are not valid is asked again with what was wrong', async () => {
  const scene = changeScene({ policy: both });
  await approved(scene);
  const unanswered = (task: WorkerTask) => ({ ...review()(task), earlier: [] });

  await scene.steps({
    implementer: [first, touches('notes.txt')],
    reviewer: [review(), review()],
    'code-reviewer': [review({ findings: [fault('The code fault.')] }), unanswered, review()],
  });

  const [, refused, again] = tasksOf(scene, 'code-reviewer');
  assert.equal(refused?.inputs.correct, undefined);
  assert.deepEqual(again?.inputs.correct, ['earlier: the earlier fault F1 has no answer']);
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-065: an ID of a verdict is compared with the tests as text and not read as a pattern', async () => {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  await scene.steps({ implementer: [first], reviewer: [review()] });
  const since = String(tasksOf(scene, 'reviewer')[0]?.inputs.candidate);
  const { repository } = scene;
  repository.git('checkout', '--quiet', since);
  repository.write('test/more.test.mjs', '// EXPORT-002\n');
  const candidate = repository.commit('A test that names the criterion');

  const ids = ['EXPORT-002', 'EXPORT-.*', '(', '(E+)+X'];
  const verdicts = ids.map((id) => ({ id, candidate: since, files: ['export.mjs'] }));
  const { kept } = correctionOf(repository.directory, { since, candidate, verdicts, tests: ['test/**'] });

  assert.deepEqual(kept, ['(', '(E+)+X', 'EXPORT-.*']);
});

test('CHANGE-065: a verdict is not kept when a file it names, or a test that names the criterion, was removed', async () => {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  await scene.steps({ implementer: [first], reviewer: [review()] });
  // The work only added files, so the judge is told of no risk.
  assert.deepEqual(pendingDecision(scene.run)?.risks, []);
  const since = String(tasksOf(scene, 'reviewer')[0]?.inputs.candidate);
  const { repository } = scene;
  const verdicts = [{ id: 'EXPORT-002', candidate: since, files: ['export.mjs', 'side.mjs'] }];

  for (const [removed, files] of [['side.mjs', ['export.mjs', 'side.mjs']], ['test/empty-month.test.mjs', ['export.mjs']]] as const) {
    repository.git('checkout', '--quiet', since);
    repository.git('rm', '--quiet', removed);
    const candidate = repository.commit(`Remove ${removed}`);

    const correction = correctionOf(repository.directory, { since, candidate, verdicts: [{ ...verdicts[0]!, files: [...files] }], tests: ['test/**'] });

    assert.deepEqual(correction, { since, files: [removed], removed: [removed], kept: [] }, removed);
  }
});

test('CHANGE-070: a candidate that is not the full hash of a commit never reaches Git', async () => {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  await scene.steps({ implementer: [first], reviewer: [review()] });
  const commit = String(tasksOf(scene, 'reviewer')[0]?.inputs.candidate);
  const { repository } = scene;

  for (const forged of ['--output=forged.txt', 'main', commit.slice(0, 12), '']) {
    const given = [
      { since: forged, candidate: commit, verdicts: [] },
      { since: commit, candidate: forged, verdicts: [] },
      { since: commit, candidate: commit, verdicts: [{ id: 'EXPORT-002', candidate: forged, files: ['export.mjs'] }] },
    ];
    for (const each of given) assert.throws(() => correctionOf(repository.directory, { ...each, tests: ['test/**'] }), /is not the full hash of a commit/, forged);
  }
  assert.equal(existsSync(join(repository.directory, 'forged.txt')), false);
});

test('CHANGE-067: a fault that was repeated and not sent back is still asked about in the next review', async () => {
  const scene = changeScene();
  await approved(scene);

  await scene.steps({
    // The first fault is in export.mjs, which no correction changes, so it is repeated. The second is new.
    implementer: [first, touches('notes.txt'), touches('side.mjs')],
    reviewer: [review({ findings: [fault('A header line.')] }), review({ answer: 'not corrected', why: 'It is still there.', findings: [fault('Another.', 'side.mjs')] }), review()],
  });

  assert.deepEqual(tasksOf(scene, 'implementer')[2]?.inputs.correct, ['side.mjs:1: Another.']);
  const earlier = tasksOf(scene, 'reviewer')[2]?.inputs.earlier as { file: string; text: string }[];
  assert.deepEqual(earlier.map(({ file, text }) => [file, text]).sort(), [['export.mjs', 'A header line.'], ['side.mjs', 'Another.']]);
});

test('CHANGE-067: a fault that is not corrected is reported again, goes back with its text and the reason, and is asked about once more', async () => {
  const scene = changeScene();
  await approved(scene);

  await scene.steps({
    // The fault is in export.mjs, which the first correction changes and the second leaves alone.
    implementer: [first, touches('export.mjs'), touches('notes.txt')],
    reviewer: [review({ findings: [fault('A header line.')] }), review({ answer: 'not corrected', why: 'It is still there.' }), review({ answer: 'not corrected', why: 'No better.' })],
  });

  assert.deepEqual(tasksOf(scene, 'implementer')[2]?.inputs.correct, ['export.mjs:1: A header line. (not corrected: It is still there.)']);
  assert.deepEqual(tasksOf(scene, 'reviewer')[2]?.inputs.earlier, [{ fault: 'F1', file: 'export.mjs', line: 1, text: 'A header line.', notCorrected: 'It is still there.' }]);
  // In a file nobody changed it is repeated, so it is not sent back and a judge is asked.
  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(pendingDecision(scene.run)?.risks, [
    'The review reports 1 fault that the rounds of work did not correct.',
    'The worker could not correct this fault: export.mjs:1: A header line. (not corrected: No better.)',
  ]);
});

test('CHANGE-068: a judge sees which candidate each finding and verdict was made on, and what the last reviews compared', async () => {
  const scene = changeScene({ policy: asked });
  await approved(scene);
  await scene.steps({
    implementer: [first, touches('notes.txt')],
    reviewer: [review({ findings: [fault('A header line.'), remark('About the side.', 'side.mjs')] }), review({ findings: [remark('New.', 'notes.txt')], why: 'It is gone.' })],
  });

  const evidence = evidenceOf(scene);
  const [before, now] = tasksOf(scene, 'reviewer').map((task) => task.inputs.candidate);
  assert.deepEqual(evidence.compared, { candidate: before, files: ['notes.txt'] });
  assert.deepEqual(evidence.reviews.plan.findings.map(({ text, candidate }: any) => [text, candidate]), [['New.', now], ['About the side.', before]]);
  assert.deepEqual(evidence.reviews.plan.verdicts.map(({ id, candidate }: any) => [id, candidate]), [['EXPORT-002', before]]);
  assert.deepEqual(evidence.reviews.plan.earlier, [{ file: 'export.mjs', line: 1, text: 'A header line.', candidate: before, answer: 'corrected', reason: 'It is gone.' }]);
});

test('CHANGE-069: every review after a judge asked for a change holds the reason and asks for a fault when it is not followed', async () => {
  const scene = changeScene({ policy: { ...both, ...asked } });
  await approved(scene);
  await scene.steps({ implementer: [first], reviewer: [review()], 'code-reviewer': [review()] });
  answerDecision(scene.run, ada('change', 'Name the month.'));

  await scene.steps({ implementer: [touches('export.mjs')], reviewer: [review()], 'code-reviewer': [review()] });

  for (const role of ['reviewer', 'code-reviewer']) {
    const task = tasksOf(scene, role)[1];
    assert.equal(task?.inputs.judge, 'Name the month.');
    assert.match(task?.objective ?? '', /Report a fault when the correction does not do what the reason asks for\./);
    assert.equal(tasksOf(scene, role)[0]?.inputs.judge, undefined);
  }
});

test('CHANGE-070: the integration check passes a correction the repository supports and refuses a log that says otherwise', async () => {
  const scene = changeScene();
  await approved(scene);
  await scene.steps({ implementer: [first, touches('notes.txt')], reviewer: [review({ findings: [fault('A header line.', 'notes.txt')] }), review()] });
  assert.equal(scene.run.snapshot().value, 'integrated');
  const log = readFileSync(scene.file, 'utf8');
  const problemsOf = (alter: (event: any) => void = () => {}) => {
    const lines = log.trimEnd().split('\n').map((line) => {
      const entry = JSON.parse(line);
      alter(entry.event);
      return JSON.stringify(entry);
    });
    writeFileSync(scene.file, `${lines.join('\n')}\n`);
    scene.repository.git('add', '--force', '.automa/runs');
    scene.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
    return checkIntegration({ repository: scene.repository.directory, flows, candidate: 'main', base: scene.base });
  };

  assert.deepEqual(problemsOf().problems, []);

  const correction = (change: (recorded: any) => void) => (event: any) => void (event.type === 'work.verified' && event.correction !== null && change(event.correction));
  const forged: [string, (event: any) => void, string][] = [
    ['another last reviewed candidate', correction((recorded) => (recorded.since = scene.base)), 'the last reviewed candidate is not the one recorded'],
    ['other files', correction((recorded) => (recorded.files = ['else.txt'])), 'the files that differ from the last reviewed candidate are not the ones recorded'],
    ['other removed files', correction((recorded) => (recorded.removed = ['else.txt'])), 'the files removed since the last reviewed candidate are not the ones recorded'],
    ['a verdict that is not kept', correction((recorded) => (recorded.kept = [])), 'the earlier verdicts that are kept are not the ones recorded'],
    ['a base that Git would read as an option', (event) => void ((event.type === 'base.recorded' || event.type === 'work.verified') && (event.base = '--output=forged.txt')), 'the log names the base by something else than the full hash of a commit'],
    ['a candidate that Git would read as an option', (event) => void (event.type === 'work.verified' && (event.candidate = '--output=forged.txt')), 'the log names the candidate by something else than the full hash of a commit'],
    ['a base given as a list that reads as an option', (event) => void ((event.type === 'base.recorded' || event.type === 'work.verified') && (event.base = ['--output=forged.txt'])), 'the log names the base by something else than the full hash of a commit'],
    ['a candidate named by a branch', (event) => void (event.type === 'work.verified' && (event.candidate = 'main')), 'the log names the candidate by something else than the full hash of a commit'],
    ['no correction', (event) => void (event.type === 'work.verified' && (event.correction = null)), 'no correction is recorded, and a candidate was reviewed before'],
  ];
  for (const [name, alter, problem] of forged) {
    const problems = problemsOf(alter).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, `${name}: ${problems.join('; ')}`);
  }
  assert.deepEqual(readdirSync(scene.repository.directory).filter((name) => name.startsWith('forged')), []);
});

test('CHANGE-070: a log that keeps a verdict on a file that the correction changed is refused', async () => {
  const scene = changeScene();
  await approved(scene);
  await scene.steps({ implementer: [first, touches('export.mjs')], reviewer: [review({ findings: [fault('A header line.')] }), review()] });
  const log = readFileSync(scene.file, 'utf8');
  writeFileSync(scene.file, log.replace('"kept":[]', '"kept":["EXPORT-002"]'));
  scene.repository.git('add', '--force', '.automa/runs');
  scene.repository.git('commit', '--quiet', '--message', 'Keep the log');

  const problems = checkIntegration({ repository: scene.repository.directory, flows, candidate: 'main', base: scene.base }).logs[0]?.problems ?? [];

  assert.equal(problems.some((each) => each.endsWith('the earlier verdicts that are kept are not the ones recorded')), true, problems.join('; '));
});
