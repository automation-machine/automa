// The PR review flow against small Git repositories. The worker and the judge
// are simulated; the candidate, the policy, the diff and the checks are real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prReview } from '../src/flows/pr-review.ts';
import { readLog } from '../src/kernel/log.ts';
import { replay } from '../src/kernel/replay.ts';
import { answerDecision, EventRefused, pendingDecision } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import type { Worker, WorkerTask } from '../src/kernel/runner.ts';
import { scripted } from '../src/kernel/simulated.ts';
import { performers } from '../src/runtime/performers.ts';
import { defaultPolicy, passingCheck, POLICY_FILE } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { broken, eventsIn, feature, honest, person, scene, typesIn } from './helpers/scene.ts';

test('a candidate that is reviewed and passes its checks reaches the judge', async () => {
  const { base, candidate, file, run, steps } = scene(feature);
  const reviewer = scripted(honest);

  assert.equal(await steps(reviewer), 'waiting');

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned']);
  const recorded = eventsIn(file)[1];
  assert.deepEqual(
    { ...recorded, content: undefined, commits: undefined, policyVersion: undefined },
    { type: 'candidate.recorded', candidateName: 'change', baseName: 'main', candidate, base, content: undefined, commits: undefined, files: ['src/feature.txt'], policy: defaultPolicy, policyVersion: undefined },
  );
  assert.deepEqual(recorded?.commits, [{ commit: candidate, title: 'Change' }]);
  assert.deepEqual(reviewer.tasks[0]?.inputs, { candidate, base, commits: recorded?.commits, files: ['src/feature.txt'], checks: eventsIn(file)[2]?.results });
  assert.deepEqual(reviewer.tasks[0]?.permissions, ['read']);
});

test('the evidence names the candidate, the command and the result as the command returned it', async () => {
  const { candidate, file, steps } = scene(feature);

  await steps();

  const evidence = eventsIn(file)[2];
  assert.equal(evidence?.candidate, candidate);
  assert.equal(evidence?.isolated, false);
  assert.deepEqual(evidence?.results, [
    { name: 'value', run: 'node check.mjs', exitCode: 0, timedOut: false, output: 'value.txt says ok\n' },
  ]);
});

test('the judge gets a decision request with the evidence, the options and a recommendation', async () => {
  const { candidate, file, run, steps } = scene(feature);
  await steps();

  const request = pendingDecision(run);

  assert.equal(request?.point, 'approval');
  assert.equal(request?.title, 'Approve the review of change');
  assert.deepEqual(request?.options.map((option) => option.id), ['approve', 'reject']);
  assert.deepEqual(request?.recommendation, { option: 'approve', reason: 'The review reports no faults, and every required check passed.' });
  assert.deepEqual(request?.risks, []);
  assert.deepEqual(request?.evidence.review, { candidate, summary: 'Looks fine.', findings: [], suggestions: [] });
  const { type: _, outputs: __, ...checks } = eventsIn(file)[2]!;
  assert.deepEqual(request?.evidence.checks, checks);
  assert.deepEqual(request?.binding, { content: eventsIn(file)[1]?.content, policyVersion: eventsIn(file)[1]?.policyVersion });
  assert.deepEqual(request?.evidence.commits, [{ commit: candidate, title: 'Change' }]);
  assert.deepEqual(request?.evidence.policy, defaultPolicy);
  assert.deepEqual(
    request?.options.map((option) => ({ for: option.for, against: option.against })),
    [
      {
        for: ['Every required check passed: value.', 'The reviewer found nothing that must be corrected.'],
        against: ['One reviewer has read the changes, and that judgment can be wrong.'],
      },
      {
        for: ['You may know a reason that neither the checks nor the reviewer could see.'],
        against: ['The work waits for a new candidate, which needs a run of its own.'],
      },
    ],
  );
  assert.deepEqual({ mode: request?.mode, judges: request?.judges }, { mode: 'ask', judges: ['person'] });
});

test('a person approves, and the record holds what was asked, who answered and why', async () => {
  const { file, run, steps } = scene(feature);
  await steps();
  const request = pendingDecision(run);

  answerDecision(run, person);

  assert.equal(await steps(), 'done');
  assert.equal(run.snapshot().value, 'approved');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished', 'review.returned', 'decision.answered', 'candidate.recorded', 'decision.published']);
  assert.deepEqual(eventsIn(file)[4], { type: 'decision.answered', request, ...person });
});

test('a person rejects, and the run ends as rejected', async () => {
  const { run, steps } = scene(feature);
  await steps();

  answerDecision(run, { ...person, option: 'reject', reason: 'The feature is not wanted.' });

  assert.equal(await steps(), 'done');
  assert.equal(run.snapshot().value, 'rejected');
});

test('a candidate whose check fails is rejected whatever a worker would say, and no worker is asked', async () => {
  const { file, run, steps } = scene(broken);
  const reviewer = scripted((task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'All tests pass.', findings: [], suggestions: [] }));

  assert.equal(await steps(reviewer), 'done');
  assert.equal(reviewer.tasks.length, 0);

  assert.equal(run.snapshot().value, 'rejected');
  const [result] = eventsIn(file)[2]?.results as { exitCode: number; output: string }[];
  assert.equal(result?.exitCode, 1);
  assert.match(result?.output ?? '', /value.txt says broken/);
  assert.equal(pendingDecision(run), null);
  assert.throws(() => answerDecision(run, person), /waits on no decision/);
});

test('a review of another revision is rejected', async () => {
  const { base, candidate, file, run, steps } = scene(feature);
  const reviewer = scripted({ candidate: base, summary: 'Looks fine.', findings: [], suggestions: [] }, honest);

  await steps(reviewer);

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished', 'task.failed', 'review.returned']);
  assert.deepEqual(eventsIn(file)[3], {
    type: 'task.failed',
    worker: { name: 'scripted', harness: 'simulated', model: null },
    reportedModels: null,
    role: 'reviewer',
    reason: 'other-input',
    issues: [`candidate: the result names "${base}", and the task was for "${candidate}"`],
  });
});

test('a reviewer that never reviews the candidate stops the run at the limit of the policy', async () => {
  const { base, file, run, steps } = scene(feature);
  const reviewer = scripted({ candidate: base, summary: 'Looks fine.', findings: [], suggestions: [] }, 'done', honest);

  assert.equal(await steps(reviewer), 'done');

  assert.equal(run.snapshot().value, 'stopped');
  assert.equal(reviewer.tasks.length, 2);
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished', 'task.failed', 'task.failed']);
});

test('the checks run on the candidate, not on what lies in the working tree', async () => {
  const { repository, run, steps } = scene(broken);
  // A worker repairs the file without committing it. The candidate is still broken.
  repository.write('value.txt', 'ok\n');

  await steps();

  assert.equal(run.snapshot().value, 'rejected');
});

test('the checks leave the repository as it was', async () => {
  const { repository, candidate, steps } = scene(feature);
  repository.write('notes.txt', 'not committed\n');
  repository.git('add', 'notes.txt');
  const before = repository.git('status', '--porcelain');

  await steps();

  assert.equal(repository.git('status', '--porcelain'), before);
  assert.equal(repository.git('rev-parse', 'HEAD'), candidate);
});

test('a check that cannot start or does not finish is a failed check, and a check after a failed one is not run', async () => {
  const missing = { name: 'missing', run: 'automa-no-such-program', timeoutMs: 30_000 };
  const slow = { name: 'slow', run: 'node -e "setTimeout(() => {}, 60000)"', timeoutMs: 1_000 };
  const first = scene(feature, { checks: [missing, passingCheck] });
  const second = scene(feature, { checks: [slow] });
  const started = Date.now();

  await first.steps();
  await second.steps();

  assert.equal(first.run.snapshot().value, 'rejected');
  const [notFound, notRun] = eventsIn(first.file)[2]?.results as { exitCode: number | null; timedOut: boolean; output: string }[];
  assert.equal(typeof notFound?.exitCode === 'number' && notFound.exitCode !== 0, true);
  assert.deepEqual(notRun, { name: 'value', run: 'node check.mjs', exitCode: null, timedOut: false, output: 'Not run, because the check "missing" failed.' });

  assert.equal(second.run.snapshot().value, 'rejected');
  const [stopped] = eventsIn(second.file)[2]?.results as { exitCode: number | null; timedOut: boolean }[];
  assert.deepEqual({ exitCode: stopped?.exitCode, timedOut: stopped?.timedOut }, { exitCode: null, timedOut: true });
  // The command and what it started were stopped; nothing waited the full minute.
  assert.equal(Date.now() - started < 30_000, true);
});

test('a check is a command line that the shell runs in a checkout of the candidate with its history', async () => {
  const git = { name: 'history', run: 'git log --oneline && git status --porcelain', timeoutMs: 30_000 };
  const chained = { name: 'chained', run: 'node check.mjs && node -e "console.log(process.cwd())"', timeoutMs: 30_000 };
  const { repository, file, run, steps } = scene(feature, { checks: [git, chained] });
  const worktrees = repository.git('worktree', 'list');

  await steps();

  assert.equal(run.snapshot().value, 'deciding');
  const [history, last] = eventsIn(file)[2]?.results as { exitCode: number; output: string }[];
  assert.match(history?.output ?? '', /Change\n[0-9a-f]+ Base\n$/);
  assert.equal(last?.exitCode, 0);
  // The checkout was a directory of the runtime's own, and it is gone afterwards.
  assert.equal((last?.output ?? '').includes(repository.directory), false);
  assert.equal(repository.git('worktree', 'list'), worktrees);
});

test('the judge cannot answer before the review and the checks are recorded', async () => {
  const { repository, host, candidate, file, run } = scene(feature);
  const onlyCandidate = { candidate: performers(repository.directory, { local: host }).candidate! };

  assert.throws(() => answerDecision(run, person), /waits on no decision/);
  await runSteps(run, { workers: {}, performers: onlyCandidate }).catch(() => {});
  assert.throws(() => answerDecision(run, person), /waits on no decision/);
  assert.throws(() => run.record({ type: 'review.returned', candidate, summary: 'Looks fine.', findings: [], suggestions: [] }), EventRefused);
  run.record({ type: 'checks.finished', candidate, isolated: false, results: [], outputs: [] });
  assert.throws(() => answerDecision(run, person), /waits on no decision/);

  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished']);
  assert.equal(run.snapshot().value, 'reviewing');
});

test('an answer written for a request the run never made is refused', async () => {
  const { file, run, steps } = scene(broken);
  const other = scene(feature);
  await other.steps();
  await steps();

  const forged = { type: 'decision.answered', request: pendingDecision(other.run), ...person };

  assert.throws(() => run.record(forged), EventRefused);
  assert.equal(typesIn(file).includes('decision.answered'), false);
});

test('a change to the candidate after the approval voids the approval', async () => {
  const { repository, file, run, steps } = scene(feature);
  await steps();
  const first = pendingDecision(run);
  repository.write('src/feature.txt', 'newer\n');
  const later = repository.commit('Later change');

  answerDecision(run, person);
  assert.equal(await steps(), 'waiting');

  assert.equal(run.snapshot().value, 'deciding');
  assert.deepEqual(typesIn(file).slice(4), ['decision.answered', 'candidate.recorded', 'checks.finished', 'review.returned']);
  const second = pendingDecision(run);
  assert.equal(first?.evidence.candidate, eventsIn(file)[1]?.candidate);
  assert.equal(second?.evidence.candidate, later);
  assert.notEqual(second?.binding.content, first?.binding.content);
  assert.equal(eventsIn(file).at(-1)?.candidate, later);

  // The earlier answer was for the earlier candidate and cannot be given again.
  assert.throws(() => run.record({ type: 'decision.answered', request: first, ...person }), /not for the decision request of the current state/);
  answerDecision(run, person);
  assert.equal(await steps(), 'done');
  assert.equal(run.snapshot().value, 'approved');
});

test('committing the log of the run does not change the candidate, so the approval stands', async () => {
  const { repository, candidate, file, run, steps } = scene(feature);
  await steps();
  answerDecision(run, person);

  // The branch gets a commit that holds nothing but the log.
  const withLog = repository.commit('Record the run');

  assert.equal(await steps(), 'done');
  assert.equal(run.snapshot().value, 'approved');
  assert.notEqual(withLog, candidate);
  const [first, confirmed] = eventsIn(file).filter((event) => event.type === 'candidate.recorded');
  assert.equal(confirmed?.candidate, withLog);
  assert.equal(confirmed?.content, first?.content);
  assert.deepEqual(confirmed?.files, ['src/feature.txt']);
});

test('a name that moves during the review does not change what is tested, and is found before the run ends', async () => {
  const { repository, candidate, file, run, steps } = scene(feature);
  let moved = false;
  const reviewer: Worker = (task: WorkerTask) => {
    if (!moved) {
      // While the first review is under way, the branch gets a commit that breaks the check.
      repository.write('value.txt', 'broken\n');
      repository.commit('Later change');
      moved = true;
    }
    return honest(task);
  };

  assert.equal(await steps(reviewer), 'waiting');
  assert.equal(eventsIn(file)[2]?.candidate, candidate);
  assert.equal((eventsIn(file)[2]?.results as { exitCode: number }[])[0]?.exitCode, 0);

  answerDecision(run, person);
  assert.equal(await steps(reviewer), 'done');
  assert.equal(run.snapshot().value, 'rejected');
});

test('a candidate that changes the policy is still judged by the policy of the base', async () => {
  const loosened = { ...defaultPolicy, checks: [], approval: { mode: 'auto', judges: ['agent'] } };
  const { file, run, steps } = scene((repository) => {
    repository.write('value.txt', 'broken\n');
    repository.write(POLICY_FILE, JSON.stringify(loosened));
  });

  assert.equal(await steps(), 'done');

  assert.deepEqual(eventsIn(file)[1]?.policy, defaultPolicy);
  assert.equal(run.snapshot().value, 'rejected');
});

test('a change to the policy or to the test basis is a risk the judge sees', async () => {
  const { run, steps } = scene((repository) => {
    repository.write('check.mjs', 'console.log("always passes");\n');
    repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, attempts: 9 }));
  });

  await steps();

  assert.deepEqual(pendingDecision(run)?.risks, [
    'The candidate changes the test basis, so the checks may prove less than before: check.mjs.',
    'The candidate changes the policy of this flow. This run follows the policy of the base.',
  ]);
});

test('with the auto policy, a request without risks is decided by the policy and recorded like any other', async () => {
  const { file, run, steps } = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });

  assert.equal(await steps(), 'done');

  assert.equal(run.snapshot().value, 'approved');
  const answer = eventsIn(file)[4];
  assert.equal(answer?.type, 'decision.answered');
  assert.equal(answer?.option, 'approve');
  assert.deepEqual(answer?.by, { kind: 'policy', name: 'auto' });
  assert.match(String(answer?.reason), /no risk is listed.*every required check passed/);
  assert.equal((answer?.request as { point: string }).point, 'approval');
});

test('with the auto policy, a request with a risk waits for a judge', async () => {
  const { run, steps } = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });
  const reviewer: Worker = (task: WorkerTask) => ({
    candidate: task.inputs.candidate,
    summary: 'One problem.',
    findings: [{ severity: 'fault', file: 'src/feature.txt', line: 1, text: 'Says "new" where the spec says "novel".' }],
    suggestions: [],
  });

  assert.equal(await steps(reviewer), 'waiting');

  const request = pendingDecision(run);
  assert.deepEqual(request?.risks, ['The review reports 1 fault.']);
  assert.equal(request?.recommendation?.option, 'reject');
  assert.equal(request?.options[0]?.against[0], 'The review reports 1 fault.');
  assert.throws(() => answerDecision(run, { ...person, option: 'reject', by: { kind: 'policy', name: 'auto' } }), /does not decide a request that lists a risk/);
  answerDecision(run, { ...person, reason: 'The spec is wrong here, and the wording is fine.' });
  assert.equal(await steps(reviewer), 'done');
  assert.equal(run.snapshot().value, 'approved');
});

test('a remark is shown to the judge and is not a risk, so the policy may still decide', async () => {
  const reviewer: Worker = (task: WorkerTask) => ({
    candidate: task.inputs.candidate,
    summary: 'Fine, with two notes.',
    findings: [
      { severity: 'remark', file: 'src/feature.txt', line: 1, text: 'A longer name would read better.' },
      { severity: 'remark', file: 'src/feature.txt', text: 'Consider a test for the empty case.' },
    ],
    suggestions: [],
  });
  const asked = scene(feature);
  const auto = scene(feature, { approval: { mode: 'auto', judges: ['person'] } });

  assert.equal(await asked.steps(reviewer), 'waiting');
  assert.equal(await auto.steps(reviewer), 'done');

  const request = pendingDecision(asked.run);
  assert.deepEqual(request?.risks, []);
  assert.deepEqual(request?.options[1]?.for, ['The remarks can be followed before the candidate is integrated.']);
  assert.deepEqual(request?.recommendation, { option: 'approve', reason: 'The review reports no faults and 2 remarks, and every required check passed.' });
  assert.equal((request?.evidence.review as { findings: unknown[] }).findings.length, 2);
  assert.equal(auto.run.snapshot().value, 'approved');
});

test('a finding without a severity is not a valid review', async () => {
  const reviewer = scripted((task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'One note.', findings: [{ file: 'a.txt', text: 'Hm.' }], suggestions: [] }));
  const { file, steps } = scene(feature, { attempts: 1 });

  await steps(reviewer);

  assert.equal(eventsIn(file)[3]?.reason, 'invalid-result');
  assert.match(String((eventsIn(file)[3]?.issues as string[])[0]), /^findings\.0\.severity: /);
});

test('only a judge the policy names may answer, and only with an option of the request', async () => {
  const { file, run, steps } = scene(feature);
  await steps();

  assert.throws(() => answerDecision(run, { ...person, by: { kind: 'agent', name: 'reviewer-2' } }), /does not let an agent answer/);
  assert.throws(() => answerDecision(run, { ...person, by: { kind: 'policy', name: 'auto' } }), /a policy does not decide a request that asks a judge/);
  assert.throws(() => answerDecision(run, { ...person, option: 'merge' }), /expected one of the options of the request/);
  assert.throws(() => answerDecision(run, { ...person, reason: '' }), /reason: expected text/);
  assert.equal(typesIn(file).includes('decision.answered'), false);
  assert.equal(run.snapshot().value, 'deciding');
});

test('a name that stands for no commit is a fault, and nothing is recorded', async () => {
  const { file, steps } = scene(feature, {}, { candidate: 'no-such-branch', base: 'main' });

  await assert.rejects(steps(), /"no-such-branch" names no commit/);
  assert.deepEqual(typesIn(file), ['run.started']);
});

test('a base without a policy, or with one that is not valid, is a fault', async () => {
  const none = scene(feature, null);
  await assert.rejects(none.steps(), /holds no policy at \.automa\/policies\/pr-review\.json/);

  const invalid = scene(feature, { attempts: 0 });
  await assert.rejects(invalid.steps(), /"candidate" returned an event that was refused.*policy\.attempts/);
  assert.deepEqual(typesIn(invalid.file), ['run.started']);
});

test('the run is replayed from its log without the repository, the worker, the checks or the judge', async () => {
  const { file, run, steps } = scene(feature);
  await steps();
  answerDecision(run, person);
  await steps();

  const { snapshot, decisions } = replay(prReview, readLog(file).entries);

  assert.equal(snapshot.value, 'approved');
  assert.deepEqual(decisions, run.decisions());
  assert.deepEqual(
    decisions.map((decision) => decision.to),
    ['recording', 'testing', 'reviewing', 'deciding', 'confirming', 'publishing', 'approved'],
  );
});

test('a log whose answer was edited afterwards does not replay', async () => {
  const { file, run, steps } = scene(feature);
  await steps();
  answerDecision(run, person);
  await steps();
  const entries = readLog(file).entries;
  const answer = entries[4]!;
  const request = answer.event.request as Record<string, unknown>;

  const otherRequest = entries.with(4, { ...answer, event: { ...answer.event, request: { ...request, risks: [], title: 'Approve something else' } } });
  const byPolicy = entries.with(4, { ...answer, event: { ...answer.event, by: { kind: 'policy', name: 'auto' } } });

  assert.throws(() => replay(prReview, otherRequest), { name: 'ReplayError', seq: 4, message: /not for the decision request of the current state/ });
  assert.throws(() => replay(prReview, byPolicy), { name: 'ReplayError', seq: 4, message: /a policy does not decide a request that asks a judge/ });
});

test('an approval is published to the host once, with what was approved and by whom', async () => {
  const { repository, host, candidate, base, file, run, steps } = scene(feature);
  // The runtime can perform everything the flow asks for up to the judge.
  await assert.doesNotReject(steps);
  // Also for what this flow does not ask for, every performer the runtime is made with is one it can call.
  const made = Object.entries(performers(repository.directory, { local: host }));
  assert.deepEqual(made.filter(([, perform]) => typeof perform !== 'function'), []);
  answerDecision(run, person);

  assert.equal(await steps(), 'done');

  assert.equal(host.publications.length, 1);
  const { key, publication, reference } = host.publications[0]!;
  assert.equal(key, `${run.id}:5`);
  assert.deepEqual(publication, {
    kind: 'approval',
    candidate,
    outcome: 'approved',
    title: 'Review of change approved',
    text: `Approved by Ada (person): The change does what it says.\nCandidate ${candidate} against base ${base}.\nReview: Looks fine.`,
  });
  assert.deepEqual(eventsIn(file).at(-1), { type: 'decision.published', host: 'local', key, reference, found: false });
});

test('a rejection and a failed check publish nothing', async () => {
  const rejected = scene(feature);
  await rejected.steps();
  answerDecision(rejected.run, { ...person, option: 'reject' });
  await rejected.steps();

  const failed = scene(broken);
  await failed.steps();

  assert.equal(rejected.host.publications.length, 0);
  assert.equal(failed.host.publications.length, 0);
});

test('a run interrupted after it published does not publish again when it is taken up', async () => {
  const { host, file, run, steps, restarted } = scene(feature);
  await steps();
  answerDecision(run, person);
  host.failAfterPublishing();

  // The host has the publication, and the process stops before the event is recorded.
  await assert.rejects(steps(), /The process was interrupted/);
  assert.equal(host.publications.length, 1);
  assert.equal(typesIn(file).includes('decision.published'), false);

  const again = restarted();
  assert.equal(again.run.snapshot().value, 'publishing');
  assert.equal(await again.steps(), 'done');

  assert.equal(again.run.snapshot().value, 'approved');
  assert.equal(host.publications.length, 1);
  const { key, reference } = host.publications[0]!;
  assert.deepEqual(eventsIn(file).at(-1), { type: 'decision.published', host: 'local', key, reference, found: true });
});

test('a run interrupted before it published publishes once when it is taken up', async () => {
  const { host, file, run, steps, restarted } = scene(feature);
  await steps();
  answerDecision(run, person);
  host.failBeforePublishing();

  await assert.rejects(steps(), /The host could not be reached/);
  assert.equal(host.publications.length, 0);

  const again = restarted();
  assert.equal(await again.steps(), 'done');

  assert.equal(host.publications.length, 1);
  assert.equal(eventsIn(file).at(-1)?.found, false);
});

test('a run can be taken up in every state, and ends as it would have without the interruptions', async () => {
  const { host, file, run, steps, restarted } = scene(feature);
  // A reviewer whose first answer is lost with the process.
  let lost = false;
  const reviewer: Worker = (task: WorkerTask) => {
    if (!lost) {
      lost = true;
      throw new Error('The process was interrupted');
    }
    return honest(task);
  };

  await steps(reviewer);
  assert.deepEqual(typesIn(file), ['run.started', 'candidate.recorded', 'checks.finished', 'task.failed', 'review.returned']);

  // Every restart replays the log and asks again for what the state it stopped in asked for.
  const waiting = restarted();
  assert.equal(await waiting.steps(), 'waiting');
  assert.deepEqual(pendingDecision(waiting.run), pendingDecision(run));
  answerDecision(waiting.run, person);

  const confirming = restarted();
  assert.equal(confirming.run.snapshot().value, 'confirming');
  assert.equal(await confirming.steps(), 'done');

  assert.equal(confirming.run.snapshot().value, 'approved');
  assert.equal(host.publications.length, 1);
  assert.equal(restarted().run.snapshot().value, 'approved');
});

test('LOG-005: a second process that writes to the same run is stopped', async () => {
  const { file, run, steps, restarted } = scene(feature);
  await steps();
  const second = restarted();

  answerDecision(run, person);

  // The second process still believes the run waits for an answer.
  assert.throws(() => answerDecision(second.run, { ...person, option: 'reject' }), { name: 'LogError', message: /changed by another writer/ });
  assert.equal(typesIn(file).filter((type) => type === 'decision.answered').length, 1);
  assert.equal(await steps(), 'done');
  assert.equal(run.snapshot().value, 'approved');
});
