// The integration check of a push, on real repositories. The Automa that is "installed" for a commit is this one,
// or a stand-in that says it was used and then runs this one, so no test needs the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkPush } from '../scripts/check-push.ts';
import { prReview } from '../src/flows/pr-review.ts';
import { openLog } from '../src/kernel/log.ts';
import { answerDecision, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import { newRepository } from './helpers/repository.ts';
import type { Repository } from './helpers/repository.ts';
import { honest, person } from './helpers/scene.ts';

const AUTOMA = fileURLToPath(new URL('..', import.meta.url));

const head = (repository: Repository) => repository.git('rev-parse', 'HEAD');

function change(repository: Repository, path: string, title = `Change ${path}`): string {
  repository.write(path, `${title}\n`);
  return repository.commit(title);
}

/**
 * Commits a change on `main`, lets a run review it against the commit before it, and commits the log, unless the test
 * says otherwise.
 */
async function reviewed(repository: Repository, path: string, options: { base?: string; answer?: boolean; record?: boolean; text?: string } = {}) {
  const base = options.base ?? head(repository);
  repository.write(path, options.text ?? `${path}\n`);
  const work = repository.commit(`Change ${path}`);
  const { id, file } = newRunLog(repository.directory);
  const run = startRun(prReview, openLog(file), { candidate: 'main', base }, id);
  const steps = () => runSteps(run, { workers: { reviewer: honest }, performers: performers(repository.directory, { local: simulatedHost() }) });
  if ((await steps()) === 'waiting' && options.answer !== false) {
    answerDecision(run, person);
    await steps();
  }
  const recorded = options.record === false ? null : repository.commit(`Record the run of ${path}`);
  return { id, file, log: `.automa/runs/${id}.jsonl`, base, work, recorded };
}

function check(repository: Repository, before: string, install: (commit: string) => string = () => assert.fail('nothing is installed')) {
  const report = checkPush({ repository: repository.directory, before, after: head(repository), start: AUTOMA, install });
  return { ...report, text: report.lines.join('\n'), last: report.lines.at(-1) ?? '' };
}

const accepted = (run: { id: string; log: string; recorded: string | null }, base: string) =>
  `Accepted: run ${run.id}, recorded in ${run.log}, with base ${base} and candidate ${run.recorded}`;

/** An Automa that notes the commands it is given and then does what this one does. */
function standIn() {
  const directory = mkdtempSync(join(tmpdir(), 'automa-stand-in-'));
  const used = join(directory, 'used');
  mkdirSync(join(directory, 'src'));
  writeFileSync(join(directory, 'package.json'), '{ "type": "module" }');
  writeFileSync(
    join(directory, 'src', 'cli.ts'),
    `import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(used)}, process.argv.slice(2).join(' ') + '\\n');
process.exitCode = spawnSync(process.execPath, [${JSON.stringify(join(AUTOMA, 'src', 'cli.ts'))}, ...process.argv.slice(2)], { stdio: 'inherit' }).status ?? 1;
`,
  );
  return { directory, used: () => (existsSync(used) ? readFileSync(used, 'utf8') : '') };
}

test('INTEGRATION-004: each change in a push is checked by itself, against the base it had', async () => {
  const repository = newRepository();
  const start = head(repository);
  const first = await reviewed(repository, 'docs/a.txt');
  const second = await reviewed(repository, 'docs/b.txt');

  const result = check(repository, start);

  assert.equal(result.failed, false, result.text);
  assert.ok(result.lines.includes(accepted(first, start)), result.text);
  assert.ok(result.lines.includes(accepted(second, first.recorded!)), result.text);
  assert.equal(result.last, 'Everything that was pushed was accepted by a run.');
});

test('INTEGRATION-004: a change whose run recorded a base that was not pushed is checked against the start of the push', async () => {
  const repository = newRepository();
  const older = head(repository);
  const start = change(repository, 'docs/earlier.txt');
  const run = await reviewed(repository, 'docs/a.txt', { base: older });

  const result = check(repository, start);

  assert.equal(result.failed, false, result.text);
  assert.ok(result.lines.includes(accepted(run, start)), result.text);
});

test('INTEGRATION-005: the Automa of the start counts as that of a base with the same source and dependencies', async () => {
  const repository = newRepository();
  const start = head(repository);
  change(repository, 'docs/direct.txt');
  const first = await reviewed(repository, 'docs/a.txt');
  const second = await reviewed(repository, 'docs/b.txt');

  // Nothing is installed, also after work that no run accepted.
  const result = check(repository, start);

  assert.ok(result.lines.includes(accepted(second, first.recorded!)), result.text);
});

test('INTEGRATION-005: a base with another Automa has its own make the check, when all up to it was accepted', async () => {
  const repository = newRepository();
  const start = head(repository);
  const first = await reviewed(repository, 'src/a.txt');
  const second = await reviewed(repository, 'docs/b.txt');
  const other = standIn();
  const installed: string[] = [];

  const result = check(repository, start, (commit) => (installed.push(commit), other.directory));

  assert.equal(result.failed, false, result.text);
  assert.deepEqual(installed, [first.recorded]);
  assert.match(other.used(), new RegExp(`^check .*--base ${first.recorded} --candidate ${second.recorded}\n$`));
  assert.ok(result.lines.includes(accepted(second, first.recorded!)), result.text);
});

for (const path of ['src/direct.txt', 'package.json', 'package-lock.json']) {
  test(`INTEGRATION-005: an Automa that came in with a direct change of ${path} is not run`, async () => {
    const repository = newRepository();
    const start = head(repository);
    // A package file has to stay readable, because the check of the test repository runs beside it.
    const direct = change(repository, path, '{}');
    const run = await reviewed(repository, 'docs/b.txt');

    const result = check(repository, start);

    assert.equal(result.failed, false, result.text);
    assert.match(result.text, new RegExp(`::warning::Not checked: ${run.log}, because the Automa of its base ${direct} differs`));
    assert.doesNotMatch(result.text, /^Accepted:/m);
    assert.match(result.last, /^Not everything that was pushed was accepted by a run\./);
  });
}

test('INTEGRATION-006: a direct commit is named as accepted by no run, also before a change that was accepted', async () => {
  const repository = newRepository();
  const start = head(repository);
  const direct = change(repository, 'docs/direct.txt', '::error::##[error]a title');
  const run = await reviewed(repository, 'docs/a.txt');

  const result = check(repository, start);

  assert.equal(result.failed, false, result.text);
  assert.ok(result.lines.includes(accepted(run, direct)), result.text);
  assert.ok(result.lines.includes(`::warning::Accepted by no run: ${direct} ::error::## [error]a title`), result.text);
  assert.doesNotMatch(result.text, new RegExp(`by no run: ${run.work}`));
  assert.match(result.last, /^Not everything that was pushed was accepted by a run\./);
});

test('INTEGRATION-006: the work of a run that still waits or ended as rejected does not fail the check', async () => {
  const repository = newRepository();
  const start = head(repository);
  const waiting = await reviewed(repository, 'docs/a.txt', { answer: false });
  const rejected = await reviewed(repository, 'value.txt', { text: 'broken\n' });

  const result = check(repository, start);

  assert.equal(result.failed, false, result.text);
  assert.match(result.text, new RegExp(`Accepted by no run: ${waiting.work} .*The run has not ended`));
  assert.match(result.text, new RegExp(`Accepted by no run: ${rejected.work} .*The run ended as "rejected"`));
});

test('INTEGRATION-006: a log that was committed with the next change leaves the work accepted by no run', async () => {
  const repository = newRepository();
  const start = head(repository);
  const run = await reviewed(repository, 'docs/a.txt', { record: false });
  const next = change(repository, 'docs/b.txt');

  const result = check(repository, start);

  assert.equal(result.failed, false, result.text);
  for (const commit of [run.work, next]) assert.match(result.text, new RegExp(`Accepted by no run: ${commit} `));
  assert.match(result.text, new RegExp(`no pushed commit holds ${run.log} beside the content its run recorded`));
});

test('INTEGRATION-007: a refused log fails the check of a push, and the other changes are still reported', async () => {
  const repository = newRepository();
  const start = head(repository);
  const forged = await reviewed(repository, 'docs/a.txt', { record: false });
  const lines = readFileSync(forged.file, 'utf8').trimEnd().split('\n');
  const entry = JSON.parse(lines[1]!);
  entry.event.commits[0].title = 'Something harmless';
  lines[1] = JSON.stringify(entry);
  writeFileSync(forged.file, lines.join('\n') + '\n');
  repository.commit('Record a rewritten log');
  const run = await reviewed(repository, 'docs/b.txt');

  const result = check(repository, start);

  assert.equal(result.failed, true, result.text);
  assert.match(result.text, new RegExp(`::error::Refused: ${forged.log}: .*Entry 1: the commits are not the ones of the recorded candidate`));
  assert.ok(result.lines.some((line) => line.startsWith(`Accepted: run ${run.id},`)), result.text);
  assert.match(result.last, /^The check of the push failed\./);
});

/** The text of a log, changed so that it no longer says what the repository says. */
function rewritten(file: string): string {
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  const entry = JSON.parse(lines[1]!);
  entry.event.commits[0].title = 'Something harmless';
  lines[1] = JSON.stringify(entry);
  return lines.join('\n') + '\n';
}

test('INTEGRATION-007: a refused log fails the check of a push, also when a later version of it holds', async () => {
  const repository = newRepository();
  const start = head(repository);
  const run = await reviewed(repository, 'docs/a.txt', { record: false });
  const sound = readFileSync(run.file, 'utf8');
  writeFileSync(run.file, rewritten(run.file));
  repository.commit('Record a rewritten log');
  writeFileSync(run.file, sound);
  const recorded = repository.commit('Record the log as it was');

  const result = check(repository, start);

  assert.equal(result.failed, true, result.text);
  assert.match(result.text, new RegExp(`::error::Refused: ${run.log}: .*the commits are not the ones of the recorded candidate`));
  assert.ok(result.lines.includes(accepted({ ...run, recorded }, start)), result.text);
});

test('INTEGRATION-007: a refused log is named also when the check writes characters of its name as codes', async () => {
  const repository = newRepository();
  const start = head(repository);
  const run = await reviewed(repository, 'docs/a.txt', { record: false });
  const name = '.automa/runs/forged\u202e.jsonl';
  repository.write(name, rewritten(run.file));
  rmSync(run.file);
  repository.commit('Record a rewritten log');

  const result = check(repository, start);

  assert.equal(result.failed, true, result.text);
  assert.match(result.text, new RegExp(`::error::Refused: ${name}: .*the commits are not the ones of the recorded candidate`));
});

test('INTEGRATION-007: a file among the logs that is no readable log fails the check of a push', async () => {
  for (const [path, text] of [['.automa/runs/helper.mjs', 'export {};\n'], ['.automa/runs/broken.jsonl', 'not a log\n'], ['.automa/runs/empty.jsonl', '']] as const) {
    const repository = newRepository();
    const start = head(repository);
    repository.write(path, text);
    repository.commit('Add a file among the logs');
    const run = await reviewed(repository, 'docs/a.txt');
    assert.equal(readdirSync(join(repository.directory, '.automa', 'runs')).length, 2);

    const result = check(repository, start);

    assert.equal(result.failed, true, result.text);
    assert.match(result.text, new RegExp(`::error::Refused: ${path.replaceAll('.', '\\.')} `));
    assert.ok(result.lines.some((line) => line.startsWith(`Accepted: run ${run.id},`)), result.text);
  }
});

test('INTEGRATION-008: a push that cannot be compared with its start fails and reports nothing as accepted', async () => {
  const repository = newRepository();
  repository.git('switch', '--quiet', '--create', 'aside');
  const aside = change(repository, 'docs/aside.txt');
  repository.git('switch', '--quiet', 'main');
  await reviewed(repository, 'docs/a.txt');

  for (const [before, why] of [['0'.repeat(40), /names no commit/], [aside, /does not descend from/]] as const) {
    const result = check(repository, before);

    assert.equal(result.failed, true);
    assert.match(result.text, /^::error::The push cannot be compared with its start\./);
    assert.match(result.text, why);
    assert.doesNotMatch(result.text, /Accepted/);
  }

  const command = spawnSync(process.execPath, [join(AUTOMA, 'scripts', 'check-push.ts'), '--repository', repository.directory, '--before', aside, '--after', 'main'], { encoding: 'utf8' });
  assert.equal(command.status, 1, command.stdout + command.stderr);
  assert.match(command.stdout, /does not descend from/);
});

test("INTEGRATION-009: Automa's own CI checks a push to main from a checkout of its start", () => {
  const workflow = readFileSync(new URL('../.github/workflows/integration.yml', import.meta.url), 'utf8').replace(/^\s*#.*\n/gm, '');

  assert.match(workflow, /^on:\n {2}push:\n {4}branches: \[main\]\n\npermissions:\n {2}contents: read\n\njobs:/m);
  assert.equal(workflow.match(/permissions:/g)?.length, 1);
  assert.equal(workflow.match(/actions\/checkout@/g)?.length, 1);
  assert.match(workflow, /ref: \$\{\{ github\.event\.before \}\}\n\s+fetch-depth: 0\n\s+persist-credentials: false\n/);
  assert.match(workflow, /package-manager-cache: false/);
  assert.deepEqual(workflow.match(/run: .*/g), [
    'run: npm ci --ignore-scripts',
    'run: node scripts/check-push.ts --repository . --before "$BEFORE" --after "$AFTER"',
  ]);
  assert.match(workflow, /BEFORE: \$\{\{ github\.event\.before \}\}\n\s+AFTER: \$\{\{ github\.sha \}\}/);
  assert.doesNotMatch(workflow, /secrets|token|actions\/cache|^\s*cache:|npm (test|run)/im);
});
