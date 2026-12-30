// The output of the checks: recorded whole, and handed to every reviewer as
// files. The harness that reads them is simulated; the checks, the directory
// and the comparison with the commit are real.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answerDecision, pendingDecision } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import type { Harness, HarnessRequest } from '../src/runtime/workspace.ts';
import { ada, changeScene, goodWork, plan } from './helpers/change-scene.ts';
import type { Edit } from './helpers/change-scene.ts';
import { eventsIn, feature, person, scene, typesIn } from './helpers/scene.ts';
import type { Repository } from './helpers/repository.ts';

const run = (name: string, script = 'long.mjs') => ({ name, run: `node ${script}`, timeoutMs: 30_000 });

// The markers are put together in the scripts, so that the diff a prompt holds does not contain them.
const LONG = `process.stdout.write('BEGIN' + 'NING\\n' + 'o'.repeat(10000) + '\\nend of the output\\n');\n`;
const BOTH = `process.stdout.write('FIRST-' + 'OUT\\n' + 'o'.repeat(6000) + '\\nLAST-OUT\\n');
process.stderr.write('FIRST-' + 'ERR\\n' + 'e'.repeat(6000) + '\\nLAST-ERR\\n');
`;
const WHOLE = `BEGINNING\n${'o'.repeat(10000)}\nend of the output\n`;

const writing = (script: string) => (repository: Repository) => repository.write('long.mjs', script);

const answer = { summary: 'Looks fine.', findings: [], suggestions: [] };

/** A harness that lets a test look at what a reviewer is given, and answers with what `look` returns. */
function harness(look: (request: HarnessRequest) => unknown = () => answer): Harness {
  return { identity: { name: 'looking', harness: 'simulated', model: null }, run: async (request) => look(request) };
}

/** The files of check output a prompt names, with what each holds. */
function filesOf({ prompt, directory }: HarnessRequest) {
  return [...prompt.matchAll(/^- The check (".*"): (\S+)$/gm)].map((match) => ({
    check: JSON.parse(match[1]!) as string,
    path: match[2]!,
    text: readFileSync(join(directory, match[2]!), 'utf8'),
  }));
}

test('CHECKS-001: a reviewer of the PR review flow has a file for each check with everything it wrote', async () => {
  const checks = [run('unit: tests/all ..\\'), run('same', 'check.mjs'), run('same'), run('***', 'check.mjs')];
  const made = scene(writing(BOTH), { checks });
  let files: ReturnType<typeof filesOf> = [];

  await made.steps(readsCandidate(made.repository.directory, harness((request) => ((files = filesOf(request)), answer))));

  assert.equal(made.run.snapshot().value, 'deciding');
  assert.deepEqual(files.map((file) => file.check), checks.map((check) => check.name));
  assert.equal(new Set(files.map((file) => file.path)).size, 4);
  const out = `FIRST-OUT\n${'o'.repeat(6000)}\nLAST-OUT\n`;
  const err = `FIRST-ERR\n${'e'.repeat(6000)}\nLAST-ERR\n`;
  for (const { text } of [files[0]!, files[2]!]) {
    assert.equal(text.length, out.length + err.length);
    assert.ok(text.includes(out));
    assert.ok(text.includes(err));
  }
  assert.equal(files[1]?.text, 'value.txt says ok\n');
  assert.equal(files[3]?.text, 'value.txt says ok\n');
});

test('CHECKS-002: every review of the change flow has the files of the candidate under review, also when asked again', async () => {
  const seen: string[] = [];
  const faulty = { summary: 'One fault.', findings: [{ severity: 'fault', file: 'export.mjs', text: 'Wrong.' }], suggestions: [] };
  // After the correction, the plan review says whether its own fault is corrected.
  const corrected = { ...answer, earlier: [{ fault: 'F1', answer: 'corrected', reason: 'It was changed.' }] };
  const answers = [{ summary: 1 }, faulty, answer, corrected, answer];
  const reviewing = harness((request) => {
    seen.push(filesOf(request).map((file) => file.text).join('|'));
    const given = answers.shift()!;
    const planReview = Object.hasOwn(request.form?.properties as object, 'verdicts');
    // The verdict rests on a file the correction changes, so it is asked for again.
    return planReview ? { ...given, verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['long.mjs'] }] } : given;
  });
  const made = changeScene({
    reviewing,
    policy: { reviews: [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }], checks: [run('value', 'check.mjs'), run('round')] },
  });
  const round = (text: string): Edit => (put, directory, task) => {
    goodWork(put, directory, task);
    put('long.mjs', `console.log('${text}');\n`);
  };
  await made.steps({ planner: [plan()] });
  answerDecision(made.run, ada('approve'));

  await made.steps({ implementer: [round('first round'), round('second round')] });

  const first = 'value.txt says ok\n|first round\n';
  const second = 'value.txt says ok\n|second round\n';
  // The plan review twice, the code review, and after the correction each once.
  assert.deepEqual(seen, [first, first, first, second, second]);
});

test('CHECKS-003: the prompt names the file of each check and holds only the end of its output', async () => {
  const promptOf = async (size: string) => {
    const made = scene(writing(`process.stdout.write('BEGIN' + 'NING\\n' + 'o'.repeat(Number('${size}')));\n`), { checks: [run('long')] });
    let prompt = '';
    await made.steps(readsCandidate(made.repository.directory, harness((request) => ((prompt = request.prompt), answer))));
    return prompt;
  };

  const shorter = await promptOf('010000');
  const longer = await promptOf('500000');

  assert.match(shorter, /^- The check "long": automa-check-output\/1-long\.txt$/m);
  assert.match(shorter, /come from the runtime and are not part of the candidate/);
  assert.match(shorter, /"exitCode": 0/);
  assert.ok(shorter.includes(`"output": "${'o'.repeat(4000)}"`));
  assert.equal(shorter.includes('BEGINNING'), false);
  assert.equal(longer.length, shorter.length);
});

test('CHECKS-004: the files of the output do not replace a file or a directory of the candidate', async () => {
  const made = scene((repository) => {
    repository.write('automa-check-output', 'a file of the candidate\n');
    repository.write('automa-check-output-2/1-value.txt', 'another file of the candidate\n');
  });
  let paths: string[] = [];
  let kept: string[] = [];
  const reviewing = harness((request) => {
    paths = filesOf(request).map((file) => file.path);
    kept = ['automa-check-output', 'automa-check-output-2/1-value.txt'].map((path) => readFileSync(join(request.directory, path), 'utf8'));
    return answer;
  });

  await made.steps(readsCandidate(made.repository.directory, reviewing));

  assert.deepEqual(paths, ['automa-check-output-3/1-value.txt']);
  assert.deepEqual(kept, ['a file of the candidate\n', 'another file of the candidate\n']);
  assert.equal(made.run.snapshot().value, 'deciding');
});

test('CHECKS-005: a reviewer that changes, adds or removes a file fails, among the candidate or the output', async () => {
  const output = 'automa-check-output/1-value.txt';
  const changes: ((directory: string) => void)[] = [
    (directory) => writeFileSync(join(directory, 'value.txt'), 'changed\n'),
    (directory) => writeFileSync(join(directory, 'added.txt'), 'added\n'),
    (directory) => rmSync(join(directory, 'value.txt')),
    (directory) => writeFileSync(join(directory, output), 'changed\n'),
    (directory) => writeFileSync(join(directory, 'automa-check-output/added.txt'), 'added\n'),
    (directory) => rmSync(join(directory, output)),
    (directory) => rmSync(join(directory, 'automa-check-output'), { recursive: true }),
  ];
  for (const change of changes) {
    const made = scene(feature, { attempts: 1 });
    const reviewing = harness((request) => {
      assert.ok(existsSync(join(request.directory, output)));
      change(request.directory);
      return answer;
    });

    await made.steps(readsCandidate(made.repository.directory, reviewing));

    assert.equal(made.run.snapshot().value, 'stopped', String(change));
    assert.deepEqual(eventsIn(made.file).at(-1)?.issues, ['The worker changed files in a task that only let it read']);
  }

  const unchanged = scene(feature, { attempts: 1 });
  await unchanged.steps(readsCandidate(unchanged.repository.directory, harness()));
  assert.equal(unchanged.run.snapshot().value, 'deciding');
});

test('CHECKS-006: a run that is taken up from its log gives the reviewer the same output without running the checks again', async () => {
  const made = scene(writing(`console.log('this run: ' + Math.random());\n`), { checks: [run('random')] });
  const options = { workers: {}, performers: performers(made.repository.directory, { local: made.host }) };
  // The process stops after the checks are recorded and before a review is asked for.
  await assert.rejects(runSteps(made.run, options), /No worker takes the role "reviewer"/);
  const [recorded] = eventsIn(made.file)[2]?.outputs as string[];
  let text = '';

  const again = made.restarted();
  await again.steps(readsCandidate(made.repository.directory, harness((request) => ((text = filesOf(request)[0]!.text), answer))));

  assert.match(text, /^this run: 0\.\d+/);
  assert.equal(text, recorded);
  assert.equal(typesIn(made.file).filter((type) => type === 'checks.finished').length, 1);
});

test('CHECKS-007: a decision request of either flow holds only the end of each output, and the answer does not repeat it', async () => {
  const reviewed = scene(writing(LONG), { checks: [run('long')] });
  await reviewed.steps();

  const changed = changeScene({ policy: { checks: [run('long')], acceptance: { mode: 'ask', judges: ['person'] } } });
  await changed.steps({ planner: [plan()] });
  answerDecision(changed.run, ada('approve'));
  const work: Edit = (put, directory, task) => {
    goodWork(put, directory, task);
    put('long.mjs', LONG);
  };
  await changed.steps({ implementer: [work], reviewer: [() => ({ ...answer, verdicts: [{ id: 'EXPORT-002', verdict: 'shown', reason: 'The test shows it.', files: ['export.mjs'] }] })] });

  for (const [made, decision] of [[reviewed, person], [changed, ada('accept')]] as const) {
    const request = pendingDecision(made.run)!;
    const evidence = request.evidence.checks as { results: { name: string; exitCode: number; output: string }[] };
    assert.deepEqual(evidence.results.map(({ name, exitCode, output }) => ({ name, exitCode, output })), [{ name: 'long', exitCode: 0, output: WHOLE.slice(-4000) }]);
    assert.equal(JSON.stringify(request).includes('BEGINNING'), false);

    answerDecision(made.run, decision);

    const events = eventsIn(made.file);
    assert.deepEqual(events.find((event) => event.type === 'checks.finished')?.outputs, [WHOLE]);
    const answered = events.filter((event) => event.type === 'decision.answered').at(-1);
    assert.equal(JSON.stringify(answered).includes('BEGINNING'), false);
  }
});

test('CHECKS-008: an output above the limit keeps the beginning and the end and says how much was left out', async () => {
  const script = `const half = (letter) => letter.repeat(Number(process.argv[2]) / 2 - 1);
process.stdout.write('S' + half('a') + half('b') + 'E');
process.exitCode = Number(process.argv[3]);
`;
  const checks = [run('over', 'long.mjs 1200000 0'), run('at the limit', 'long.mjs 1000000 0'), run('over and failing', 'long.mjs 1200000 1')];
  const made = scene(writing(script), { checks });

  await made.steps();

  const event = eventsIn(made.file)[2]!;
  const [over, whole, failing] = event.outputs as string[];
  const cut = `S${'a'.repeat(499_999)}\n[200000 characters of the output were left out here.]\n${'b'.repeat(499_999)}E`;
  assert.ok(over === cut);
  assert.ok(whole === `S${'a'.repeat(499_999)}${'b'.repeat(499_999)}E`);
  assert.ok(failing === cut);
  assert.deepEqual((event.results as { exitCode: number }[]).map((result) => result.exitCode), [0, 0, 1]);
});

test('an event of the checks with a result that lacks its output is refused', async () => {
  const { checksFinished } = await import('../src/runtime/checks.ts');
  const result = { name: 'check', run: 'npm test', exitCode: 0, timedOut: false, output: 'end' };
  const event = { candidate: 'a'.repeat(40), isolated: false, results: [result, result] };
  assert.equal(checksFinished.safeParse({ ...event, outputs: ['all', 'all'] }).success, true);
  assert.equal(checksFinished.safeParse({ ...event, outputs: ['all'] }).success, false);
});
