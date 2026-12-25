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

const OUTPUT_LIMIT = 4000;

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
export const checksFinished = z.strictObject({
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
});

type Result = z.infer<typeof checksFinished>['results'][number];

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
      for (const { name, run, timeoutMs } of checks) {
        // A check after one that failed proves nothing, so it is not run and does not pass.
        const earlier = results.find((result) => result.exitCode !== 0);
        results.push(
          earlier === undefined
            ? { name, run, ...(await runCommand(run, directory, timeoutMs)) }
            : { name, run, exitCode: null, timedOut: false, output: `Not run, because the check "${earlier.name}" failed.` },
        );
      }
      return { type: 'checks.finished', candidate, isolated: false, results };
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
    let output = '';
    let timedOut = false;
    const collect = (chunk: string) => (output = (output + chunk).slice(-OUTPUT_LIMIT));
    child.stdout.setEncoding('utf8').on('data', collect);
    child.stderr.setEncoding('utf8').on('data', collect);
    const stopCounting = limitAwake(timeoutMs, () => {
      timedOut = true;
      stopTree(child.pid);
    });
    const finish = (exitCode: number | null) => {
      stopCounting();
      resolve({ exitCode: timedOut ? null : exitCode, timedOut, output });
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
    // The command ended in the meantime.
  }
}
