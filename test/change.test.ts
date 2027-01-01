// The change flow with simulated workers: the hard cases of docs/change-flow.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import './helpers/clock.ts';
import { answerDecision, EventRefused, pendingDecision } from '../src/kernel/run.ts';
import { resume, start } from '../src/commands.ts';
import { change } from '../src/flows/change.ts';
import { flows } from '../src/flows/index.ts';
import { openLog } from '../src/kernel/log.ts';
import { startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { checkIntegration } from '../src/runtime/integration.ts';
import { workPlace } from '../src/runtime/writing.ts';
import { ada, changePolicy, changeScene, faulty, fine, goodWork, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn, typesIn } from './helpers/scene.ts';

type Request = NonNullable<ReturnType<typeof pendingDecision>>;
const evidenceOf = (request: Request | null) => (request?.evidence ?? {}) as Record<string, any>;

/** Changes a text the reviews were made against, so that a moved base repeats them. */
function touchGoal(scene: ReturnType<typeof changeScene>) {
  scene.repository.write('docs/goals/fast-month-end.md', '# The month end takes a day\n\n**Success:** The books close in half a day.\n');
}

/** Runs a scene to the point where the plan is approved, and approves it. */
async function approved(scene: ReturnType<typeof changeScene>, proposed = plan()) {
  await scene.steps({ planner: [proposed] });
  answerDecision(scene.run, ada('approve'));
}

test('CHANGE-001: a change goes from a request to an integrated result, and the branch of the change is removed', async () => {
  const scene = changeScene();
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [goodWork], reviewer: [fine] }), 'done');

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(typesIn(scene.file), [
    'run.started', 'base.recorded', 'workers.found', 'plan.proposed', 'plan.checked', 'decision.answered', 'spec.written', 'work.returned',
    'work.verified', 'checks.finished', 'plan-review.returned', 'decision.answered', 'change.integrated',
  ]);
  const { repository } = scene;
  assert.match(repository.git('show', 'main:docs/specs/export.md'), /### EXPORT-002: A month without invoices gives an empty file\n\nGiven a month without invoices/);
  assert.equal(repository.git('show', 'main:export.mjs'), 'export const lines = [];');
  assert.deepEqual(repository.git('log', '--format=%s', `${scene.base}..main`).split('\n'), ['Export an empty month', 'Specify: Export an empty month']);
  // The user's files follow, and the runtime's branch is gone.
  assert.equal(readFileSync(join(repository.directory, 'export.mjs'), 'utf8'), 'export const lines = [];\n');
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
  // The policy accepted, because no risk was listed.
  assert.deepEqual(eventsIn(scene.file)[11]?.by, { kind: 'policy', name: 'auto' });
});

test('CHANGE-002: no work is handed out before the plan is approved', async () => {
  const scene = changeScene();

  assert.equal(await scene.steps({ planner: [plan()], implementer: [goodWork] }), 'waiting');

  assert.equal(scene.run.snapshot().value, 'approving');
  assert.deepEqual(scene.tasks.map((task) => task.role), ['planner']);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
  assert.throws(() => scene.run.record({ type: 'work.returned', from: scene.base, commit: scene.base, files: [], summary: 'Done already.', suggestions: [] }), EventRefused);
});

test('CHANGE-003: a judge is given the whole basis for the plan: the goal, the criteria and what the plan refers to, written out', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan({ refers: ['EXPORT-001', 'DR-0001'], alternatives: [{ title: 'A file with a header', for: ['Other tools expect one.'], against: ['An empty month is then not empty.'] }] })] });

  const request = pendingDecision(scene.run);
  const evidence = evidenceOf(request);

  assert.equal(request?.title, 'Approve the plan: Export an empty month');
  assert.deepEqual(request?.options.map((option) => option.id), ['approve', 'revise', 'reject']);
  assert.equal(evidence.request, 'An empty month should export as an empty file.');
  assert.deepEqual({ id: evidence.goal.id, title: evidence.goal.title }, { id: 'fast-month-end', title: 'The month end takes a day' });
  assert.match(evidence.goal.text, /The books close in a day\./);
  assert.deepEqual(evidence.referred.map(({ id, title }: { id: string; title: string }) => `${id}: ${title}`), ['EXPORT-001: Every invoice of the month is in the file', 'DR-0001: Files are text']);
  assert.match(evidence.referred[1].text, /An export is a text file\./);
  assert.equal(evidence.plan.criteria[0].text, 'Given a month without invoices, when it is exported, then the file has no lines.');
  assert.deepEqual(evidence.plan.alternatives[0].against, ['An empty month is then not empty.']);
  // The texts the plan is held against are written out, not named by their paths.
  assert.equal(evidence.vision, '# Vision\n\nMonth end without waiting.\n');
  assert.equal(evidence.strategy, 'The project has no strategy.');
  assert.deepEqual(request?.risks, []);
});

test('CHANGE-004: a plan that names a goal, a criterion or a decision the project does not have goes back before a judge is asked', async () => {
  const scene = changeScene();

  await scene.steps({ planner: [plan({ goal: 'world-peace', refers: ['EXPORT-009', 'DR-0042'] }), plan()] });

  assert.equal(scene.run.snapshot().value, 'approving');
  assert.deepEqual(eventsIn(scene.file)[4]?.problems, [
    'The plan names the goal "world-peace", and the project has no such goal',
    'The plan refers to "EXPORT-009", and the project has no acceptance criterion or decision record with that identifier',
    'The plan refers to "DR-0042", and the project has no acceptance criterion or decision record with that identifier',
  ]);
  // The planner is told what to correct, and the judge is asked only about the plan that holds.
  assert.deepEqual(scene.tasks[1]?.inputs.correct, eventsIn(scene.file)[4]?.problems);
  assert.equal(typesIn(scene.file).filter((type) => type === 'decision.answered').length, 0);
});

test('CHANGE-004: a plan that never holds stops the run at the limit of the policy', async () => {
  const scene = changeScene({ policy: { attempts: 2 } });
  const wrong = plan({ goal: 'world-peace' });

  assert.equal(await scene.steps({ planner: [wrong, wrong] }), 'done');

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.equal(scene.tasks.length, 2);
});

test('CHANGE-005: a plan whose acceptance ID is taken or out of order goes back to the planner', async () => {
  for (const [id, problem] of [['EXPORT-001', /EXPORT-001/], ['INVOICE-001', /prefix|INVOICE/]] as const) {
    const scene = changeScene({ policy: { attempts: 1 } });
    const [criterion] = plan().criteria;

    await scene.steps({ planner: [plan({ criteria: [{ ...criterion, id }] })] });

    assert.equal(scene.run.snapshot().value, 'stopped');
    assert.match((eventsIn(scene.file)[4]?.problems as string[]).join('\n'), problem);
  }
});

test('CHANGE-006: a project without a vision and goals can use the flow, and the judge is told that there was nothing to hold the plan against', async () => {
  const scene = changeScene({ bare: true });
  await scene.steps({ planner: [plan({ goal: null })] });

  const request = pendingDecision(scene.run);
  assert.equal(evidenceOf(request).goal, 'The project has no goals, so there was nothing to hold the plan against.');
  assert.equal(evidenceOf(request).vision, 'The project has no vision.');
  assert.deepEqual(request?.risks, []);

  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-006: a plan that names no goal in a project that has goals is a risk the judge sees', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan({ goal: null })] });

  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The plan names no goal that the change serves.']);
  assert.equal(evidenceOf(pendingDecision(scene.run)).goal, 'The plan names none.');
});

test('CHANGE-007: after a judge asks for another plan, the approval of the first plan does not apply', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan()] });
  const first = pendingDecision(scene.run);
  answerDecision(scene.run, ada('revise', 'Say what the file is called.'));

  await scene.steps({ planner: [plan({ summary: 'A month without invoices gives an empty file named after the month.' })] });

  assert.deepEqual(scene.tasks[1]?.inputs.reasons, ['Say what the file is called.']);
  const second = pendingDecision(scene.run);
  assert.notEqual(second?.binding.plan, first?.binding.plan);
  assert.throws(() => scene.run.record({ type: 'decision.answered', request: first, ...ada('approve') }), EventRefused);
  assert.equal(scene.run.snapshot().value, 'approving');
});

test('CHANGE-008: the runtime writes the approved criteria, and a worker that changes a spec is sent back', async () => {
  const scene = changeScene();
  await approved(scene);
  const loosens: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('docs/specs/export.md', '# Export\n\nFor the accountant.\n\n## Acceptance criteria\n\n### EXPORT-001: Some invoices are in the file\n\nIt holds.\n');
  };

  await scene.steps({ implementer: [loosens, goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  const events = eventsIn(scene.file);
  assert.deepEqual(events[6]?.files, ['docs/specs/export.md']);
  assert.equal(events[7]?.type, 'task.failed');
  assert.deepEqual(events[7]?.issues, ['The worker changed files it may not change: docs/specs/export.md']);
  assert.deepEqual(scene.tasks[2]?.inputs.correct, ['The worker changed files it may not change: docs/specs/export.md']);
  assert.match(scene.repository.git('show', 'main:docs/specs/export.md'), /EXPORT-001: Every invoice of the month is in the file/);
});

test('CHANGE-009: a worker may not change the setup unless the approved plan says so', async () => {
  const scene = changeScene({ policy: { checkRounds: 1 } });
  await approved(scene);
  const loosensPolicy: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('.automa/policies/change.json', '{}');
    put('.automa/workers.json', '{}');
    put('flows/own.mjs', 'export {};\n');
  };

  await scene.steps({ implementer: [loosensPolicy] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.deepEqual(eventsIn(scene.file)[7]?.issues, ['The worker changed files it may not change: .automa/policies/change.json, .automa/workers.json, flows/own.mjs']);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-009: a change to the setup that the plan names is accepted by a person, also when the policy is auto', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan({ setup: true })] });
  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The plan alters the setup, which is what later changes are judged by.']);
  answerDecision(scene.run, ada('approve'));
  const changesFlow: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('flows/own.mjs', 'export {};\n');
  };

  assert.equal(await scene.steps({ implementer: [changesFlow], reviewer: [fine] }), 'waiting');

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The change alters or removes the setup, so a person accepts it: flows/own.mjs.']);
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-009: a worker that names a file of the setup to be removed has failed when the plan does not say that it alters the setup', async () => {
  const scene = changeScene({ policy: { checkRounds: 1 }, files: { 'flows/own.mjs': 'export {};\n' } });
  await approved(scene);
  const removes: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    return ['flows/own.mjs', '.automa/policies/change.json'];
  };

  await scene.steps({ implementer: [removes] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.deepEqual(eventsIn(scene.file)[7]?.issues, ['The worker named to be removed files it may not change: .automa/policies/change.json, flows/own.mjs']);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-009: a removed file of the setup that the plan names is listed in the risk, and a person accepts', async () => {
  const scene = changeScene({ files: { 'flows/own.mjs': 'export {};\n' } });
  await approved(scene, plan({ setup: true }));
  const removes: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    return ['flows/own.mjs'];
  };

  assert.equal(await scene.steps({ implementer: [removes], reviewer: [fine] }), 'waiting');

  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The change alters or removes the setup, so a person accepts it: flows/own.mjs.']);
  assert.deepEqual(pendingDecision(scene.run)?.judges, ['person']);
});

test('CHANGE-071: the review and the judge are given the removed files, a moved one under its old path, apart from the files that differ', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } }, files: { 'old.txt': 'the text\n' } });
  await approved(scene);
  const moves: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('new.txt', 'the text\n');
    return ['old.txt'];
  };

  await scene.steps({ implementer: [moves], reviewer: [fine] });

  const review = scene.tasks.find((task) => task.role === 'reviewer');
  const evidence = evidenceOf(pendingDecision(scene.run));
  for (const given of [review?.inputs as Record<string, unknown>, evidence]) {
    assert.deepEqual(given.removed, ['old.txt']);
    assert.deepEqual(given.files, ['docs/specs/export.md', 'export.mjs', 'new.txt', 'old.txt', 'test/empty-month.test.mjs']);
  }
  // A moved file that is neither setup nor test is listed as removed, and is no risk.
  assert.deepEqual(pendingDecision(scene.run)?.risks, []);
});

test('CHANGE-071: a review of a correction is given what went away since the last reviewed candidate, and the judge what went away since the base', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } }, files: { 'old.txt': 'the text\n' } });
  await approved(scene);
  const adds: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('leftover.txt', 'left over\n');
    return ['old.txt'];
  };
  // A file the work itself added is gone against the last candidate, and was never in the base.
  const takesBack: Edit = () => ['leftover.txt'];

  await scene.steps({ implementer: [adds, takesBack], reviewer: [faulty, fine] });

  const [first, second] = scene.tasks.filter((task) => task.role === 'reviewer');
  assert.deepEqual(first?.inputs.removed, ['old.txt']);
  assert.deepEqual(second?.inputs.removed, ['leftover.txt']);
  assert.deepEqual(evidenceOf(pendingDecision(scene.run)).removed, ['old.txt']);
  assert.deepEqual(pendingDecision(scene.run)?.risks, []);
});

test('CHANGE-010: a new criterion without a test that names it sends the work back, with what is missing', async () => {
  const scene = changeScene();
  await approved(scene);
  const untested: Edit = (put) => put('export.mjs', 'export const lines = [];\n');

  await scene.steps({ implementer: [untested, goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(eventsIn(scene.file)[8]?.linkProblems, ['EXPORT-002: no test names this criterion']);
  assert.deepEqual(scene.tasks[2]?.inputs.correct, ['EXPORT-002: no test names this criterion']);
  // The second round goes on from the first, and the reviewer is not asked about work that was sent back.
  assert.equal(scene.tasks[2]?.inputs.from, eventsIn(scene.file)[7]?.commit);
  assert.deepEqual(scene.tasks.map((task) => task.role), ['planner', 'implementer', 'implementer', 'reviewer']);
});

test('CHANGE-011: a failing check sends the work back with its output, and the run stops at the limit of failed rounds with the branch removed', async () => {
  const scene = changeScene({ policy: { checkRounds: 2 } });
  await approved(scene);
  const breaks: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('value.txt', 'broken\n');
  };

  assert.equal(await scene.steps({ implementer: [breaks, breaks] }), 'done');

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.match(String((scene.tasks[2]?.inputs.correct as string[])[0]), /^The check "value" \(node check\.mjs\) failed:\n[\s\S]*value\.txt says broken/);
  assert.deepEqual(scene.tasks.map((task) => task.role), ['planner', 'implementer', 'implementer']);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
  assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
});

test('WRITE-011: in its next round an implementer that ran out of time goes on from its work, which is not on the branch before', async () => {
  const scene = changeScene({ policy: { workTimeoutMs: 500 } });
  await approved(scene);
  const hangs: Edit = (put) => {
    put('export.mjs', 'export const lines = [];\n');
    return new Promise<void>(() => {});
  };
  const goesOn: Edit = (put, directory) => {
    assert.equal(readFileSync(join(directory, 'export.mjs'), 'utf8'), 'export const lines = [];\n');
    // WRITE-014: the branch holds the specs and nothing of the unfinished work.
    assert.equal(scene.repository.git('log', '-1', '--format=%s', scene.branch), 'Specify: Export an empty month');
    put('test/empty-month.test.mjs', '// EXPORT-002\n');
  };

  await scene.steps({ implementer: [hangs, goesOn], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(scene.repository.git('log', '--format=%s', `${scene.base}..main`).split('\n'), ['Export an empty month', 'Specify: Export an empty month']);
  assert.equal(scene.repository.git('show', 'main:export.mjs'), 'export const lines = [];');
  assert.equal(existsSync(workPlace(scene.run.id) ?? ''), false);
});

test('WRITE-015: nothing that was kept for a run is left when it is integrated, rejected or stopped, also after it was taken up', async () => {
  /** Puts something among what is kept for a run, as a directory that could not be removed would be. */
  const keep = (run: string) => {
    const directory = join(workPlace(run) ?? '', 'attempt-left', 'work');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'file.txt'), 'kept\n');
    return workPlace(run) ?? '';
  };
  const other = keep('another-run');

  const integrated = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(integrated);
  await integrated.steps({ implementer: [goodWork], reviewer: [fine] });
  const first = keep(integrated.run.id);
  answerDecision(integrated.run, ada('accept'));
  // Taken up by another process before the end of the run, with part of what was kept already removed.
  rmSync(join(first, 'attempt-left', 'work', 'file.txt'));
  integrated.restart();
  await integrated.steps();
  assert.equal(integrated.run.snapshot().value, 'integrated');

  const rejected = changeScene();
  await rejected.steps({ planner: [plan()] });
  const second = keep(rejected.run.id);
  answerDecision(rejected.run, ada('reject'));
  await rejected.steps();
  assert.equal(rejected.run.snapshot().value, 'rejected');

  const stopped = changeScene({ policy: { checkRounds: 1 } });
  await approved(stopped);
  const third = keep(stopped.run.id);
  await stopped.steps({ implementer: [() => {}] });
  assert.equal(stopped.run.snapshot().value, 'stopped');

  for (const place of [first, second, third]) assert.equal(existsSync(place), false);
  assert.equal(existsSync(other), true);
});

test('CHANGE-012: the workers correct faults between themselves, and a judge sees the result when the reviewer has none left', async () => {
  const scene = changeScene();
  await approved(scene);

  await scene.steps({ implementer: [goodWork, (put) => put('export.mjs', 'export const lines = []; // no header\n')], reviewer: [faulty, fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(scene.tasks[3]?.inputs.correct, ['export.mjs:1: The file has a header line.']);
  assert.deepEqual(scene.tasks.map((task) => task.role), ['planner', 'implementer', 'reviewer', 'implementer', 'reviewer']);
});

test('CHANGE-012: when the workers never agree, the flow stops trying at the limit of rounds with faults and asks a person', async () => {
  const scene = changeScene({ policy: { reviewRounds: 2 } });
  await approved(scene);
  const more: Edit = (put) => put('export.mjs', 'export const lines = []; // again\n');
  // Another fault than the first, so it is not repeated and only the limit ends the rounds.
  const another = (task: Parameters<typeof faulty>[0]) => ({ ...faulty(task), findings: [{ severity: 'fault', file: 'export.mjs', line: 1, text: 'The lines are not exported.' }] });

  assert.equal(await scene.steps({ implementer: [goodWork, more], reviewer: [faulty, another] }), 'waiting');

  const request = pendingDecision(scene.run);
  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(request?.risks, ['The review reports 1 fault that the rounds of work did not correct.']);
  assert.deepEqual(request?.recommendation, { option: 'change', reason: 'The review reports faults that are not corrected.' });

  answerDecision(scene.run, ada('reject', 'Not like this.'));
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'rejected');
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-013: a change that edits the vision or a goal asks a person, also when the policy is auto', async () => {
  const scene = changeScene();
  await approved(scene);
  const editsGoal: Edit = (put) => {
    goodWork(put, '', scene.tasks[0]!);
    put('docs/goals/fast-month-end.md', '# The month end takes a week\n');
  };

  assert.equal(await scene.steps({ implementer: [editsGoal], reviewer: [fine] }), 'waiting');

  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The change edits the vision, a goal, the milestones, the strategy or a decision record, which a person approves: docs/goals/fast-month-end.md.']);
  assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
});

test('CHANGE-013: a change that adds, changes or removes the milestones asks a person, also when the policy is auto', async () => {
  const stated = '# Milestones\n\n## first: The first\n\nAn outcome.\n\nGoal: [Month end](goals/fast-month-end.md)\n';
  const cases: [string, Record<string, string>, (put: (path: string, text: string) => void, directory: string) => void][] = [
    ['added', {}, (put) => put('docs/milestones.md', stated)],
    ['changed', { 'docs/milestones.md': stated }, (put) => put('docs/milestones.md', stated.replace('An outcome.', 'Another outcome.'))],
    ['removed', { 'docs/milestones.md': stated }, (_, directory) => rmSync(join(directory, 'docs/milestones.md'))],
  ];
  for (const [how, files, edit] of cases) {
    const scene = changeScene({ files });
    await approved(scene);
    const work: Edit = (put, directory) => {
      goodWork(put, directory, scene.tasks[0]!);
      edit(put, directory);
    };

    assert.equal(await scene.steps({ implementer: [work], reviewer: [fine] }), 'waiting', how);

    assert.deepEqual(pendingDecision(scene.run)?.risks, ['The change edits the vision, a goal, the milestones, the strategy or a decision record, which a person approves: docs/milestones.md.'], how);
    assert.equal(scene.repository.git('rev-parse', 'main'), scene.base, how);
  }
});

test('CHANGE-014: when the base moves, the change is brought up to date and the checks and the review run again before it is integrated', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const first = pendingDecision(scene.run);
  scene.repository.write('other.txt', 'someone else\n');
  touchGoal(scene);
  const moved = scene.repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));

  assert.equal(await scene.steps({ reviewer: [fine] }), 'waiting');

  const second = pendingDecision(scene.run);
  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.equal(evidenceOf(second).base, moved);
  assert.notEqual(second?.binding.content, first?.binding.content);
  assert.deepEqual(typesIn(scene.file).slice(-5), ['decision.answered', 'base.moved', 'work.verified', 'checks.finished', 'plan-review.returned']);
  // The first acceptance cannot be given again for the new candidate.
  assert.throws(() => scene.run.record({ type: 'decision.answered', request: first, ...ada('accept') }), EventRefused);

  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(scene.repository.git('show', 'main:other.txt'), 'someone else');
  assert.equal(scene.repository.git('show', 'main:export.mjs'), 'export const lines = [];');
});

test('CHANGE-015: a second change that takes the same acceptance ID is refused before it is integrated', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  // Meanwhile another change took EXPORT-002.
  scene.repository.write('docs/specs/export.md', `${readFileSync(join(scene.repository.directory, 'docs/specs/export.md'), 'utf8')}\n### EXPORT-002: The file is named after the month\n\nIt holds.\n`);
  scene.repository.write('test/export.test.mjs', '// EXPORT-001 EXPORT-002\n');
  const other = scene.repository.commit('The other change');
  answerDecision(scene.run, ada('accept'));

  assert.equal(await scene.steps(), 'done');

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.equal(typesIn(scene.file).at(-2), 'base.moved');
  assert.equal(scene.repository.git('rev-parse', 'main'), other);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-016: uncommitted work of the user that is in the way is left as it is, and the integration waits', async () => {
  const scene = changeScene();
  await approved(scene);
  scene.repository.write('export.mjs', 'my own unfinished work\n');

  await assert.rejects(scene.steps({ implementer: [goodWork], reviewer: [fine] }), /cannot be integrated into main while uncommitted work is in the way/);

  assert.equal(scene.run.snapshot().value, 'integrating');
  assert.equal(readFileSync(join(scene.repository.directory, 'export.mjs'), 'utf8'), 'my own unfinished work\n');
  assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), true);

  // When the work is out of the way, the run is taken up and integrates what was accepted.
  scene.remove('export.mjs');
  scene.restart();
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(readFileSync(join(scene.repository.directory, 'export.mjs'), 'utf8'), 'export const lines = [];\n');
});

test('CHANGE-017: a rejected plan changes nothing, and a run that was interrupted after it moved the base ends as integrated', async () => {
  const rejected = changeScene();
  await rejected.steps({ planner: [plan()] });
  answerDecision(rejected.run, ada('reject', 'We do not want this.'));
  await rejected.steps();
  assert.equal(rejected.run.snapshot().value, 'rejected');
  assert.equal(rejected.repository.git('rev-parse', 'main'), rejected.base);

  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const candidate = evidenceOf(pendingDecision(scene.run)).candidate;
  answerDecision(scene.run, ada('accept'));
  // As when the process stopped after the branch was moved and before the event was recorded.
  scene.repository.git('merge', '--ff-only', '--quiet', candidate);
  scene.restart();

  await scene.steps();

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(scene.repository.git('rev-parse', 'main'), candidate);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-003: the implementer and the reviewer are given what the plan refers to, written out', async () => {
  const scene = changeScene();
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  for (const task of scene.tasks.slice(1)) {
    assert.deepEqual((task.inputs.referred as { id: string; title: string }[]).map(({ id, title }) => `${id}: ${title}`), ['EXPORT-001: Every invoice of the month is in the file']);
    assert.equal((task.inputs.goal as { title: string }).title, 'The month end takes a day');
  }
});

test('CHANGE-005: a new acceptance ID that is not above the numbers the prefix has had goes back', async () => {
  const scene = changeScene({ policy: { attempts: 1 } });
  scene.repository.write('docs/specs/export.md', `${readFileSync(join(scene.repository.directory, 'docs/specs/export.md'), 'utf8')}\n### EXPORT-003: The file is named after the month\n\nIt holds.\n`);
  scene.repository.commit('A third criterion');

  await scene.steps({ planner: [plan()] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.match((eventsIn(scene.file)[4]?.problems as string[]).join('\n'), /EXPORT-002/);
});

test('CHANGE-011: a run that stops says why in its last event', async () => {
  const scene = changeScene({ policy: { checkRounds: 1 } });
  await approved(scene);

  await scene.steps({ implementer: [(put) => put('value.txt', 'broken\n')] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.equal(eventsIn(scene.file).at(-1)?.reason, 'A new criterion still has no test that names it, and the rounds the policy allows are used.');
});

test('CHANGE-018: when the base moves and the policy of the flow changed on it, the run stops and integrates nothing', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  // Meanwhile the project asks for another check.
  scene.repository.write('.automa/policies/change.json', JSON.stringify({ ...changePolicy, checks: [...changePolicy.checks, { name: 'more', run: 'node more.mjs', timeoutMs: 1000 }] }));
  const moved = scene.repository.commit('Require another check');
  answerDecision(scene.run, ada('accept'));

  assert.equal(await scene.steps(), 'done');

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.match(String(eventsIn(scene.file).at(-1)?.reason), /^The policy of this flow changed on the base/);
  assert.equal(scene.repository.git('rev-parse', 'main'), moved);
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-019: the integration check compares what the log of a change says about the policy and the candidate with the repository', async () => {
  const scene = changeScene();
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const { repository } = scene;
  const commitLog = (text: string) => {
    writeFileSync(scene.file, text);
    repository.git('add', '--force', '.automa/runs');
    return repository.commit('Keep the log');
  };
  const log = readFileSync(scene.file, 'utf8');
  const check = () => checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base });

  commitLog(log);
  assert.deepEqual(check().problems, []);

  const verified = eventsIn(scene.file).find((event) => event.type === 'work.verified') as unknown as { files: string[]; commits: { title: string }[]; content: string };
  // Each log says something else than the repository, everywhere it says it, so that it still replays.
  for (const [from, to, problem] of [
    [JSON.stringify(changePolicy.checks), '[]', 'the policy is not what the recorded base holds'],
    [JSON.stringify(verified.files), '["export.mjs"]', 'the files are not the ones the candidate changes'],
    ['"title":"Export an empty month"}', '"title":"Something harmless"}', 'the commits are not the ones of the recorded candidate'],
    [verified.content, '0'.repeat(40), 'the content is not that of the recorded candidate'],
    ['"weakened":[]', '"weakened":["test/export.test.mjs"]', 'the tests of the base that the candidate changes are not the ones recorded'],
    ['"testBasis":[],"setup"', '"testBasis":["check.mjs"],"setup"', 'the files of the test basis that the candidate changes are not the ones recorded'],
    ['"setup":[],"frame"', '"setup":["flows/own.mjs"],"frame"', 'the files of the setup that the candidate changes are not the ones recorded'],
    ['"frame":[]', '"frame":["docs/vision.md"]', 'the documents that frame the work that the candidate changes are not the ones recorded'],
    ['"removed":[]', '"removed":["test/export.test.mjs"]', 'the removed files are not the ones the candidate removes'],
  ] as const) {
    assert.equal(log.includes(from), true, from);
    commitLog(log.replaceAll(from, to));
    const tampered = check();
    assert.equal(tampered.accepted, null);
    assert.equal((tampered.logs[0]?.problems ?? []).some((each) => each.endsWith(problem)), true, `${problem}: ${tampered.logs[0]?.problems.join('; ')}`);
  }
  // A log whose verified work names another base than the run recorded, so that every list would compare as empty.
  commitLog(log.split('\n').map((line) => (line.includes('"type":"work.verified"') ? line.replace(`"base":"${scene.base}"`, `"base":"${repository.git('rev-parse', 'main')}"`) : line)).join('\n'));
  assert.equal(check().logs[0]?.problems.some((each) => each.endsWith('the base is not the one the run recorded')), true);
});

test('CHANGE-020: a change that alters or removes a test the base had, or the test basis, is accepted by a person; a test it adds is not a risk', async () => {
  const added = changeScene();
  await approved(added);
  await added.steps({ implementer: [goodWork], reviewer: [fine] });
  // goodWork adds a test file, and the policy accepted.
  assert.equal(added.run.snapshot().value, 'integrated');

  for (const [edit, risk] of [
    [(put, directory) => { goodWork(put, directory, added.tasks[0]!); put('test/export.test.mjs', '// nothing\n'); }, /alters or removes tests the base already had, so the checks may prove less than before: test\/export\.test\.mjs\./],
    [(put, directory) => { goodWork(put, directory, added.tasks[0]!); rmSync(join(directory, 'test/export.test.mjs')); }, /alters or removes tests the base already had.*test\/export\.test\.mjs\./],
    [(put, directory) => { goodWork(put, directory, added.tasks[0]!); put('check.mjs', 'process.exit(0);\n'); }, /alters or removes the test basis, so the checks may prove less than before: check\.mjs\./],
  ] as [Edit, RegExp][]) {
    const scene = changeScene();
    await approved(scene);

    assert.equal(await scene.steps({ implementer: [edit], reviewer: [fine] }), 'waiting');

    assert.equal(scene.run.snapshot().value, 'accepting');
    assert.match(pendingDecision(scene.run)?.risks.join('\n') ?? '', risk);
    assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
  }
});

test('CHANGE-013: a change to the strategy or to a decision record asks a person as well', async () => {
  const scene = changeScene();
  await approved(scene);
  const rewrites: Edit = (put, directory) => {
    goodWork(put, directory, scene.tasks[0]!);
    put('docs/vision.md', '# Vision\n\nAnything.\n');
    put('docs/decisions/DR-0001-files-are-text.md', '# DR-0001: Files are binary\n');
    put('docs/strategy.md', '# Strategy\n\nAnything goes.\n');
  };

  assert.equal(await scene.steps({ implementer: [rewrites], reviewer: [fine] }), 'waiting');

  assert.match(pendingDecision(scene.run)?.risks[0] ?? '', /which a person approves: docs\/decisions\/DR-0001-files-are-text\.md, docs\/strategy\.md, docs\/vision\.md\.$/);
});

test('CHANGE-021: a change to the setup, the checks or the framing documents is for a person, and any other risk is for the judges of the policy', async () => {
  const agents = { mode: 'ask', judges: ['agent'] };
  const agent = (option: string) => ({ option, by: { kind: 'agent' as const, name: 'judge-agent' }, through: 'test', reason: 'Looks fine.' });
  const policy = { reviewRounds: 1, planApproval: agents, acceptance: agents };

  // A plan that names no goal, and faults the workers did not correct, are risks an agent may settle.
  const faults = changeScene({ policy });
  await faults.steps({ planner: [plan({ goal: null })] });
  assert.deepEqual(pendingDecision(faults.run)?.risks, ['The plan names no goal that the change serves.']);
  assert.deepEqual(pendingDecision(faults.run)?.judges, ['agent']);
  answerDecision(faults.run, agent('approve'));
  await faults.steps({ implementer: [goodWork], reviewer: [faulty] });
  assert.equal(pendingDecision(faults.run)?.risks.length, 1);
  assert.deepEqual(pendingDecision(faults.run)?.judges, ['agent']);
  answerDecision(faults.run, agent('reject'));

  // A change to a goal is not.
  const scene = changeScene({ policy });
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, agent('approve'));
  const editsGoal: Edit = (put, directory) => {
    goodWork(put, directory, scene.tasks[0]!);
    put('docs/goals/fast-month-end.md', '# The month end takes a week\n');
  };
  await scene.steps({ implementer: [editsGoal], reviewer: [fine] });
  assert.deepEqual(pendingDecision(scene.run)?.judges, ['person']);
  assert.throws(() => answerDecision(scene.run, agent('accept')), /does not let an agent answer/);
  assert.equal(scene.run.snapshot().value, 'accepting');

  // Nor is a plan that alters the setup, or a change that weakens a test.
  const setup = changeScene({ policy });
  await setup.steps({ planner: [plan({ setup: true })] });
  assert.deepEqual(pendingDecision(setup.run)?.judges, ['person']);
  const weakens = changeScene({ policy });
  await weakens.steps({ planner: [plan()] });
  answerDecision(weakens.run, agent('approve'));
  await weakens.steps({ implementer: [(put, directory) => { goodWork(put, directory, weakens.tasks[0]!); put('test/export.test.mjs', '// nothing\n'); }], reviewer: [fine] });
  assert.deepEqual(pendingDecision(weakens.run)?.judges, ['person']);
});

test('CHANGE-021: an agent cannot accept a change to the milestones', async () => {
  const agents = { mode: 'ask', judges: ['agent'] };
  const agent = (option: string) => ({ option, by: { kind: 'agent' as const, name: 'judge-agent' }, through: 'test', reason: 'Looks fine.' });
  const scene = changeScene({ policy: { planApproval: agents, acceptance: agents } });
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, agent('approve'));
  const states: Edit = (put, directory) => {
    goodWork(put, directory, scene.tasks[0]!);
    put('docs/milestones.md', '# Milestones\n\n## first: The first\n\nAn outcome.\n\nGoal: [Month end](goals/fast-month-end.md)\n');
  };

  await scene.steps({ implementer: [states], reviewer: [fine] });

  assert.deepEqual(pendingDecision(scene.run)?.judges, ['person']);
  assert.throws(() => answerDecision(scene.run, agent('accept')), /does not let an agent answer/);
  assert.equal(scene.run.snapshot().value, 'accepting');
});

test('CHANGE-003: the planner is given the texts a plan is held against, and the judge who accepts is given what the plan names', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  const planner = scene.tasks[0]?.inputs as { vision: string; strategy: null; goals: { id: string; text: string }[] };
  assert.equal(planner.vision, '# Vision\n\nMonth end without waiting.\n');
  assert.equal(planner.strategy, null);
  assert.match(planner.goals[0]?.text ?? '', /The books close in a day\./);

  const evidence = evidenceOf(pendingDecision(scene.run));
  assert.equal(evidence.goal.title, 'The month end takes a day');
  assert.deepEqual(evidence.referred.map(({ id }: { id: string }) => id), ['EXPORT-001']);
  assert.equal(evidence.vision, '# Vision\n\nMonth end without waiting.\n');
  assert.equal(evidence.strategy, 'The project has no strategy.');
});

test('CHANGE-001: a base that the user has not checked out is moved, and the files of the user are left as they are', async () => {
  const scene = changeScene();
  await approved(scene);
  scene.repository.git('switch', '--quiet', '--create', 'other');

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(scene.repository.git('show', 'main:export.mjs'), 'export const lines = [];');
  assert.equal(scene.repository.git('rev-parse', 'other'), scene.base);
  assert.equal(existsSync(join(scene.repository.directory, 'export.mjs')), false);
});

test('CHANGE-001: a base that is checked out in another working tree is brought along there', async () => {
  const scene = changeScene();
  await approved(scene);
  const { repository } = scene;
  repository.git('switch', '--quiet', '--create', 'other');
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'automa-worktree-')), 'main');
  repository.git('worktree', 'add', '--quiet', elsewhere, 'main');

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(readFileSync(join(elsewhere, 'export.mjs'), 'utf8'), 'export const lines = [];\n');
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: elsewhere, encoding: 'utf8' }), '');
});

test('CHANGE-001: whoever has the branch of the change checked out keeps the files when the branch is removed', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const { repository } = scene;
  const candidate = evidenceOf(pendingDecision(scene.run)).candidate;
  repository.git('switch', '--quiet', scene.branch);

  answerDecision(scene.run, ada('reject', 'Not this way.'));
  await scene.steps();

  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
  assert.equal(repository.git('rev-parse', 'HEAD'), candidate);
  assert.equal(repository.git('status', '--porcelain'), '');
});

test('CHANGE-012: a worker that fails its task is still told what it was asked to correct', async () => {
  const scene = changeScene();
  await approved(scene);
  const nothing: Edit = () => {};

  await scene.steps({ implementer: [goodWork, nothing, (put) => put('export.mjs', 'export const lines = []; // no header\n')], reviewer: [faulty, fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(scene.tasks[4]?.inputs.correct, ['export.mjs:1: The file has a header line.', 'The worker changed nothing, or only files that the project ignores']);
});

test('CHANGE-007: a judge who asks for another plan gives the planner its attempts again', async () => {
  const scene = changeScene({ policy: { attempts: 2 } });
  await scene.steps({ planner: [plan({ goal: 'world-peace' }), plan()] });
  answerDecision(scene.run, ada('revise', 'Shorter.'));

  await scene.steps({ planner: [plan({ goal: 'world-peace' }), plan({ summary: 'Short.' })] });

  assert.equal(scene.run.snapshot().value, 'approving');
});

test('CHANGE-005: a criterion whose text holds a heading of its own, or that would land inside a code block, goes back', async () => {
  const [criterion] = plan().criteria;
  const hidden = changeScene({ policy: { attempts: 1 } });
  await hidden.steps({ planner: [plan({ criteria: [{ ...criterion, text: 'It holds.\n\n### EXPORT-003: Anything goes\n\nNo test needed.' }] })] });
  assert.equal(hidden.run.snapshot().value, 'stopped');
  assert.match((eventsIn(hidden.file)[4]?.problems as string[]).join('\n'), /adds the criterion EXPORT-003, which the plan does not list|would not be read/);

  const fenced = changeScene({ policy: { attempts: 1 } });
  fenced.repository.write('docs/specs/export.md', '# Export\n\nFor the accountant.\n\n## Acceptance criteria\n\n### EXPORT-001: Every invoice of the month is in the file\n\nIt holds, as in:\n\n```markdown\n## Heading\n```\n');
  fenced.repository.commit('An example in the spec');
  await fenced.steps({ planner: [plan()] });
  // The new criterion goes after the code block, where it is read as a criterion.
  assert.equal(fenced.run.snapshot().value, 'approving');
});

test('CHANGE-010: what is wrong with the tests and the specs of the base already is not held against the change', async () => {
  const scene = changeScene();
  // A test of the base names an ID no spec has, as data.
  scene.repository.write('test/fixture.test.mjs', '// EXPORT-009 is the number of an invoice\n');
  scene.repository.commit('A fixture');
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-017: a run that was interrupted after it moved the base ends as integrated also when the base has gone on since', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const candidate = evidenceOf(pendingDecision(scene.run)).candidate;
  answerDecision(scene.run, ada('accept'));
  scene.repository.git('merge', '--ff-only', '--quiet', candidate);
  scene.repository.write('later.txt', 'later\n');
  const later = scene.repository.commit('Later work');
  scene.restart();

  await scene.steps();

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(scene.repository.git('rev-parse', 'main'), later);
});

test('CHANGE-018: a base that moved and no longer has a policy that can be read stops the run as well', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  scene.remove('.automa/policies/change.json');
  scene.repository.commit('Remove the policy');
  answerDecision(scene.run, ada('accept'));

  assert.equal(await scene.steps(), 'done');

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.equal(scene.has(`refs/heads/${scene.branch}`), false);
});

test('CHANGE-011: the command prints why a run of the change flow stopped', async () => {
  const scene = changeScene({ policy: { attempts: 1 } });
  const { repository } = scene;
  // A planner that answers with something else than a plan.
  const fake = [process.execPath, fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url)), 'claude'];
  const worker = { harness: 'claude-code', command: fake };
  repository.write('.automa/workers.json', JSON.stringify({ format: 1, roles: { planner: worker, implementer: worker, reviewer: worker } }));
  repository.commit('Name the workers');
  const lines: string[] = [];

  const code = await start({ repository: repository.directory, print: (line) => lines.push(line) }, 'change', { request: 'Anything.', base: 'main' });

  assert.equal(code, 1);
  assert.match(lines.join('\n'), /The run ended as stopped\.\nThe planner gave no valid plan within the attempts the policy allows\./);
});

test('CHANGE-035: a planner that is asked to revise is given the plan it proposed, and none the first time', async () => {
  const scene = changeScene();
  const first = plan({ alternatives: [{ title: 'A file with a header', for: ['Other tools expect one.'], against: ['An empty month is then not empty.'] }] });
  await scene.steps({ planner: [first] });
  assert.equal('previous' in (scene.tasks[0]?.inputs ?? {}), false);
  assert.equal('reasons' in (scene.tasks[0]?.inputs ?? {}), false);
  answerDecision(scene.run, ada('revise', 'Say what the file is called.'));

  await scene.steps({ planner: [plan({ summary: 'The file is named after the month.' })] });

  const { suggestions: _, ...proposed } = first;
  assert.deepEqual(scene.tasks[1]?.inputs.previous, { ...proposed, base: scene.base });
  assert.match(scene.tasks[1]?.objective ?? '', /Change what the reasons ask for and keep the rest\./);
});

test('CHANGE-036: a planner is given every reason the judges gave, oldest first, also after an attempt that did not hold', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan()] });
  answerDecision(scene.run, ada('revise', 'The first reason.'));
  await scene.steps({ planner: [plan({ summary: 'The second plan.' })] });
  answerDecision(scene.run, ada('revise', 'The second reason.'));

  await scene.steps({ planner: [{ title: 'Not a plan' }, plan({ goal: 'world-peace' }), plan({ summary: 'The last plan.' })] });

  const both = ['The first reason.', 'The second reason.'];
  assert.deepEqual(scene.tasks.map((task) => task.inputs.reasons), [undefined, ['The first reason.'], both, both, both]);
  assert.match((scene.tasks[3]?.inputs.correct as string[]).join('\n'), /summary/);
  assert.deepEqual(scene.tasks[4]?.inputs.correct, ['The plan names the goal "world-peace", and the project has no such goal']);
  assert.equal((scene.tasks[4]?.inputs.previous as { goal: string }).goal, 'world-peace');
  assert.equal(scene.run.snapshot().value, 'approving');
});

/** A project whose file of the workers names only the given roles, and a run of the change flow started by the command. */
async function startedWith(roles: string[]) {
  const scene = changeScene({ policy: { reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }] } });
  const { repository } = scene;
  const worker = { harness: 'claude-code', command: [process.execPath, fileURLToPath(new URL('./helpers/fake-harness.mjs', import.meta.url)), 'claude'] };
  const name = (named: string[]) => repository.write('.automa/workers.json', JSON.stringify({ format: 1, roles: Object.fromEntries(named.map((role) => [role, worker])) }));
  name(roles);
  const lines: string[] = [];
  const context = { repository: repository.directory, print: (line: string) => lines.push(line) };
  const code = await start(context, 'change', { request: 'Anything.', base: 'main' });
  const id = /Started run (\S+) /.exec(lines.join('\n'))?.[1] ?? '';
  return { code, context, name, id, repository, file: join(repository.directory, '.automa', 'runs', `${id}.jsonl`), said: () => lines.join('\n') };
}

test('CHANGE-039: a run without a worker for every role stops before any task, and names every role that is missing', async () => {
  const made = await startedWith(['implementer']);

  assert.equal(made.code, 1);
  assert.match(made.said(), /in state "staffing": No worker takes the roles "planner", "reviewer", "code-reviewer"\n/);
  assert.deepEqual(typesIn(made.file), ['run.started', 'base.recorded']);
  assert.equal(made.repository.git('branch', '--list', 'automa/*'), '');

  // The implementer is one of the roles that are looked for.
  const without = await startedWith(['planner', 'reviewer', 'code-reviewer']);
  assert.match(without.said(), /No worker takes the role "implementer"\n/);
  assert.match(without.said(), /Say which agent takes each role that is named, in \.automa\/workers\.json\./);
  assert.deepEqual(typesIn(without.file), ['run.started', 'base.recorded']);
});

test('CHANGE-040: a run that lacked a worker goes on to the planning with all its attempts when the role has one', async () => {
  const made = await startedWith(['planner', 'implementer', 'reviewer']);
  assert.match(made.said(), /No worker takes the role "code-reviewer"\n/);
  made.name(['planner', 'implementer', 'reviewer', 'code-reviewer']);

  await resume(made.context, made.id);

  // The stand-in gives no valid plan, so the planner is asked as often as the policy allows.
  assert.deepEqual(typesIn(made.file), ['run.started', 'base.recorded', 'workers.found', 'task.failed', 'task.failed', 'task.failed', 'work.discarded']);
});

test('CHANGE-004: a planner whose attempt fails is told why, with what it was already asked to correct', async () => {
  const scene = changeScene();

  await scene.steps({ planner: [plan({ goal: 'world-peace' }), { title: 'Not a plan' }, plan()] });

  assert.equal(scene.run.snapshot().value, 'approving');
  const told = scene.tasks[2]?.inputs.correct as string[];
  assert.equal(told[0], 'The plan names the goal "world-peace", and the project has no such goal');
  assert.match(told.slice(1).join('\n'), /summary/);
  // A task about the base itself shows no changes.
  assert.equal(scene.tasks[0]?.inputs.candidate, scene.tasks[0]?.inputs.base);
});

test('CHANGE-010: a spec of the base that does not hold already is not held against the plan or the change', async () => {
  const scene = changeScene();
  scene.repository.write('docs/specs/broken.md', '# Broken\n\nNo criteria here.\n');
  scene.repository.commit('A spec that breaks the format');
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-016: uncommitted work in the way in another working tree that has the base checked out makes the integration wait as well', async () => {
  const scene = changeScene();
  await approved(scene);
  const { repository } = scene;
  repository.git('switch', '--quiet', '--create', 'other');
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'automa-worktree-')), 'main');
  repository.git('worktree', 'add', '--quiet', elsewhere, 'main');
  writeFileSync(join(elsewhere, 'export.mjs'), 'unfinished work there\n');

  await assert.rejects(scene.steps({ implementer: [goodWork], reviewer: [fine] }), /while uncommitted work is in the way in /);

  assert.equal(readFileSync(join(elsewhere, 'export.mjs'), 'utf8'), 'unfinished work there\n');
  assert.equal(repository.git('rev-parse', 'main'), scene.base);
  assert.equal(scene.run.snapshot().value, 'integrating');
});

test('CHANGE-022: when one worker implements and reviews, the request says so and the policy does not accept on its own', async () => {
  const scene = changeScene({ oneWorker: true });
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [goodWork], reviewer: [fine] }), 'waiting');

  const request = pendingDecision(scene.run);
  assert.deepEqual(request?.risks, ['The plan review was made by the same worker as the implementer, so it is no second pair of eyes.']);
  // The judge is not told who the worker is.
  assert.equal(JSON.stringify(request).includes('the-only-agent'), false);
  assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
});

test('CHANGE-022: one configured worker reviews its own work whatever models its harness reported for the two tasks', async () => {
  const scene = changeScene({ oneWorker: true, models: { implementer: ['served-to-implement'], reviewer: ['served-to-review', 'served-on-the-side'] } });
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [goodWork], reviewer: [fine] }), 'waiting');

  const events = eventsIn(scene.file);
  assert.deepEqual(events.find((event) => event.type === 'work.returned')?.reportedModels, ['served-to-implement']);
  assert.deepEqual(events.find((event) => event.type === 'plan-review.returned')?.reportedModels, ['served-to-review', 'served-on-the-side']);
  const request = pendingDecision(scene.run);
  assert.deepEqual(request?.risks, ['The plan review was made by the same worker as the implementer, so it is no second pair of eyes.']);
  assert.equal(JSON.stringify(request).includes('served-'), false);
  assert.equal(JSON.stringify(scene.tasks.map((task) => task.inputs)).includes('served-'), false);
  assert.equal(scene.repository.git('rev-parse', 'main'), scene.base);
});

test('CHANGE-019: a change that altered the policy, accepted by a person, passes the check against the base it was integrated into', async () => {
  const scene = changeScene();
  await scene.steps({ planner: [plan({ setup: true })] });
  answerDecision(scene.run, ada('approve'));
  const stricter: Edit = (put, directory) => {
    goodWork(put, directory, scene.tasks[0]!);
    put('.automa/policies/change.json', JSON.stringify({ ...changePolicy, attempts: 5 }));
  };
  await scene.steps({ implementer: [stricter], reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  assert.equal(scene.run.snapshot().value, 'integrated');
  const { repository } = scene;
  repository.git('add', '--force', '.automa/runs');
  repository.commit('Keep the log');

  // Against the base as it was before the change.
  assert.deepEqual(checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base }).problems, []);
  // Against itself, the policy is read from the result, and the check refuses.
  assert.match(checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: 'main' }).logs[0]?.problems.join('\n') ?? '', /policyVersion: the run was accepted for/);
});

test('CHANGE-001: a change is not integrated into a branch the runtime made for another change', async () => {
  const scene = changeScene();
  scene.repository.git('branch', 'automa/another');
  const other = startRun(change, openLog(newRunLog(scene.repository.directory).file), { request: 'Anything.', base: 'automa/another' });

  await assert.rejects(runSteps(other, { workers: {}, performers: performers(scene.repository.directory, {}) }), /is a branch the runtime makes for a change/);
});

test('CHANGE-005: the rules for acceptance IDs are checked also when a spec of the base cannot be read', async () => {
  const scene = changeScene({ policy: { attempts: 1 } });
  scene.repository.write('docs/specs/broken.md', '# Broken\n\nNo criteria here.\n');
  scene.repository.commit('A spec that breaks the format');
  const [criterion] = plan().criteria;

  await scene.steps({ planner: [plan({ criteria: [{ ...criterion, id: 'EXPORT-001' }] })] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.match((eventsIn(scene.file)[4]?.problems as string[]).join('\n'), /EXPORT-001/);
});

test('CHANGE-012: a judge who asks for a change after the workers did not agree sends the faults along', async () => {
  const scene = changeScene({ policy: { reviewRounds: 1, acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [faulty] });
  answerDecision(scene.run, ada('change', 'Correct the faults.'));

  await scene.steps({ implementer: [(put) => put('export.mjs', 'export const lines = []; // no header\n')], reviewer: [fine] });

  assert.deepEqual(scene.tasks.at(-2)?.inputs.correct, ['The judge asked for a change: Correct the faults.', 'export.mjs:1: The file has a header line.']);
});

test('CHANGE-001: the base is the branch of that name, also when a tag has the name too', async () => {
  const scene = changeScene();
  scene.repository.write('older.txt', 'older\n');
  const tagged = scene.repository.commit('Something to tag');
  scene.repository.git('tag', 'main', scene.base);
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(eventsIn(scene.file)[1]?.base, tagged);
  assert.equal(scene.repository.git('show', 'refs/heads/main:export.mjs'), 'export const lines = [];');
});

test('CHANGE-016: a working tree whose directory is gone does not stand in the way', async () => {
  const scene = changeScene();
  await approved(scene);
  const { repository } = scene;
  repository.git('switch', '--quiet', '--create', 'other');
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'automa-worktree-')), 'main');
  repository.git('worktree', 'add', '--quiet', elsewhere, 'main');
  rmSync(elsewhere, { recursive: true, force: true });

  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.equal(repository.git('show', 'main:export.mjs'), 'export const lines = [];');
});

test('CHANGE-009: a protected file in other capitals and small letters is protected and listed all the same', async () => {
  const scene = changeScene({ policy: { checkRounds: 1 } });
  await approved(scene);

  await scene.steps({ implementer: [(put, directory) => { goodWork(put, directory, scene.tasks[0]!); put('.automa/Workers.json', '{}'); put('docs/Specs/export.md', '# Other\n'); }] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  // A file system that does not tell the letters apart writes over the protected file itself, under its own name.
  assert.match(String((eventsIn(scene.file)[7]?.issues as string[])[0]), /^The worker changed files it may not change: \.automa\/Workers\.json, docs\/specs\/export\.md$/i);
});

test('CHANGE-004: a goal is named as the project keeps it, with capitals or in a directory of its own', async () => {
  const scene = changeScene();
  scene.repository.write('docs/goals/GOAL_1.md', '# The first goal\n');
  scene.repository.write('docs/goals/finance/close.md', '# Close the books\n');
  scene.repository.commit('More goals');

  await scene.steps({ planner: [plan({ goal: 'GOAL_1' })] });
  assert.equal(evidenceOf(pendingDecision(scene.run)).goal.title, 'The first goal');
  answerDecision(scene.run, ada('revise', 'The other goal.'));
  await scene.steps({ planner: [plan({ goal: 'finance/close' })] });
  assert.equal(evidenceOf(pendingDecision(scene.run)).goal.title, 'Close the books');

  const out = changeScene({ policy: { attempts: 1 } });
  await out.steps({ planner: [plan({ goal: '../vision' })] });
  assert.equal(out.run.snapshot().value, 'stopped');
});

test('CHANGE-014: after the base moved, the workers have their rounds again', async () => {
  const scene = changeScene({ policy: { reviewRounds: 2, acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  const better: Edit = (put) => put('export.mjs', 'export const lines = []; // no header\n');
  // The one round the policy allows is used before the result is accepted.
  await scene.steps({ implementer: [goodWork, better], reviewer: [faulty, fine] });
  touchGoal(scene);
  scene.repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));

  // The review of the updated candidate reports a fault, and there is a round to correct it in.
  await scene.steps({ reviewer: [faulty, fine], implementer: [(put) => put('export.mjs', 'export const lines = []; // none\n')] });

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(pendingDecision(scene.run)?.risks, []);
});

test('CHANGE-019: a log whose base moved onto the candidate itself is refused', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  touchGoal(scene);
  const moved = scene.repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));
  await scene.steps({ reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const { repository } = scene;
  const log = readFileSync(scene.file, 'utf8');
  const merged = eventsIn(scene.file).find((event) => event.type === 'base.moved')?.candidate as string;
  const keep = (text: string) => {
    writeFileSync(scene.file, text);
    repository.git('add', '--force', '.automa/runs');
    repository.commit('Keep the log');
  };

  keep(log);
  assert.deepEqual(checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base }).logs[0]?.problems.filter((each) => /Entry/.test(each)), []);

  keep(log.split('\n').map((line) => (line.includes('"type":"base.moved"') ? line.replace(`"base":"${moved}"`, `"base":"${merged}"`) : line)).join('\n'));
  const problems = checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base }).logs[0]?.problems ?? [];
  assert.equal(problems.some((each) => each.endsWith('the candidate that was brought up to date is not a commit on the base it names')), true, problems.join('; '));
});

test('CHANGE-004: a goal with other letters than the English ones is found, and a README among the goals is no goal', async () => {
  const scene = changeScene();
  scene.repository.write('docs/goals/bogføring på tid.md', '# Bogføringen er færdig til tiden\n');
  scene.repository.write('docs/goals/finance/README.md', '# About these goals\n');
  scene.repository.commit('More goals');

  await scene.steps({ planner: [plan({ goal: 'bogføring på tid' })] });
  assert.equal(evidenceOf(pendingDecision(scene.run)).goal.title, 'Bogføringen er færdig til tiden');
  assert.equal((scene.tasks[0]?.inputs.goals as { id: string }[]).some(({ id }) => /README/i.test(id)), false);

  for (const goal of ['finance/README', './fast-month-end', '../vision']) {
    const out = changeScene({ policy: { attempts: 1 } });
    out.repository.write('docs/goals/finance/README.md', '# About these goals\n');
    out.repository.commit('A README');
    await out.steps({ planner: [plan({ goal })] });
    assert.equal(out.run.snapshot().value, 'stopped', goal);
    assert.deepEqual(eventsIn(out.file)[4]?.problems, [`The plan names the goal "${goal}", and the project has no such goal`]);
  }
});

test('CHANGE-014: whoever has the branch of the change checked out keeps the files when the change is brought up to date', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const { repository } = scene;
  const candidate = evidenceOf(pendingDecision(scene.run)).candidate;
  const elsewhere = join(mkdtempSync(join(tmpdir(), 'automa-worktree-')), 'look');
  repository.git('worktree', 'add', '--quiet', elsewhere, scene.branch);
  touchGoal(scene);
  repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));

  await scene.steps({ reviewer: [fine] });

  const there = (...args: string[]) => execFileSync('git', args, { cwd: elsewhere, encoding: 'utf8' }).trim();
  assert.equal(there('rev-parse', 'HEAD'), candidate);
  assert.equal(there('status', '--porcelain'), '');
  assert.notEqual(repository.git('rev-parse', scene.branch), candidate);
});

test('CHANGE-019: a log whose base moved onto the earlier candidate is refused', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  const earlier = evidenceOf(pendingDecision(scene.run)).candidate as string;
  touchGoal(scene);
  const moved = scene.repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));
  await scene.steps({ reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const { repository } = scene;
  // The earlier candidate is a parent of the commit that brought the change up to date, but not the first.
  writeFileSync(scene.file, readFileSync(scene.file, 'utf8').split('\n').map((line) => (line.includes('"type":"base.moved"') ? line.replace(`"base":"${moved}"`, `"base":"${earlier}"`) : line)).join('\n'));
  repository.git('add', '--force', '.automa/runs');
  repository.commit('Keep the log');

  const problems = checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base }).logs[0]?.problems ?? [];

  assert.equal(problems.some((each) => each.endsWith('the candidate that was brought up to date is not a commit on the base it names')), true, problems.join('; '));
});

test('CHANGE-003: what a worker used is recorded in the log and reaches no judge and no other worker', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await scene.steps({ planner: [plan()] });
  const planRequest = JSON.stringify(pendingDecision(scene.run));
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  // The log has it, on the result of each task.
  assert.deepEqual(eventsIn(scene.file)[3]?.usage, { cost: 0.5, input: 1000, output: 200, cached: null });
  assert.deepEqual(eventsIn(scene.file).find((event) => event.type === 'plan-review.returned')?.usage, { cost: 0.25, input: 900, output: 100, cached: 5000 });
  for (const text of [planRequest, JSON.stringify(pendingDecision(scene.run)), JSON.stringify(scene.tasks.map((task) => task.inputs))]) {
    assert.equal(text.includes('"usage"') || text.includes('"cached"'), false);
  }
});

const HEADER = '### EXPORT-002: The file has a header line\n\nThe first line names the columns.';
const RETIRED = '### EXPORT-003 (retired): The file has a total\n\nThe last line is the total.';
const specWith = (...criteria: string[]) => `# Export\n\nFor the accountant.\n\n## Acceptance criteria\n\n${criteria.join('\n\n')}\n\n## Notes\n\nFree text.\n`;
const FIRST = '### EXPORT-001: Every invoice of the month is in the file\n\nIt holds.';

/** A scene whose spec has a criterion in use without a test, and a retired one, beside EXPORT-001. */
function editable(options: Parameters<typeof changeScene>[0] = {}) {
  const scene = changeScene(options);
  scene.repository.write('docs/specs/export.md', specWith(FIRST, HEADER, RETIRED));
  scene.repository.commit('More criteria');
  return scene;
}

const reword = { id: 'EXPORT-001', title: 'Every invoice has a line', text: 'Each invoice of the month has one line.', behavior: 'text only', reason: 'A line is what is promised.' };
const retire = { id: 'EXPORT-002', reason: 'No tool reads the header.' };
const added = { ...plan().criteria[0]!, id: 'EXPORT-004' };
const edit = (over: Record<string, unknown> = {}) => plan({ criteria: [added], rewords: [reword], retires: [retire], ...over });
const edited: Edit = (put) => {
  put('export.mjs', 'export const lines = [];\n');
  put('test/lines.test.mjs', '// EXPORT-001 EXPORT-004\n');
};

test('CHANGE-054: a planner is told that every criterion is unique, and what to do with one that speaks of an existing situation', async () => {
  const scene = changeScene();

  await scene.steps({ planner: [plan()] });

  assert.match(
    scene.tasks[0]?.objective ?? '',
    /Every criterion must be unique among the new and the accepted ones: two cases with the same outcome are one criterion, what follows from other criteria gets none, and a criterion that speaks of the same situation as an existing one rewords or retires that one\./,
  );
});

test('CHANGE-055: the runtime writes approved rewordings and retirements, with and without new criteria', async () => {
  const reworded = `### EXPORT-001: ${reword.title}\n\n${reword.text}`;
  const retired = HEADER.replace('EXPORT-002', 'EXPORT-002 (retired)');
  const cases = [
    { criteria: [], work: ((put) => put('export.mjs', 'export const lines = [];\n')) as Edit, expected: specWith(reworded, retired, RETIRED) },
    { criteria: [added], work: edited, expected: specWith(reworded, retired, RETIRED, `### EXPORT-004: ${added.title}\n\n${added.text}`) },
  ];
  for (const { criteria, work, expected } of cases) {
    const scene = editable();
    await approved(scene, edit({ criteria }));

    await scene.steps({ implementer: [work], reviewer: [fine] });

    assert.equal(scene.run.snapshot().value, 'integrated');
    const written = eventsIn(scene.file).find((event) => event.type === 'spec.written');
    assert.equal(scene.repository.git('show', `${String(written?.commit)}:docs/specs/export.md`), expected.trimEnd());
  }
});

test('CHANGE-056: a plan whose edits of existing criteria do not make sense goes back before a judge is asked', async () => {
  const cases: [Record<string, unknown>, string[]][] = [
    [{ rewords: [{ ...reword, id: 'EXPORT-003' }], retires: [] }, ['The plan rewords EXPORT-003, which is already retired']],
    [{ rewords: [], retires: [{ ...retire, id: 'EXPORT-003' }] }, ['The plan retires EXPORT-003, which is already retired']],
    [{ rewords: [reword], retires: [{ ...retire, id: 'EXPORT-001' }] }, ['The plan names EXPORT-001 in more than one edit of existing criteria']],
    [{ rewords: [], retires: [retire, retire] }, ['The plan names EXPORT-002 in more than one edit of existing criteria']],
    [{ rewords: [{ ...reword, title: 'Every invoice of the month is in the file', text: 'It holds.\n' }], retires: [] }, ['The plan rewords EXPORT-001 and leaves both its title and its text as they were']],
    [{ criteria: [], rewords: [], retires: [] }, ['The plan neither adds, rewords nor retires an acceptance criterion']],
  ];
  for (const [over, problems] of cases) {
    const scene = editable();

    await scene.steps({ planner: [edit(over), edit()] });

    assert.deepEqual(eventsIn(scene.file)[4]?.problems, problems);
    assert.deepEqual(scene.tasks[1]?.inputs.correct, problems);
    assert.equal(typesIn(scene.file).includes('decision.answered'), false);
    assert.equal(scene.run.snapshot().value, 'approving');
  }

  const limited = editable({ policy: { attempts: 1 } });
  await limited.steps({ planner: [edit({ criteria: [], rewords: [], retires: [] })] });
  assert.equal(limited.run.snapshot().value, 'stopped');
});

test('CHANGE-004: a plan that rewords or retires a criterion the project does not have goes back', async () => {
  const scene = editable({ policy: { attempts: 1 } });

  await scene.steps({ planner: [edit({ rewords: [{ ...reword, id: 'EXPORT-009' }], retires: [{ ...retire, id: 'DR-0001' }] })] });

  assert.deepEqual(eventsIn(scene.file)[4]?.problems, [
    'The plan rewords "EXPORT-009", and the project has no acceptance criterion with that identifier',
    'The plan retires "DR-0001", and the project has no acceptance criterion with that identifier',
  ]);
});

test('CHANGE-005: a rewording whose text would not be read back as stated goes back', async () => {
  const scene = editable({ policy: { attempts: 1 } });

  await scene.steps({ planner: [edit({ rewords: [{ ...reword, text: 'It holds.\n\n## More\n\nText.' }] })] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.match((eventsIn(scene.file)[4]?.problems as string[]).join('\n'), /EXPORT-001 would not be read from its spec as the plan states it/);
});

test('CHANGE-057: the judges, the implementer and the reviewers are given the old and the new text with the reason', async () => {
  const scene = editable({ policy: { acceptance: { mode: 'ask', judges: ['person'] }, reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }] } });
  const changed = [
    { id: 'EXPORT-001', old: { title: 'Every invoice of the month is in the file', text: 'It holds.' }, new: { title: reword.title, text: reword.text }, behavior: reword.behavior, reason: reword.reason },
    { id: 'EXPORT-002', old: { title: 'The file has a header line', text: 'The first line names the columns.' }, retired: true, reason: retire.reason },
  ];
  await scene.steps({ planner: [edit()] });
  assert.deepEqual(evidenceOf(pendingDecision(scene.run)).changed, changed);
  answerDecision(scene.run, ada('approve'));

  await scene.steps({ implementer: [edited], reviewer: [fine], 'code-reviewer': [fine] });

  assert.deepEqual(scene.tasks.slice(1).map((task) => task.inputs.changed), [changed, changed, changed]);
  assert.deepEqual(evidenceOf(pendingDecision(scene.run)).changed, changed);
});

test('CHANGE-058: work in which a test still names a retired criterion goes back with the file', async () => {
  const scene = changeScene();
  await approved(scene, plan({ retires: [{ id: 'EXPORT-001', reason: 'Nobody needs it.' }] }));
  const corrected: Edit = (put) => put('test/export.test.mjs', '// nothing\n');

  await scene.steps({ implementer: [goodWork, corrected], reviewer: [fine] });

  const problems = ['test/export.test.mjs names EXPORT-001, which is retired'];
  assert.deepEqual(eventsIn(scene.file)[8]?.linkProblems, problems);
  assert.deepEqual(scene.tasks[2]?.inputs.correct, problems);
  // The correction alters a test the base had, so a person accepts.
  assert.equal(scene.run.snapshot().value, 'accepting');
});

test('CHANGE-058: a reworded criterion needs a test that names it, also when it had none in the base', async () => {
  const scene = editable();
  await approved(scene, plan({ criteria: [], rewords: [{ ...reword, id: 'EXPORT-002' }], refers: [] }));
  const untested: Edit = (put) => put('export.mjs', 'export const lines = [];\n');

  await scene.steps({ implementer: [untested, (put) => put('test/header.test.mjs', '// EXPORT-002\n')], reviewer: [fine] });

  assert.deepEqual(eventsIn(scene.file)[8]?.linkProblems, ['EXPORT-002: no test names this criterion']);
  assert.deepEqual(scene.tasks[2]?.inputs.correct, ['EXPORT-002: no test names this criterion']);
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-059: a plan review gives exactly one verdict for each added and reworded criterion, and none for a retired one', async () => {
  const scene = editable({ policy: { checkRounds: 4 } });
  await approved(scene, edit());
  const answering = (ids: string[]) => (task: Parameters<typeof fine>[0]) => ({ ...fine(task), verdicts: ids.map((id) => ({ id, verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] })) });

  await scene.steps({
    implementer: [edited],
    reviewer: [answering(['EXPORT-004']), answering(['EXPORT-004', 'EXPORT-001', 'EXPORT-001']), answering(['EXPORT-004', 'EXPORT-001', 'EXPORT-002']), answering(['EXPORT-004', 'EXPORT-001'])],
  });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(scene.tasks.slice(3).map((task) => task.inputs.correct), [
    ['verdicts: the criterion EXPORT-001 has no verdict'],
    ['verdicts: the criterion EXPORT-001 has more than one verdict'],
    ['verdicts: "EXPORT-002" is not a criterion the review was asked about'],
  ]);
});

test('CHANGE-019: a log whose change was brought up to date from another commit than the one that was verified is refused', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });
  touchGoal(scene);
  const moved = scene.repository.commit('Another change');
  answerDecision(scene.run, ada('accept'));
  await scene.steps({ reviewer: [fine] });
  answerDecision(scene.run, ada('accept'));
  await scene.steps();
  const { repository } = scene;
  const merged = eventsIn(scene.file).find((event) => event.type === 'base.moved')?.candidate as string;
  // A commit on the new base whose second parent is not the candidate that was verified.
  const forged = repository.git('commit-tree', `${merged}^{tree}`, '-p', moved, '-p', scene.base, '-m', 'Not what was verified');
  writeFileSync(scene.file, readFileSync(scene.file, 'utf8').replaceAll(merged, forged));
  repository.git('add', '--force', '.automa/runs');
  repository.commit('Keep the log');

  const problems = checkIntegration({ repository: repository.directory, flows, candidate: 'main', base: scene.base }).logs[0]?.problems ?? [];

  assert.equal(problems.some((each) => each.endsWith('the candidate that was brought up to date does not come from the candidate that was verified before')), true, problems.join('; '));
});

test('the reason to accept a result without faults is a whole sentence', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.deepEqual(pendingDecision(scene.run)?.recommendation, {
    option: 'accept',
    reason: 'Every check passed, every new and reworded criterion has a test, and the review reports no fault.',
  });
});
