// The Git commands the runtime uses. Every call names its repository and
// passes its arguments without a shell.
import { execFileSync } from 'node:child_process';

export function git(repository: string, args: string[], env: Record<string, string> = {}): string {
  return execFileSync('git', args, {
    cwd: repository,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/** The commit a name stands for right now, or an error when it stands for none. */
export function resolveCommit(repository: string, name: string): string {
  try {
    return git(repository, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]).trim();
  } catch {
    throw new Error(`"${name}" names no commit in ${repository}`);
  }
}
