// The Git commands the runtime uses. Every call names its repository and
// passes its arguments without a shell.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function git(repository: string, args: string[], env: Record<string, string> = {}): string {
  // A machine may be set to convert line endings when files are written out.
  // The runtime works with the bytes of a commit, so that is turned off here.
  return execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd: repository,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/** The full hash of a commit. A name from a log is held against it before it is given to Git, where it could be read as an option. */
export const COMMIT_HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** The commit a name stands for right now, or an error when it stands for none. */
export function resolveCommit(repository: string, name: string): string {
  try {
    return git(repository, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]).trim();
  } catch {
    throw new Error(`"${name}" names no commit in ${repository}`);
  }
}

/**
 * Writes the files of a commit to a new directory without touching the
 * repository's index or working tree. `root` is a directory beside it for
 * what the export needs.
 */
export function exportCommit(repository: string, commit: string, root: string, directory: string): void {
  mkdirSync(directory);
  const index = { GIT_INDEX_FILE: join(root, 'export-index') };
  git(repository, ['read-tree', commit], index);
  git(repository, ['checkout-index', '--all', `--prefix=${directory.replaceAll('\\', '/')}/`], index);
}

/** Says whether a directory holds exactly the files of a commit: none changed, added or removed. */
export function holdsCommit(repository: string, commit: string, root: string, directory: string): boolean {
  const env = { GIT_INDEX_FILE: join(root, 'compare-index'), GIT_WORK_TREE: directory };
  git(repository, ['read-tree', commit], env);
  git(repository, ['add', '--all', '--force', '.'], env);
  return git(repository, ['write-tree'], env).trim() === git(repository, ['rev-parse', `${commit}^{tree}`]).trim();
}
