// A base that moved under an accepted change: which reviews run again, and what
// is carried over when none does, with simulated workers.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { flows } from '../src/flows/index.ts';
import type { Answer } from '../src/kernel/decision.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { ada, changeScene, fine, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import { eventsIn, typesIn } from './helpers/scene.ts';

type Scene = ReturnType<typeof changeScene>;

const asked = { acceptance: { mode: 'ask', judges: ['person'] } };
const both = [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }];
const GOAL = 'docs/goals/fast-month-end.md';
const RECORD = 'docs/decisions/DR-0001-files-are-text.md';
const INVOICE = 'docs/specs/invoice.md';
const invoiceSpec = (text: string) => `# Invoices\n\nFor the accountant.\n\n## Acceptance criteria\n\n### INVOICE-001: An invoice has a number\n\n${text}\n`;

const reviewTasks = (scene: Scene) => scene.tasks.filter((task) => task.role === 'reviewer' || task.role === 'code-reviewer');
const eventsOf = (scene: Scene, type: string) => eventsIn(scene.file).filter((event) => event.type === type);
const evidenceOf = (scene: Scene) => (pendingDecision(scene.run)?.evidence ?? {}) as Record<string, any>;

/** Runs a scene to the point where a person is asked to accept the result. */
async function reviewed(scene: Scene, proposed = plan()) {
  await scene.steps({ planner: [proposed] });
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] });
  assert.equal(scene.run.snapshot().value, 'accepting');
}

/** Someone else commits to the base. */
function move(scene: Scene, files: Record<string, string> = { 'other.txt': 'someone else\n' }) {
  for (const [path, text] of Object.entries(files)) scene.repository.write(path, text);
  return scene.repository.commit('Another change');
}

test('CHANGE-046: the checks run again on the updated candidate, whether or not a review runs again', async () => {
  for (const files of [{ 'other.txt': 'someone else\n' }, { [GOAL]: '# The month end takes an hour\n' }]) {
    const scene = changeScene({ policy: asked });
    await reviewed(scene);
    move(scene, files);
    answerDecision(scene.run, ada('accept'));

    await scene.steps({ reviewer: [fine] });

    const [moved] = eventsOf(scene, 'base.moved');
    const checked = eventsOf(scene, 'checks.finished');
    assert.equal(checked.length, 2);
    assert.equal(checked[1]?.candidate, moved?.candidate);
    assert.notEqual(checked[0]?.candidate, moved?.candidate);
    assert.equal(eventsOf(scene, 'work.verified')[1]?.candidate, moved?.candidate);
  }
});

test('CHANGE-047: a moved base that touches nothing the reviews rest on repeats no review, also when it moves again', async () => {
  const scene = changeScene({ policy: { ...asked, reviews: both } });
  await reviewed(scene);
  const first = String(evidenceOf(scene).candidate);
  move(scene);
  // Uncommitted work in the way makes the integration of the updated candidate wait, so the base can move again.
  scene.repository.write('export.mjs', 'my own unfinished work\n');
  answerDecision(scene.run, ada('accept'));
  await assert.rejects(scene.steps(), /uncommitted work is in the way/);
  scene.remove('export.mjs');
  const last = move(scene, { 'more.txt': 'and more\n' });
  scene.restart();

  await scene.steps();

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(reviewTasks(scene).length, 2);
  assert.equal(eventsOf(scene, 'base.moved')[1]?.base, last);
  const carried = eventsOf(scene, 'acceptance.carried');
  assert.equal(carried.length, 2);
  assert.deepEqual(carried[1]?.incoming, ['more.txt', 'other.txt']);
  assert.deepEqual(carried[1]?.reviews, [{ kind: 'plan', candidate: first }, { kind: 'code', candidate: first }]);
  assert.deepEqual(carried[1]?.acceptance, { candidate: first });
  assert.equal(scene.repository.git('show', 'main:export.mjs'), 'export const lines = [];');
  assert.equal(scene.repository.git('show', 'main:more.txt'), 'and more');
});

test('CHANGE-048: a moved base that changed, added, removed or renamed a file the reviews rest on repeats every review and asks a judge', async () => {
  const cases: { name: string; affected: string[]; change: (scene: Scene) => void }[] = [
    // The base adds the file the change adds, with the same text, so Git can bring the two together.
    { name: 'a file the change touches', affected: ['export.mjs'], change: (scene) => scene.repository.write('export.mjs', 'export const lines = [];\n') },
    { name: 'the goal, changed', affected: [GOAL], change: (scene) => scene.repository.write(GOAL, '# The month end takes an hour\n') },
    { name: 'the goal, removed', affected: [GOAL], change: (scene) => scene.remove(GOAL) },
    { name: 'a spec of a referred criterion', affected: [INVOICE], change: (scene) => scene.repository.write(INVOICE, invoiceSpec('It has a number of its own.')) },
    {
      name: 'a referred decision record, renamed',
      affected: ['docs/decisions/DR-0001-exports-are-text.md', RECORD],
      change: (scene) => void scene.repository.git('mv', RECORD, 'docs/decisions/DR-0001-exports-are-text.md'),
    },
  ];
  for (const { name, affected, change } of cases) {
    const scene = changeScene({ policy: { ...asked, reviews: both } });
    scene.repository.write(INVOICE, invoiceSpec('It holds.'));
    scene.repository.commit('A second spec');
    await reviewed(scene, plan({ refers: ['INVOICE-001', 'DR-0001'] }));
    change(scene);
    scene.repository.commit('Another change');
    answerDecision(scene.run, ada('accept'));

    assert.equal(await scene.steps({ reviewer: [fine], 'code-reviewer': [fine] }), 'waiting', name);

    assert.equal(scene.run.snapshot().value, 'accepting', name);
    assert.deepEqual(eventsOf(scene, 'base.moved')[0]?.affected, affected, name);
    assert.equal(reviewTasks(scene).length, 4, name);
    assert.equal(reviewTasks(scene)[3]?.inputs.candidate, eventsOf(scene, 'base.moved')[0]?.candidate, name);
    assert.equal(eventsOf(scene, 'acceptance.carried').length, 0, name);
  }
});

test('CHANGE-048: work that a reset or amended base dropped, and the updated candidate brings back, repeats every review', async () => {
  const cases: { name: string; affected: string[]; rewrite: (scene: Scene) => void }[] = [
    { name: 'reset', affected: ['f.txt', 'keep.txt'], rewrite: (scene) => void scene.repository.git('reset', '--quiet', '--hard', scene.base) },
    {
      name: 'amended',
      affected: ['f.txt'],
      rewrite: (scene) => {
        scene.repository.git('rm', '--quiet', 'f.txt');
        scene.repository.git('commit', '--quiet', '--amend', '--no-edit');
      },
    },
  ];
  for (const { name, affected, rewrite } of cases) {
    const scene = changeScene({ policy: asked });
    // The base the run records holds work that the base loses again while the result waits.
    move(scene, { 'f.txt': 'dropped\n', 'keep.txt': 'kept\n' });
    await reviewed(scene);
    rewrite(scene);
    answerDecision(scene.run, ada('accept'));

    assert.equal(await scene.steps({ reviewer: [fine] }), 'waiting', name);

    assert.equal(scene.run.snapshot().value, 'accepting', name);
    assert.deepEqual(eventsOf(scene, 'base.moved')[0]?.affected, affected, name);
    assert.equal(reviewTasks(scene).length, 2, name);
    assert.equal(eventsOf(scene, 'acceptance.carried').length, 0, name);
  }
});

test('CHANGE-049: a review that runs again is given the texts of the new base, and what it no longer has as missing', async () => {
  const scene = changeScene({ policy: asked });
  scene.repository.write(INVOICE, invoiceSpec('It holds.'));
  scene.repository.commit('A second spec');
  await reviewed(scene, plan({ refers: ['INVOICE-001', 'DR-0001'] }));
  scene.remove(RECORD);
  move(scene, { [GOAL]: '# The month end takes an hour\n', [INVOICE]: invoiceSpec('It has a number of its own.') });
  answerDecision(scene.run, ada('accept'));

  await scene.steps({ reviewer: [fine] });

  const inputs = reviewTasks(scene)[1]?.inputs ?? {};
  for (const given of [inputs, evidenceOf(scene)]) {
    assert.equal((given.goal as { title: string }).title, 'The month end takes an hour');
    assert.deepEqual(given.referred, [
      { id: 'INVOICE-001', title: 'An invoice has a number', text: 'It has a number of its own.' },
      { id: 'DR-0001', missing: true },
    ]);
    assert.doesNotMatch(JSON.stringify([given.goal, given.referred]), /takes a day|It holds|An export is a text file/);
  }
});

const reword = { id: 'INVOICE-001', title: 'An invoice is numbered', text: 'Every invoice has its own number.', behavior: 'text only', reason: 'It says what is meant.' };
const rewordsInvoice = () => plan({ criteria: [], rewords: [reword], refers: [] });
const invoiceWork = (put: (path: string, text: string) => void) => put('test/invoice.test.mjs', '// INVOICE-001\n');

test('CHANGE-057: after a moved base the old text is that of the new base, and the integration check computes the same', async () => {
  const scene = changeScene({ policy: asked });
  scene.repository.write(INVOICE, invoiceSpec('It holds.'));
  const before = scene.repository.commit('A second spec');
  // The base the run records holds another text, which the base loses again while the result waits.
  scene.repository.write(INVOICE, invoiceSpec('It has a number.'));
  scene.repository.commit('Another text');
  await scene.steps({ planner: [rewordsInvoice()] });
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [invoiceWork], reviewer: [fine] });
  scene.repository.git('reset', '--quiet', '--hard', before);
  answerDecision(scene.run, ada('accept'));

  await scene.steps({ reviewer: [fine] });

  // The review that runs again is of the whole change, not of a correction.
  assert.match(reviewTasks(scene)[1]?.objective ?? '', /^Review the changes of the candidate against the approved plan/);
  const old = { title: 'An invoice has a number', text: 'It holds.' };
  for (const given of [reviewTasks(scene)[1]?.inputs ?? {}, evidenceOf(scene)]) {
    assert.deepEqual(given.changed, [{ id: 'INVOICE-001', old, new: { title: reword.title, text: reword.text }, behavior: reword.behavior, reason: reword.reason }]);
    assert.deepEqual(given.referred, [{ id: 'INVOICE-001', ...old }]);
  }
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'integrated');
  // The reworded criterion is in no list of what the plan refers to, and the check counts it all the same.
  assert.deepEqual(checked(scene, readFileSync(scene.file, 'utf8')).problems, []);
});

test('CHANGE-057: an old text that the new base no longer has is given as missing', async () => {
  const scene = changeScene({ policy: asked });
  scene.repository.write(INVOICE, invoiceSpec('It holds.'));
  scene.repository.commit('A second spec');
  await scene.steps({ planner: [rewordsInvoice()] });
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [invoiceWork], reviewer: [fine] });
  scene.repository.git('reset', '--quiet', '--hard', scene.base);
  answerDecision(scene.run, ada('accept'));

  await scene.steps({ reviewer: [fine] });

  // The review that runs again is of the whole change, not of a correction.
  assert.match(reviewTasks(scene)[1]?.objective ?? '', /^Review the changes of the candidate against the approved plan/);
  for (const given of [reviewTasks(scene)[1]?.inputs ?? {}, evidenceOf(scene)]) {
    assert.deepEqual(given.changed, [{ id: 'INVOICE-001', old: { missing: true }, new: { title: reword.title, text: reword.text }, behavior: reword.behavior, reason: reword.reason }]);
  }
});

test('CHANGE-050: the log names each carried review, its candidate, the updated one, the incoming files and the reason', async () => {
  const scene = changeScene({ policy: { ...asked, reviews: both } });
  await reviewed(scene);
  const first = String(evidenceOf(scene).candidate);
  move(scene);
  answerDecision(scene.run, ada('accept'));

  await scene.steps();

  const updated = eventsOf(scene, 'base.moved')[0]?.candidate;
  assert.notEqual(updated, first);
  const [carried] = eventsOf(scene, 'acceptance.carried');
  assert.equal(carried?.candidate, updated);
  assert.deepEqual(carried?.reviews, [{ kind: 'plan', candidate: first }, { kind: 'code', candidate: first }]);
  assert.deepEqual(carried?.incoming, ['other.txt']);
  assert.match(String(carried?.reason), /^None of the files that came in from the base is a file the change touches/);
  // Nothing says that a review was made on the updated candidate.
  const returned = eventsIn(scene.file).filter((event) => event.type.endsWith('-review.returned'));
  assert.deepEqual(returned.map((event) => event.candidate), [first, first]);
});

test('CHANGE-051: a judge who accepted is not asked again, whoever accepted and whether or not a risk was listed', async () => {
  const unverified = (task: WorkerTask) => ({ ...fine(task), ...verdicts(task, 'not verified', 'It needs a run.') });
  const agent: Answer = { option: 'accept', by: { kind: 'agent', name: 'judge-agent' }, through: 'test', reason: 'The risk is small.' };
  const cases: { judge: Answer | null; acceptance: unknown; review: typeof fine | typeof unverified }[] = [
    { judge: ada('accept'), acceptance: asked.acceptance, review: fine },
    { judge: agent, acceptance: { mode: 'auto', judges: ['agent'] }, review: unverified },
    { judge: null, acceptance: { mode: 'auto', judges: ['person'] }, review: fine },
  ];
  for (const { judge, acceptance, review } of cases) {
    const scene = changeScene({ policy: { acceptance } });
    await scene.steps({ planner: [plan()] });
    answerDecision(scene.run, ada('approve'));
    // The base moves while the review is made, so the policy too accepts a candidate whose base has moved.
    await scene.steps({ implementer: [goodWork], reviewer: [(task) => (move(scene), review(task))] });
    if (judge !== null) {
      answerDecision(scene.run, judge);
      await scene.steps();
    }

    assert.equal(scene.run.snapshot().value, 'integrated');
    // One answer for the plan and one for the result.
    assert.equal(eventsOf(scene, 'decision.answered').length, 2);
    assert.deepEqual(typesIn(scene.file).slice(-6), ['decision.answered', 'base.moved', 'work.verified', 'checks.finished', 'acceptance.carried', 'change.integrated']);
    assert.deepEqual(eventsOf(scene, 'acceptance.carried')[0]?.acceptance, { candidate: eventsOf(scene, 'work.verified')[0]?.candidate });
  }
});

test('CHANGE-052: after a correction on the updated candidate, every review runs again and a judge is asked', async () => {
  const scene = changeScene({ policy: { ...asked, reviews: both } });
  await reviewed(scene);
  // The base brings a file the change does not touch, and with it the check fails on the updated candidate.
  move(scene, { 'value.txt': 'broken\n' });
  answerDecision(scene.run, ada('accept'));

  assert.equal(await scene.steps({ implementer: [(put) => put('value.txt', 'ok\n')], reviewer: [fine], 'code-reviewer': [fine] }), 'waiting');

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.equal(reviewTasks(scene).length, 4);
  assert.equal(eventsOf(scene, 'acceptance.carried').length, 0);
  assert.equal(evidenceOf(scene).reviews.plan.candidate, evidenceOf(scene).candidate);
  assert.equal(evidenceOf(scene).reviews.code.candidate, evidenceOf(scene).candidate);
  // No review saw the updated candidate, so these are of the whole change and nothing earlier counts.
  for (const task of reviewTasks(scene).slice(2)) assert.equal(task.inputs.since, undefined);
  assert.equal(evidenceOf(scene).compared, undefined);
});

test('CHANGE-048: after a moved base the reviews are of the whole change, also after an earlier correction and one of the updated candidate', async () => {
  const scene = changeScene({ policy: asked });
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('approve'));
  const faulty = (task: WorkerTask) => ({ ...fine(task), findings: [{ severity: 'fault', file: 'export.mjs', line: 1, text: 'A header line.' }] });
  await scene.steps({ implementer: [goodWork, (put) => put('export.mjs', 'export const lines = []; // no header\n')], reviewer: [faulty, fine] });
  assert.notEqual(reviewTasks(scene)[1]?.inputs.since, undefined);
  move(scene, { [GOAL]: '# The month end takes an hour\n', 'value.txt': 'broken\n' });
  answerDecision(scene.run, ada('accept'));

  await scene.steps({ implementer: [(put) => put('value.txt', 'ok\n')], reviewer: [fine] });

  const inputs = reviewTasks(scene)[2]?.inputs ?? {};
  assert.equal(inputs.since, undefined);
  assert.equal(inputs.earlier, undefined);
  assert.equal(inputs.verdictsFor, undefined);
  assert.equal(evidenceOf(scene).compared, undefined);
});

/** Commits the log of the run, as it is or as `alter` makes it, and runs the integration check. */
function checked(scene: Scene, log: string, alter: (event: any) => void = () => {}) {
  const lines = log.trimEnd().split('\n').map((line) => {
    const entry = JSON.parse(line);
    alter(entry.event);
    return JSON.stringify(entry);
  });
  writeFileSync(scene.file, `${lines.join('\n')}\n`);
  scene.repository.git('add', '--force', '.automa/runs');
  scene.repository.git('commit', '--quiet', '--allow-empty', '--message', 'Keep the log');
  return checkIntegration({ repository: scene.repository.directory, flows, candidate: 'main', base: scene.base });
}

test('CHANGE-053: the integration check passes a carry-over the repository supports and refuses a log that says otherwise', async () => {
  const scene = changeScene({ policy: asked });
  await reviewed(scene);
  move(scene);
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const log = readFileSync(scene.file, 'utf8');

  assert.deepEqual(checked(scene, log).problems, []);

  const forged: [string, (event: any) => void][] = [
    ['the incoming file is left out', (event) => void (['base.moved', 'acceptance.carried'].includes(event.type) && (event.incoming = []))],
    ['other files are named', (event) => void (['base.moved', 'acceptance.carried'].includes(event.type) && (event.incoming = ['else.txt']))],
    ['the carry-over alone names other files', (event) => void (event.type === 'acceptance.carried' && (event.incoming = ['else.txt']))],
    ['the carry-over names another reviewed candidate', (event) => void (event.type === 'acceptance.carried' && (event.reviews[0].candidate = scene.base))],
    ['the review and the carry-over name another candidate', (event) => {
      if (event.type === 'plan-review.returned') event.candidate = scene.base;
      if (event.type === 'acceptance.carried') event.reviews[0].candidate = scene.base;
    }],
  ];
  for (const [name, alter] of forged) assert.notDeepEqual(checked(scene, log, alter).problems, [], name);
});

test('CHANGE-053: a log whose updated candidate holds more than the base and the reviewed candidate is refused', async () => {
  const scene = changeScene({ policy: asked });
  await reviewed(scene);
  const first = String(evidenceOf(scene).candidate);
  const base = move(scene);
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const log = readFileSync(scene.file, 'utf8');
  const merged = String(eventsOf(scene, 'base.moved')[0]?.candidate);
  // A commit with the parents the runtime would give it, and a file no one reviewed.
  const { repository } = scene;
  repository.write('sneaked.txt', 'not reviewed\n');
  repository.git('add', 'sneaked.txt');
  const forged = repository.git('commit-tree', repository.git('write-tree'), '-p', base, '-p', first, '-m', 'More than was reviewed');
  repository.git('rm', '--quiet', '--force', 'sneaked.txt');
  const refusedFor = (text: string, problem: string) => {
    const problems = checked(scene, text).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith(problem)), true, problems.join('; '));
  };

  refusedFor(log.replaceAll(merged, forged), 'the candidate that was brought up to date is not what Git makes of the base and the candidate that was verified before');
  // The move names the commit Git makes, and what follows it names the other one.
  const later = log.split('\n').map((line) => (line.includes('"type":"base.moved"') ? line : line.replaceAll(merged, forged))).join('\n');
  refusedFor(later, 'the candidate that was verified is not the one that was brought up to date');
});

test('CHANGE-053: a log that leaves out an incoming file the reviews rest on is refused', async () => {
  const scene = changeScene({ policy: asked });
  await reviewed(scene);
  move(scene, { [GOAL]: '# The month end takes an hour\n' });
  answerDecision(scene.run, ada('accept'));
  await scene.steps({ reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const log = readFileSync(scene.file, 'utf8');

  assert.deepEqual(checked(scene, log).problems, []);
  const problems = checked(scene, log, (event) => void (event.type === 'base.moved' && (event.affected = []))).logs[0]?.problems ?? [];
  assert.equal(problems.some((each) => each.endsWith('the files that came in from the base that the reviews rest on are not the ones recorded')), true, problems.join('; '));
});

test('CHANGE-049: the integration check refuses a log that gives the repeated reviews other texts than the new base has', async () => {
  const scene = changeScene({ policy: asked });
  await reviewed(scene);
  move(scene, { [GOAL]: '# The month end takes an hour\n' });
  answerDecision(scene.run, ada('accept'));
  await scene.steps({ reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const log = readFileSync(scene.file, 'utf8');

  assert.deepEqual(checked(scene, log).problems, []);
  const forged: [string, (event: any) => void][] = [
    ['no texts are given, so the old ones are used', (event) => void (event.type === 'base.moved' && (event.texts = null))],
    ['the old title is given', (event) => void (event.type === 'base.moved' && (event.texts.goal.title = 'The month end takes a day'))],
  ];
  for (const [name, alter] of forged) {
    const problems = checked(scene, log, alter).logs[0]?.problems ?? [];
    assert.equal(problems.some((each) => each.endsWith('the texts the reviews are made against are not the ones the new base has')), true, `${name}: ${problems.join('; ')}`);
  }
});
