// The reviews of the change flow: a policy names a plan review, a code review
// or both, with simulated workers.
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import './helpers/clock.ts';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import type { WorkerTask } from '../src/kernel/runner.ts';
import { inboxIn } from '../src/runtime/inbox.ts';
import { ada, changeScene, faulty, fine, goodWork, plan, verdicts } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn, feature, scene as prScene, typesIn } from './helpers/scene.ts';

const planReview = { kind: 'plan', role: 'reviewer' };
const codeReview = { kind: 'code', role: 'code-reviewer' };
const both = { reviews: [planReview, codeReview] };

type Scene = ReturnType<typeof changeScene>;

async function approved(scene: Scene, proposed = plan()) {
  await scene.steps({ planner: [proposed] });
  answerDecision(scene.run, ada('approve'));
}

const evidenceOf = (scene: Scene) => (pendingDecision(scene.run)?.evidence ?? {}) as Record<string, any>;
const reviewTasks = (scene: Scene) => scene.tasks.filter((task) => task.role === 'reviewer' || task.role === 'code-reviewer');
const rolesOf = (scene: Scene) => scene.tasks.map((task) => task.role);
const better: Edit = (put) => put('export.mjs', 'export const lines = []; // no header\n');

const judged = (verdict: string, reason: string) => (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Judged.', findings: [], ...verdicts(task, verdict, reason), suggestions: [] });
const found = (text: string, summary = 'Something is wrong.') => (task: WorkerTask) => ({
  candidate: task.inputs.candidate,
  summary,
  findings: [{ severity: 'fault', file: 'export.mjs', line: 1, text }],
  ...verdicts(task),
  suggestions: [],
});

test('CHANGE-023: each review the policy names is a task of its own for the worker of its role', async () => {
  const scene = changeScene({ policy: both });
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(reviewTasks(scene).map((task) => [task.role, task.result]), [['reviewer', 'plan-review.returned'], ['code-reviewer', 'code-review.returned']]);
});

test('CHANGE-023: a policy with no review, a kind twice or a kind the flow does not have is not valid, and no run goes on under it', async () => {
  for (const reviews of [[], [planReview, { kind: 'plan', role: 'code-reviewer' }], [{ kind: 'style', role: 'reviewer' }]]) {
    const scene = changeScene({ policy: { reviews } });

    await assert.rejects(scene.steps({ planner: [plan()] }), /refused/);

    assert.equal(scene.run.snapshot().value, 'recording');
    assert.deepEqual(scene.tasks, []);
  }
});

test('CHANGE-024: a policy with one review gives one review task, and the result goes to acceptance, back, or to a judge', async () => {
  const clean = changeScene({ policy: { reviews: [codeReview] } });
  await approved(clean);
  await clean.steps({ implementer: [goodWork], 'code-reviewer': [fine] });
  assert.equal(clean.run.snapshot().value, 'accepting');
  assert.deepEqual(rolesOf(clean), ['planner', 'implementer', 'code-reviewer']);

  const back = changeScene({ policy: { reviews: [codeReview] } });
  await approved(back);
  await back.steps({ implementer: [goodWork, better], 'code-reviewer': [faulty, fine] });
  assert.equal(back.run.snapshot().value, 'accepting');
  assert.deepEqual(rolesOf(back), ['planner', 'implementer', 'code-reviewer', 'implementer', 'code-reviewer']);

  const asked = changeScene({ policy: { reviews: [codeReview], reviewRounds: 1 } });
  await approved(asked);
  assert.equal(await asked.steps({ implementer: [goodWork], 'code-reviewer': [faulty] }), 'waiting');
  assert.equal(asked.run.snapshot().value, 'accepting');
});

test('CHANGE-025: a plan review without exactly one verdict for each criterion of the plan is asked for again, with what was wrong', async () => {
  const scene = changeScene();
  await approved(scene);
  const answering = (given: { id: string; verdict: string; reason: string; files?: string[] }[]) => (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Reviewed.', findings: [], verdicts: given, suggestions: [] });
  const shown = { id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] };
  const { files: _, ...unfiled } = shown;

  await scene.steps({ implementer: [goodWork], reviewer: [answering([]), answering([shown, { ...shown, id: 'EXPORT-001' }]), fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  const asked = reviewTasks(scene);
  assert.equal(asked[0]?.inputs.correct, undefined);
  assert.deepEqual(asked[1]?.inputs.correct, ['verdicts: the criterion EXPORT-002 has no verdict']);
  assert.deepEqual(asked[2]?.inputs.correct, ['verdicts: "EXPORT-001" is not a criterion the review was asked about']);

  for (const without of [unfiled, { ...shown, files: [] }]) {
    const bare = changeScene({ policy: { checkRounds: 1 } });
    await approved(bare);
    await bare.steps({ implementer: [goodWork], reviewer: [answering([without])] });
    assert.deepEqual(eventsIn(bare.file).find((event) => event.type === 'task.failed')?.issues, ['verdicts: the verdict of shown for EXPORT-002 names no file it was made on']);
  }

  const twice = changeScene({ policy: { checkRounds: 1 } });
  await approved(twice);
  await twice.steps({ implementer: [goodWork], reviewer: [answering([shown, shown])] });
  assert.equal(twice.run.snapshot().value, 'stopped');
  assert.deepEqual(eventsIn(twice.file).find((event) => event.type === 'task.failed')?.issues, ['verdicts: the criterion EXPORT-002 has more than one verdict']);
});

test('CHANGE-026: a criterion that is not shown goes back with its ID and the reason, and is a fault for the judge at the limit', async () => {
  const scene = changeScene();
  await approved(scene);
  await scene.steps({ implementer: [goodWork, better], reviewer: [judged('not shown', 'The test checks nothing.'), fine] });
  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(scene.tasks[3]?.inputs.correct, ['EXPORT-002 is not shown: The test checks nothing.']);

  const limit = changeScene({ policy: { reviewRounds: 1 } });
  await approved(limit);
  assert.equal(await limit.steps({ implementer: [goodWork], reviewer: [judged('not shown', 'The test checks nothing.')] }), 'waiting');
  assert.deepEqual(pendingDecision(limit.run)?.risks, ['The review reports 1 fault that the rounds of work did not correct.']);
});

test('CHANGE-027: a criterion that is not verified is a risk a judge of the policy sees, and the work is not sent back', async () => {
  const scene = changeScene({ policy: { acceptance: { mode: 'auto', judges: ['agent'] } } });
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [goodWork], reviewer: [judged('not verified', 'It needs a run.')] }), 'waiting');

  assert.equal(scene.run.snapshot().value, 'accepting');
  assert.deepEqual(rolesOf(scene), ['planner', 'implementer', 'reviewer']);
  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The plan review could not verify EXPORT-002, so it is not shown that the criterion holds.']);
  assert.deepEqual(pendingDecision(scene.run)?.judges, ['agent']);
});

test('CHANGE-028: a code review is asked for faults in the code itself and answers without verdicts', async () => {
  const scene = changeScene({ policy: { reviews: [codeReview], checkRounds: 1 } });
  await approved(scene);
  const withVerdicts = (task: WorkerTask) => ({ ...fine(task), verdicts: [] });

  await scene.steps({ implementer: [goodWork], 'code-reviewer': [withVerdicts] });

  const [task] = reviewTasks(scene);
  assert.match(task?.objective ?? '', /faults in correctness, faults in security, and faults in how the changes fit the code around them/);
  assert.equal('verdicts' in (task?.form?.properties as object), false);
  assert.equal('findings' in (task?.form?.properties as object), true);
  assert.equal(scene.run.snapshot().value, 'stopped');
});

test('CHANGE-029: a later review is given the same candidate and base, and nothing of what the earlier one said', async () => {
  const scene = changeScene({ policy: { ...both, reviewRounds: 1 } });
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [found('A secret fault.', 'A secret summary.')], 'code-reviewer': [fine] });

  const [first, second] = reviewTasks(scene);
  assert.equal(second?.inputs.candidate, first?.inputs.candidate);
  assert.equal(second?.inputs.base, first?.inputs.base);
  assert.deepEqual(Object.keys(second?.inputs ?? {}).sort(), ['base', 'candidate', 'checks', 'commits', 'files', 'goal', 'plan', 'referred', 'removed']);
  assert.doesNotMatch(JSON.stringify(second?.inputs), /secret|fault|verdict|The test shows it/i);
  // The judge is told of the fault that is left, and of no other risk: the work altered nothing the checks rest on.
  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The reviews report 1 fault that the rounds of work did not correct.']);
});

test('CHANGE-030: the faults of all reviews go back together after the last review, and use one round with faults', async () => {
  const scene = changeScene({ policy: { ...both, reviewRounds: 2 } });
  await approved(scene);

  await scene.steps({ implementer: [goodWork, better], reviewer: [found('The first fault.'), fine], 'code-reviewer': [found('The second fault.'), fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.deepEqual(rolesOf(scene), ['planner', 'implementer', 'reviewer', 'code-reviewer', 'implementer', 'reviewer', 'code-reviewer']);
  assert.deepEqual(scene.tasks[4]?.inputs.correct, ['export.mjs:1: The first fault.', 'export.mjs:1: The second fault.']);
});

test('CHANGE-030: when a judge asks for a change, the faults every review still reported go along', async () => {
  const scene = changeScene({ policy: { ...both, reviewRounds: 1 } });
  await approved(scene);
  await scene.steps({ implementer: [goodWork], reviewer: [found('The first fault.')], 'code-reviewer': [found('The second fault.')] });
  answerDecision(scene.run, ada('change', 'Correct them.'));

  await scene.steps({ implementer: [better], reviewer: [fine], 'code-reviewer': [fine] });

  assert.deepEqual(scene.tasks.filter((task) => task.role === 'implementer')[1]?.inputs.correct, ['The judge asked for a change: Correct them.', 'export.mjs:1: The first fault.', 'export.mjs:1: The second fault.']);
});

test('CHANGE-031: every review runs again on the correction, with the difference since the last reviewed candidate over every round', async () => {
  const scene = changeScene({ policy: { ...both, acceptance: { mode: 'ask', judges: ['person'] } } });
  await approved(scene);
  // The first correction fails its check, so the difference spans two rounds of work.
  const broken: Edit = (put) => {
    put('export.mjs', 'export const lines = []; // no header\n');
    put('value.txt', 'broken\n');
  };
  const mended: Edit = (put) => {
    put('value.txt', 'ok\n');
    put('note.txt', 'mended\n');
  };

  await scene.steps({ implementer: [goodWork, broken, mended], reviewer: [fine, fine], 'code-reviewer': [found('An old fault.'), fine] });

  const tasks = reviewTasks(scene);
  assert.equal(tasks.length, 4);
  const first = tasks[0]?.inputs.candidate;
  for (const task of tasks.slice(2)) {
    assert.equal(task.inputs.since, first);
    assert.deepEqual(task.inputs.files, ['export.mjs', 'note.txt']);
    assert.equal((task.inputs.commits as unknown[]).length, 2);
    assert.match(task.objective, /Review the changes between the two, which are given to you, and not the rest of the change/);
  }
  assert.doesNotMatch(JSON.stringify(evidenceOf(scene).reviews.code.findings), /An old fault/);
  assert.equal(evidenceOf(scene).reviews.plan.candidate, evidenceOf(scene).candidate);
  assert.equal(evidenceOf(scene).reviews.code.candidate, evidenceOf(scene).candidate);
});

test('CHANGE-031: a reviewer that reads the candidate is given the changes of the correction and not those of the whole change', async () => {
  const prompts: string[] = [];
  const shown = { id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] };
  const answer = { summary: 'Fine.', findings: [], suggestions: [] };
  const given = [
    { ...answer, findings: [{ severity: 'fault', file: 'export.mjs', line: 1, text: 'A header line.' }], verdicts: [shown] },
    { ...answer, earlier: [{ fault: 'F1', answer: 'corrected', reason: 'It is gone.' }], verdicts: [shown] },
  ];
  const scene = changeScene({
    reviewing: {
      identity: { name: 'recording', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return given.shift();
      },
    },
  });
  await approved(scene);

  await scene.steps({ implementer: [goodWork, better] });

  assert.equal(scene.run.snapshot().value, 'integrated');
  assert.match(prompts[0] ?? '', /\+\/\/ EXPORT-002/);
  assert.match(prompts[1] ?? '', /\+export const lines = \[\]; \/\/ no header/);
  assert.doesNotMatch(prompts[1] ?? '', /\+\/\/ EXPORT-002/);
});

test('CHANGE-032: only the review that failed is asked for again, and it uses a failed round', async () => {
  const invalid = () => ({ nothing: true });
  const kept = changeScene({ policy: { ...both, checkRounds: 2, reviewRounds: 1 } });
  await approved(kept);

  assert.equal(await kept.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [invalid, faulty] }), 'waiting');

  assert.deepEqual(rolesOf(kept), ['planner', 'implementer', 'reviewer', 'code-reviewer', 'code-reviewer']);
  assert.equal(kept.run.snapshot().value, 'accepting');
  assert.deepEqual(Object.keys(evidenceOf(kept).reviews), ['plan', 'code']);

  // The failed round was used, so a second answer that is not valid stops the run.
  const used = changeScene({ policy: { ...both, checkRounds: 2 } });
  await approved(used);
  await used.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [invalid, invalid] });
  assert.equal(used.run.snapshot().value, 'stopped');
});

test('CHANGE-032: when no failed rounds are left, the run stops and says which review gave no valid result', async () => {
  const scene = changeScene({ policy: { ...both, checkRounds: 1 } });
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [() => ({ nothing: true })] });

  assert.equal(scene.run.snapshot().value, 'stopped');
  assert.equal(eventsIn(scene.file).at(-1)?.reason, 'The code review gave no valid result within the rounds the policy allows.');
});

test('CHANGE-033: a judge is given every review under its kind, and not who made it', async () => {
  const scene = changeScene({ policy: { ...both, acceptance: { mode: 'ask', judges: ['person'] } }, oneWorker: ['reviewer', 'code-reviewer'] });
  await approved(scene);

  await scene.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] });

  const { reviews } = evidenceOf(scene);
  assert.deepEqual(Object.keys(reviews), ['plan', 'code']);
  assert.equal(reviews.plan.summary, 'It does what the plan says.');
  assert.deepEqual(reviews.plan.findings, []);
  assert.deepEqual(reviews.plan.verdicts, [{ id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] }]);
  assert.equal(reviews.code.summary, 'It does what the plan says.');
  assert.equal('verdicts' in reviews.code, false);
  assert.doesNotMatch(JSON.stringify(pendingDecision(scene.run)), /the-only-agent|one-model|simulated/);
});

test('CHANGE-034: each review by the worker of the implementer is a risk by its kind, also when another made the others', async () => {
  const scene = changeScene({ policy: both, oneWorker: ['code-reviewer'] });
  await approved(scene);

  assert.equal(await scene.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] }), 'waiting');

  assert.deepEqual(pendingDecision(scene.run)?.risks, ['The code review was made by the same worker as the implementer, so it is no second pair of eyes.']);
  assert.doesNotMatch(JSON.stringify(pendingDecision(scene.run)), /the-only-agent/);

  const all = changeScene({ policy: both, oneWorker: ['reviewer', 'code-reviewer'] });
  await approved(all);
  await all.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] });
  assert.equal(pendingDecision(all.run)?.risks.length, 2);
});

test('CHANGE-037: a result without a plan review is a risk, so the policy does not accept on its own', async () => {
  const unheld = changeScene({ policy: { reviews: [codeReview], acceptance: { mode: 'auto', judges: ['agent'] } } });
  await approved(unheld);

  assert.equal(await unheld.steps({ implementer: [goodWork], 'code-reviewer': [fine] }), 'waiting');

  assert.equal(unheld.run.snapshot().value, 'accepting');
  assert.deepEqual(pendingDecision(unheld.run)?.risks, ['No review held the result against the approved plan, because the policy names no plan review.']);
  assert.deepEqual(pendingDecision(unheld.run)?.judges, ['agent']);
  answerDecision(unheld.run, { ...ada('accept'), by: { kind: 'agent', name: 'Judge' } });
  await unheld.steps();
  assert.equal(unheld.run.snapshot().value, 'integrated');

  const held = changeScene({ policy: both });
  await approved(held);
  await held.steps({ implementer: [goodWork], reviewer: [fine], 'code-reviewer': [fine] });
  assert.equal(held.run.snapshot().value, 'integrated');
});

test('CHANGE-038: a review is not given the suggestions made in its own run, and cannot name one as repeated', async () => {
  // A run of its own, whose log is put beside the log of the change.
  const other = prScene(feature);
  await other.steps((task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Fine.', findings: [], suggestions: [{ title: 'From another run', text: 'It was slow.', repeats: [] }] }));
  const elsewhere = `${other.run.id.slice(0, 8)}:3.1`;

  const prompts: string[] = [];
  const answers: Record<string, unknown>[] = [];
  const scene = changeScene({
    policy: both,
    reviewing: {
      identity: { name: 'recording', harness: 'simulated', model: null },
      run: async ({ prompt }) => {
        prompts.push(prompt);
        return answers.shift();
      },
    },
  });
  copyFileSync(other.file, join(scene.repository.directory, '.automa', 'runs', `${other.run.id}.jsonl`));
  const own = `${scene.run.id.slice(0, 8)}:3.1`;
  const made = (title: string, repeats: string[]) => [{ title, text: 'It was missing.', repeats }];
  const answer = { summary: 'Fine.', findings: [] };
  answers.push(
    { ...answer, verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] }], suggestions: made('From the plan review', [elsewhere]) },
    { ...answer, suggestions: made('A repeat of the planner', [own]) },
    { ...answer, suggestions: [] },
  );
  await approved(scene, plan({ suggestions: made('From the planner', [elsewhere]) }));

  await scene.steps({ implementer: [goodWork] });

  const told = prompts.map((prompt) => JSON.parse(prompt.split('give their names under repeats:\n')[1]?.split('\n\nAnswer with one JSON object')[0] ?? 'null'));
  const before = [{ name: elsewhere, title: 'From another run', text: 'It was slow.', made: 1, decided: 'not decided' }];
  assert.deepEqual(told, [before, before, before]);
  assert.deepEqual(
    eventsIn(scene.file).find((event) => event.type === 'task.failed')?.issues,
    [`The answer says that a suggestion repeats "${own}", which no earlier suggestion is named`],
  );
  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('INBOX-006: a suggestion of a plan review and of a code review is an item with the role the policy names for it', async () => {
  const scene = changeScene({ policy: both });
  await approved(scene);
  const suggesting = (title: string) => (task: WorkerTask) => ({ ...fine(task), suggestions: [{ title, text: 'It was missing.', repeats: [] }] });

  await scene.steps({ implementer: [goodWork], reviewer: [suggesting('From the plan review')], 'code-reviewer': [suggesting('From the code review')] });

  assert.equal(typesIn(scene.file).includes('code-review.returned'), true);
  assert.deepEqual(
    inboxIn(scene.repository.directory).open.flatMap(({ members }) => members.filter(({ kind }) => kind === 'suggestion').map(({ title, role }) => [title, role])),
    [['From the plan review', 'reviewer'], ['From the code review', 'code-reviewer']],
  );
});
