// Runs the required checks on a candidate. The runtime checks the commit out
// in a directory of its own and runs each command line there, so the result
// says something about the candidate and nothing about the files a worker
// left in the working tree. The result is recorded as the command returned it.
// A check can name a report of its tests, which the runtime reads as well.
// Each command is given the environment `environmentFor` computes.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { limitAwake } from '../kernel/limit.ts';
import type { Performer } from '../kernel/runner.ts';
import { environmentFor } from './environment.ts';
import { git } from './git.ts';
import { evidence, READERS, report, shows, testsNaming } from './report.ts';
import type { ReadTest, Report } from './report.ts';

/** How much of the end of an output a prompt, a decision request and the event's results hold. */
const OUTPUT_LIMIT = 4000;
/** How much of an output is recorded. Of a longer one, the first and the last half of this are kept. */
const RECORDED_LIMIT = 1_000_000;

/** One required check: a command line and how long it may run. */
export const check = z.strictObject({
  name: z.string().min(1),
  run: z
    .string()
    .min(1)
    .describe('The command line, as it would be typed in the root of the repository. The shell of the computer runs it: sh, or cmd on Windows.'),
  timeoutMs: z.int().positive().describe('How long the command may run, in milliseconds.'),
});

/** A check that can name a report of its tests. */
export const reportingCheck = check.extend({
  report: report
    .describe('The report of the tests that the command writes. The check then passes only when it ended with 0 and the report shows that the tests of every added and reworded acceptance criterion ran and passed. At most one check names a report.')
    .optional(),
});

const Params = z.strictObject({
  candidate: z.string().min(1),
  checks: z.array(reportingCheck),
  /** The acceptance criteria a report has to show. */
  criteria: z.array(z.string()).optional(),
  /** The names of the variables the policy gives the checks beside the common ones. */
  environment: z.array(z.string()).optional(),
});

/** The fields of the event this effect returns: the evidence, with what it was produced from. */
export const checksFinished = z
  .strictObject({
  /** The commit the checks ran on. */
  candidate: z.string(),
  /** Whether the commands were kept from reaching the machine outside their directory. */
  isolated: z.boolean(),
  results: z.array(
    z.strictObject({
      name: z.string(),
      run: z.string(),
      /** The exit code, or null when the command did not finish or was not run. */
      exitCode: z.int().nullable(),
      timedOut: z.boolean(),
      /** The end of what the command wrote. */
      output: z.string(),
    }),
  ),
  /**
   * Everything each command wrote, in the order of the results. It stands apart from the results, so that
   * what holds the results, such as a prompt or a decision request, does not hold the full output.
   */
  outputs: z.array(z.string()),
  /** What the report of the tests shows, when the check that names one was run. */
  evidence: evidence.optional(),
})
  // An event with a result that lacks its output is refused, so that no file is called full that is not.
  .refine((finished) => finished.outputs.length === finished.results.length, { path: ['outputs'], error: 'expected one output for each result, in the same order' });

type Finished = z.infer<typeof checksFinished>;
type Result = Finished['results'][number];

/** The full output of each check, as a task hands it to a reviewer. */
export function fullOutputs(finished: Finished | null): { check: string; output: string }[] {
  return finished?.results.map((result, index) => ({ check: result.name, output: finished.outputs[index]! })) ?? [];
}

/**
 * The checks as a judge is given them: with the end of each output and not the full one. What a report shows is
 * given apart from them.
 */
export function withoutOutputs(finished: Finished | null): Omit<Finished, 'outputs' | 'evidence'> | null {
  if (finished === null) return null;
  const { outputs: _, evidence: __, ...rest } = finished;
  return rest;
}

/** Whether the result at an index did not pass: its command did not end with 0, or its report does not show every criterion. */
export function hasFailed(finished: Pick<Finished, 'results' | 'evidence'>, index: number): boolean {
  return finished.results[index]?.exitCode !== 0 || (finished.evidence?.check === index && !shows(finished.evidence));
}

/** The effect by which a state asks for the checks to be run. */
export const checksEffect = {
  checks: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

export function runChecks(repository: string): Performer {
  return async (params) => {
    const { candidate, checks, criteria = [], environment } = Params.parse(params);
    const env = environmentFor(process.env, environment);
    const root = mkdtempSync(join(tmpdir(), 'automa-checks-'));
    const directory = join(root, 'candidate');
    try {
      // A checkout of its own, with the history, so a check that asks Git
      // something gets an answer. The working tree and the index of the
      // repository are not touched.
      git(repository, ['worktree', 'add', '--quiet', '--detach', directory, candidate]);
      const results: Result[] = [];
      const outputs: string[] = [];
      let shown: Finished['evidence'];
      let failed: string | null = null;
      for (const [index, { name, run, timeoutMs, report }] of checks.entries()) {
        let ran: Ran;
        // A check after one that failed proves nothing, so it is not run and does not pass.
        if (failed !== null) ran = { exitCode: null, timedOut: false, output: `Not run, because the check "${failed}" failed.` };
        else if (report === undefined) ran = await runCommand(run, directory, timeoutMs, { env });
        else {
          const { tests, problem, ...command } = await runTests(run, directory, timeoutMs, report, { env });
          ran = command;
          shown = { check: index, problem, criteria: problem === null ? testsNaming(tests, criteria) : [] };
        }
        const { exitCode, timedOut, output } = ran;
        results.push({ name, run, exitCode, timedOut, output: withoutHalves(output.slice(-OUTPUT_LIMIT)) });
        outputs.push(output);
        if (failed === null && hasFailed({ results, evidence: shown }, index)) failed = name;
      }
      return { type: 'checks.finished', candidate, isolated: false, results, outputs, ...(shown === undefined ? {} : { evidence: shown }) };
    } finally {
      try {
        git(repository, ['worktree', 'remove', '--force', directory]);
      } catch {
        // What is left of the directory is removed below, and Git forgets it.
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      git(repository, ['worktree', 'prune']);
    }
  };
}

type Ran = Pick<Result, 'exitCode' | 'timedOut' | 'output'>;

/**
 * Runs a command in a directory and reads the report of the tests it writes. `problem` says why the report cannot
 * be read, and there are then no tests. A file that was at the path before the command does not count.
 */
export async function runTests(run: string, directory: string, timeoutMs: number, { form, path }: Report, options: RunOptions):Promise<Ran & { tests: ReadTest[]; problem: string | null }> {
  const left = removeOld(directory, path);
  const ran = await runCommand(run, directory, timeoutMs, options);
  try {
    if (left) throw new Error('what was at its path before the check could not be removed');
    const tests = READERS[form](readReport(directory, path)).map((test) => (test.file === undefined ? test : { ...test, file: fromRoot(directory, test.file) }));
    return { ...ran, tests, problem: null };
  } catch (error) {
    return { ...ran, tests: [], problem: `The test report ${path} cannot be read: ${error instanceof Error ? error.message : String(error)}.` };
  }
}

export function within(root: string, file: string): boolean {
  const path = relative(root, file);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Removes what is at the path of a report, and says whether something may be left there. */
function removeOld(directory: string, path: string): boolean {
  const file = join(directory, path);
  try {
    // The candidate decides what its links lead to. Removing through one could remove a file of the machine.
    if (!within(realpathSync(directory), realpathSync(dirname(file)))) return true;
    rmSync(file, { force: true });
    return false;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code !== 'ENOENT' && code !== 'ENOTDIR';
  }
}

function readReport(directory: string, path: string): string {
  let file: string;
  try {
    file = realpathSync(join(directory, path));
  } catch {
    throw new Error('there is no file at this path');
  }
  if (!within(realpathSync(directory), file)) throw new Error('the path leads out of the checkout');
  // Reading what is no file, such as a pipe, might never end.
  if (!statSync(file).isFile()) throw new Error('what is at this path is not a file');
  return readFileSync(file, 'utf8');
}

/** A file a report names, from the root of the checkout when it lies in it. The checkout is gone afterwards. */
function fromRoot(directory: string, file: string): string {
  if (!isAbsolute(file)) return file;
  const root = [realpathSync(directory), directory].find((each) => within(each, file));
  return root === undefined ? file : relative(root, file).split(sep).join('/');
}

/**
 * What a command is run with beside its time limit: its environment, and a signal that stops it. The environment has
 * no default, so that no caller hands the runtime's own to a command by not choosing one.
 */
export type RunOptions = { env: NodeJS.ProcessEnv; signal?: AbortSignal };

export function runCommand(run: string, directory: string, timeoutMs: number, { env, signal }: RunOptions): Promise<Ran> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) return resolve({ exitCode: null, timedOut: true, output: '' });
    // On POSIX the shell leads a process group of its own, so everything it started can be stopped with it.
    // Node hands its own NODE_V8_COVERAGE to a child whose environment does not mention it. Mentioned without a
    // value, it is not set.
    const child = spawn(run, { cwd: directory, env: { NODE_V8_COVERAGE: undefined, ...env }, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const output = collector();
    let timedOut = false;
    const collect = (chunk: string) => output.add(chunk);
    child.stdout.setEncoding('utf8').on('data', collect);
    child.stderr.setEncoding('utf8').on('data', collect);
    const stop = () => {
      timedOut = true;
      stopTree(child.pid);
    };
    const stopCounting = limitAwake(timeoutMs, stop);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (exitCode: number | null) => {
      stopCounting();
      signal?.removeEventListener('abort', stop);
      resolve({ exitCode: timedOut ? null : exitCode, timedOut, output: output.text() });
    };
    child.on('error', (error) => {
      collect(`${error.message}\n`);
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
}

/** Stops a command with everything it started. A shell that is stopped alone leaves its children running. */
function stopTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It ended in the meantime.
  }
}

/**
 * Collects what a command writes, up to the recorded limit: the beginning and the end, with a line between
 * them that says how much was left out. It never holds much more than the limit, however much is written.
 */
function collector(): { add(chunk: string): void; text(): string } {
  const half = RECORDED_LIMIT / 2;
  let head = '';
  let tail = '';
  let length = 0;
  return {
    add(chunk) {
      length += chunk.length;
      const room = half - head.length;
      head += chunk.slice(0, room);
      tail += chunk.slice(room);
      // Cut only now and then, so that many small chunks do not copy the end each time.
      if (tail.length > 2 * half) tail = tail.slice(-half);
    },
    text() {
      if (length <= RECORDED_LIMIT) return head + tail;
      // A character that the cut divided is left out whole, and counted.
      const [first, last] = [withoutHalves(head), withoutHalves(tail.slice(-half))];
      return `${first}\n[${length - first.length - last.length} characters of the output were left out here.]\n${last}`;
    },
  };
}

/**
 * A text without the half of a character at either end. A cut by length can divide a character that takes
 * two units of the string, and such a half cannot be written to a file as it is.
 */
function withoutHalves(text: string): string {
  const start = /^[\uDC00-\uDFFF]/.test(text) ? 1 : 0;
  const end = /[\uD800-\uDBFF]$/.test(text) ? text.length - 1 : text.length;
  return text.slice(start, end);
}
