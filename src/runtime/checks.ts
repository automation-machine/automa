// Runs the required checks on a candidate. The runtime checks the commit out
// in a directory of its own and runs each command line there, so the result
// says something about the candidate and nothing about the files a worker
// left in the working tree. The result is recorded as the command returned it.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { limitAwake } from '../kernel/limit.ts';
import type { Performer } from '../kernel/runner.ts';
import { git } from './git.ts';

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

const Params = z.strictObject({ candidate: z.string().min(1), checks: z.array(check) });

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
})
  // An event with a result that lacks its output is refused, so that no file is called full that is not.
  .refine((finished) => finished.outputs.length === finished.results.length, { path: ['outputs'], error: 'expected one output for each result, in the same order' });

type Finished = z.infer<typeof checksFinished>;
type Result = Finished['results'][number];

/** The full output of each check, as a task hands it to a reviewer. */
export function fullOutputs(finished: Finished | null): { check: string; output: string }[] {
  return finished?.results.map((result, index) => ({ check: result.name, output: finished.outputs[index]! })) ?? [];
}

/** The evidence as a judge is given it: with the end of each output and not the full one. */
export function withoutOutputs(finished: Finished | null): Omit<Finished, 'outputs'> | null {
  if (finished === null) return null;
  const { outputs: _, ...rest } = finished;
  return rest;
}

/** The effect by which a state asks for the checks to be run. */
export const checksEffect = {
  checks: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

export function runChecks(repository: string): Performer {
  return async (params) => {
    const { candidate, checks } = Params.parse(params);
    const root = mkdtempSync(join(tmpdir(), 'automa-checks-'));
    const directory = join(root, 'candidate');
    try {
      // A checkout of its own, with the history, so a check that asks Git
      // something gets an answer. The working tree and the index of the
      // repository are not touched.
      git(repository, ['worktree', 'add', '--quiet', '--detach', directory, candidate]);
      const results: Result[] = [];
      const outputs: string[] = [];
      for (const { name, run, timeoutMs } of checks) {
        // A check after one that failed proves nothing, so it is not run and does not pass.
        const earlier = results.find((result) => result.exitCode !== 0);
        const { exitCode, timedOut, output } =
          earlier === undefined
            ? await runCommand(run, directory, timeoutMs)
            : { exitCode: null, timedOut: false, output: `Not run, because the check "${earlier.name}" failed.` };
        results.push({ name, run, exitCode, timedOut, output: withoutHalves(output.slice(-OUTPUT_LIMIT)) });
        outputs.push(output);
      }
      return { type: 'checks.finished', candidate, isolated: false, results, outputs };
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

function runCommand(run: string, directory: string, timeoutMs: number): Promise<Pick<Result, 'exitCode' | 'timedOut' | 'output'>> {
  return new Promise((resolve) => {
    // On POSIX the shell leads a process group of its own, so everything it started can be stopped with it.
    const child = spawn(run, { cwd: directory, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    const output = collector();
    let timedOut = false;
    const collect = (chunk: string) => output.add(chunk);
    child.stdout.setEncoding('utf8').on('data', collect);
    child.stderr.setEncoding('utf8').on('data', collect);
    const stopCounting = limitAwake(timeoutMs, () => {
      timedOut = true;
      stopTree(child.pid);
    });
    const finish = (exitCode: number | null) => {
      stopCounting();
      resolve({ exitCode: timedOut ? null : exitCode, timedOut, output: output.text() });
    };
    child.on('error', (error) => {
      collect(`${error.message}\n`);
      finish(null);
    });
    child.on('close', (code) => finish(code));
  });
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
    // The command ended in the meantime.
  }
}
