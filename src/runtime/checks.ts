// Runs the required checks on a candidate. The runtime exports the commit to
// a directory of its own and runs each command there, so the result says
// something about the candidate and nothing about the files a worker left in
// the working tree. The result is recorded as the command returned it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';
import { git } from './git.ts';

const OUTPUT_LIMIT = 4000;

/** One required check: a command and how long it may run. */
export const check = z.strictObject({
  name: z.string().min(1),
  command: z.array(z.string()).min(1),
  timeoutMs: z.int().positive(),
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
      command: z.array(z.string()),
      /** The exit code, or null when the command did not start or did not finish. */
      exitCode: z.int().nullable(),
      timedOut: z.boolean(),
      /** The end of what the command wrote. */
      output: z.string(),
    }),
  ),
});

/** The effect by which a state asks for the checks to be run. */
export const checksEffect = {
  checks: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

export function runChecks(repository: string): Performer {
  return (params) => {
    const { candidate, checks } = Params.parse(params);
    const root = mkdtempSync(join(tmpdir(), 'automa-checks-'));
    try {
      const directory = join(root, 'candidate');
      exportCommit(repository, candidate, root, directory);
      const results = checks.map(({ name, command, timeoutMs }) => ({ name, command, ...runCommand(command, directory, timeoutMs) }));
      return { type: 'checks.finished', candidate, isolated: false, results };
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
}

/** Writes the files of a commit to a directory without touching the repository's index or working tree. */
function exportCommit(repository: string, commit: string, root: string, directory: string): void {
  mkdirSync(directory);
  const index = { GIT_INDEX_FILE: join(root, 'index') };
  git(repository, ['read-tree', commit], index);
  git(repository, ['checkout-index', '--all', `--prefix=${directory.replaceAll('\\', '/')}/`], index);
}

function runCommand(command: string[], directory: string, timeoutMs: number): { exitCode: number | null; timedOut: boolean; output: string } {
  const [program = '', ...args] = command;
  const result = spawnSync(program, args, { cwd: directory, encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  const timedOut = (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const failure = result.error && !timedOut ? `${result.error.message}\n` : '';
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${failure}`;
  return { exitCode: timedOut ? null : result.status, timedOut, output: output.slice(-OUTPUT_LIMIT) };
}
