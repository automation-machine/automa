// Where the logs of runs are kept: one file for each run under .automa/runs/
// on the branch the run is about. The logs are bookkeeping and not part of the
// candidate, so the candidate is identified by its content without them, and
// committing a log does not change what was reviewed and approved.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { matchesGlob } from 'node:path/posix';
import { git } from './git.ts';

/** The directory of the logs, from the root of the repository. */
export const RUNS_DIRECTORY = '.automa/runs';

/**
 * Says whether a path of the repository is covered by a glob pattern of a policy or a task. A name that starts
 * with a dot is a name like any other here: the matcher of Node leaves such a name out of `*` and `**`, and a
 * protected directory would then not protect a hidden file in it. A pattern is not meant to tell `Specs` from `specs`.
 */
export function matchesPath(path: string, pattern: string): boolean {
  // Capitals and small letters are not told apart either: some file systems read `docs/Specs` as `docs/specs`.
  const plain = (text: string) => text.toLowerCase().split('/').map((part) => (part.startsWith('.') ? `\u0001${part.slice(1)}` : part)).join('/');
  return matchesGlob(plain(path), plain(pattern));
}

/** The identifier and the log file of a new run in a repository. */
export function newRunLog(repository: string): { id: string; file: string } {
  const id = randomUUID();
  mkdirSync(join(repository, RUNS_DIRECTORY), { recursive: true });
  return { id, file: join(repository, RUNS_DIRECTORY, `${id}.jsonl`) };
}

/**
 * The identifier of the content of a commit: its files without the logs of
 * runs. Two commits that differ only in their logs have the same content.
 */
export function contentOf(repository: string, commit: string): string {
  const root = mkdtempSync(join(tmpdir(), 'automa-content-'));
  try {
    const index = { GIT_INDEX_FILE: join(root, 'index') };
    git(repository, ['read-tree', commit], index);
    git(repository, ['rm', '-r', '--cached', '--force', '--quiet', '--ignore-unmatch', '--', RUNS_DIRECTORY], index);
    return git(repository, ['write-tree'], index).trim();
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

/** The files a commit holds under the directory of the logs, with their text. */
export function logFilesAt(repository: string, commit: string): { path: string; text: string }[] {
  const paths = git(repository, ['ls-tree', '-r', '-z', '--name-only', commit, '--', `${RUNS_DIRECTORY}/`]).split('\0').filter(Boolean);
  return paths.map((path) => ({ path, text: git(repository, ['cat-file', 'blob', `${commit}:${path}`]) }));
}

/** The files a candidate changes since it left its base. The logs of runs are not among them. */
export function changedFiles(repository: string, base: string, candidate: string): string[] {
  const range = `${base}...${candidate}`;
  // Without renames, a file that was moved away is listed as well as the one it became.
  return git(repository, ['diff', '--name-only', '--no-renames', '-z', range, '--', '.', `:(exclude)${RUNS_DIRECTORY}`]).split('\0').filter(Boolean);
}

/** Those among the changed files that the candidate removes. A file that was moved is one of them under its old path. */
export function removedFiles(repository: string, base: string, candidate: string): string[] {
  const range = `${base}...${candidate}`;
  return git(repository, ['diff', '--name-only', '--no-renames', '--diff-filter=D', '-z', range, '--', '.', `:(exclude)${RUNS_DIRECTORY}`]).split('\0').filter(Boolean);
}

/** The commits of a candidate that its base does not have, oldest first, with their titles. */
export function commitsOf(repository: string, base: string, candidate: string): { commit: string; title: string }[] {
  const lines = git(repository, ['log', '--reverse', '--no-show-signature', '--no-color', '--encoding=UTF-8', '--format=%H %s', `${base}..${candidate}`]).split('\n').filter(Boolean);
  return lines.map((line) => ({ commit: line.slice(0, line.indexOf(' ')), title: line.slice(line.indexOf(' ') + 1) }));
}

/**
 * What a candidate changes since it left its base, as a diff. The logs of
 * runs are not in it. A reviewer and a judge decide from this text, so it does
 * not depend on how Git is set up on the computer, and the attributes come
 * from the base: a candidate could otherwise mark its own files as not to be
 * shown.
 *
 * With `since`, it is what differs between that commit and the candidate, as a review of a correction is given
 * it. The attributes still come from the base: an earlier candidate is as much a worker's as the new one.
 */
export function diffOf(repository: string, base: string, candidate: string, since?: string): string {
  const range = since === undefined ? undefined : `${since}..${candidate}`;
  return git(repository, [...exactDiff(base, candidate, range), '--', '.', `:(exclude)${RUNS_DIRECTORY}`]);
}

/** The command by which a person reads the same changes in a terminal. */
export function diffCommand(base: string, candidate: string): string {
  return ['git', ...exactDiff(base, candidate), '--', '.', `":(exclude)${RUNS_DIRECTORY}"`].join(' ');
}

function exactDiff(base: string, candidate: string, range = `${base}...${candidate}`): string[] {
  return [`--attr-source=${base}`, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames', range];
}
