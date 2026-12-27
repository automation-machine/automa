// A worker that writes. The runtime writes the files of a commit to a
// directory of its own and runs an agent harness there with permission to
// change them. The worker has no repository: when it is done, the runtime
// reads what it changed, refuses a change to a file the task protects, and
// makes the commit on the branch of the change itself. Nothing reaches the
// repository when the task fails or is interrupted.
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Usage } from '../kernel/flow.ts';
import type { Worker, WorkerTask } from '../kernel/runner.ts';
import { execFileSync } from 'node:child_process';
import { exportCommit, git, resolveCommit } from './git.ts';
import { matchesPath, RUNS_DIRECTORY } from './runs.ts';
import { earlierSuggestions, promptFor } from './workspace.ts';
import type { Harness } from './workspace.ts';

/** The branches the runtime makes and removes itself. A worker's commits go nowhere else. */
export const WORK_BRANCHES = 'automa/';


/**
 * Makes a worker that performs a task with the permissions `read` and `write`.
 * The inputs of the task name the commit the work starts from (`from`), the
 * branch of the change (`branch`), the title of the commit (`title`) and the
 * files the worker may not change, as glob patterns (`protected`). The result
 * is the worker's answer with `commit` and `files` written by the runtime.
 */
export function writesChange(repository: string, harness: Harness): Worker {
  const worker = async (task: WorkerTask, { signal, report }: { signal: AbortSignal; report?: (usage: Usage) => void }): Promise<unknown> => {
    const { from, branch, title } = task.inputs;
    const kept = task.inputs.protected ?? [];
    if (typeof from !== 'string' || typeof branch !== 'string' || typeof title !== 'string' || title.trim() === '') {
      throw new Error('The task names no commit to start from, branch and title for the work');
    }
    if (!Array.isArray(kept) || !kept.every((pattern) => typeof pattern === 'string')) {
      throw new Error('The task gives the files the worker may not change as something else than a list of patterns');
    }
    if ([...task.permissions].sort().join() !== 'read,write') {
      throw new Error(`This worker reads and writes, and the task gives the permissions ${JSON.stringify(task.permissions)}`);
    }
    const ref = workBranch(repository, branch);
    const start = resolveCommit(repository, from);

    const root = mkdtempSync(join(tmpdir(), 'automa-worker-'));
    try {
      const directory = join(root, 'work');
      exportCommit(repository, start, root, directory);
      const rules = [
        'The current directory holds the files to work on. You may read and change them, and add and remove files. You may not run commands or use the network.',
        ...(kept.length > 0 ? [`You may not change these files: ${kept.join(', ')}. A result that changes one is refused.`] : []),
        'The runtime commits your changes and runs the checks when you are done.',
      ];
      const earlier = earlierSuggestions(repository, task);
      rules.push(...earlier.lines);
      // The runtime states the commit and the files itself, so the worker is not asked for them.
      const asked = { ...task, form: withoutFields(task.form, ['commit', 'files']) };
      const answer = await harness.run({ prompt: promptFor(asked, rules), form: asked.form, directory, root, write: true, signal, report });
      if (signal.aborted) throw new Error('The worker was stopped before it was done');
      if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) throw new Error('The answer is not an object');
      earlier.check(answer);

      // The links and the repositories inside the repository that the commit holds stay as they are.
      const held = linksAt(repository, start);
      // A new link is found in the directory itself: Git may follow one and commit what it points to.
      const links = linksIn(directory).filter((path) => held.get(path) !== SYMLINK).map((path) => `${path} (a symbolic link)`);
      const tree = links.length > 0 ? null : treeOf(repository, start, root, directory, held);
      const changed = tree === null ? [] : changesOf(repository, start, tree);
      for (const { path, from: before, mode } of changed) {
        if (mode === GITLINK || before === GITLINK) links.push(`${path} (a repository inside the repository)`);
        else if (mode === SYMLINK || before === SYMLINK) links.push(`${path} (a symbolic link)`);
      }
      if (links.length > 0) throw new Error(`The worker added or changed what a worker may not: ${links.sort().join(', ')}`);
      if (tree === null || changed.length === 0) throw new Error('The worker changed nothing, or only files that the project ignores');
      const files = changed.map(({ path }) => path);
      // A file where the directory of the logs belongs would keep every later run from being recorded.
      const always = [`${RUNS_DIRECTORY}/**`, RUNS_DIRECTORY, RUNS_DIRECTORY.slice(0, RUNS_DIRECTORY.indexOf('/'))];
      // On a file system that does not tell capitals from small letters, `.automa/Runs` is the directory of the logs.
      const refused = files.filter((file) => always.some((pattern) => matchesPath(file.toLowerCase(), pattern)) || kept.some((pattern) => matchesPath(file, pattern)));
      if (refused.length > 0) throw new Error(`The worker changed files it may not change: ${refused.join(', ')}`);

      const commit = git(repository, ['commit-tree', tree, '-p', start, '-m', title.trim()]).trim();
      git(repository, ['update-ref', ref, commit]);
      // The runtime states what was committed. What the worker says about it does not count.
      return { ...answer, commit, files };
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
  return Object.assign(worker, { identity: harness.identity });
}

/** The form of an answer without the fields the runtime fills in. */
function withoutFields(form: Record<string, unknown> | null, filled: string[]): Record<string, unknown> | null {
  if (form === null) return null;
  const properties = typeof form.properties === 'object' && form.properties !== null ? (form.properties as Record<string, unknown>) : {};
  const required = Array.isArray(form.required) ? form.required : [];
  return {
    ...form,
    properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !filled.includes(name))),
    required: required.filter((name) => !filled.includes(name)),
  };
}

/** Removes the branch of a change. The runtime calls it when a change is integrated or given up. */
export function removeWork(repository: string, branch: string): void {
  const ref = workBranch(repository, branch);
  // Someone who has the branch checked out to look at the work keeps the files and the commit, without the branch.
  const where = worktreeOf(repository, ref);
  if (where !== null) git(where, ['checkout', '--quiet', '--detach']);
  // The branch may be gone already, when an interrupted run is taken up again.
  git(repository, ['update-ref', '-d', ref]);
}

/** The working tree that has a branch checked out, among all the working trees of the repository, or null. */
export function worktreeOf(repository: string, ref: string): string | null {
  // Each working tree is a block of lines. One whose directory is gone is listed as prunable, and is passed over.
  for (const block of git(repository, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).map((line) => line.trim());
    const path = lines.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (path !== undefined && lines.includes(`branch ${ref}`) && !lines.some((line) => line.startsWith('prunable')) && existsSync(path)) return path;
  }
  return null;
}

/** The full name of a branch the runtime may move and remove, or an error for any other. */
function workBranch(repository: string, branch: string): string {
  if (!branch.startsWith(WORK_BRANCHES)) {
    throw new Error(`The runtime writes only to branches under ${WORK_BRANCHES}, and the task names "${branch}"`);
  }
  try {
    git(repository, ['check-ref-format', '--branch', branch]);
  } catch {
    throw new Error(`"${branch}" cannot be the name of a branch`);
  }
  return `refs/heads/${branch}`;
}

const SYMLINK = '120000';
const GITLINK = '160000';

/** The symbolic links and the repositories inside the repository that a commit holds, by path, with the mode of each. */
function linksAt(repository: string, commit: string): Map<string, string> {
  const held = new Map<string, string>();
  for (const entry of git(repository, ['ls-tree', '-r', '-z', commit]).split('\0').filter(Boolean)) {
    const [mode = ''] = entry.split(' ');
    if (mode === SYMLINK || mode === GITLINK) held.set(entry.slice(entry.indexOf('\t') + 1), mode);
  }
  return held;
}

/** The symbolic links and junctions in a directory, as paths from it. */
function linksIn(directory: string, prefix = ''): string[] {
  return readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) return [path];
    return entry.isDirectory() ? linksIn(directory, path) : [];
  });
}

/**
 * The tree Git makes of a directory that started as a commit. What the
 * project's own .gitignore files ignore stays out. What the machine ignores
 * does not: the same work gives the same commit on every machine.
 */
function treeOf(repository: string, commit: string, root: string, directory: string, held: Map<string, string>): string {
  const env = { GIT_INDEX_FILE: join(root, 'work-index'), GIT_WORK_TREE: directory };
  const own = ['-c', 'core.excludesFile='];
  git(repository, ['read-tree', commit], env);
  git(repository, [...own, 'add', '--all', '.'], env);
  const ignored = git(repository, [...own, 'ls-files', '--others', '--ignored', '--exclude-standard', '-z'], env).split('\0').filter(Boolean);
  const byMachine = ignored.length === 0 ? [] : ignoredOutsideProject(repository, own, env, ignored);
  if (byMachine.length > 0) git(repository, ['add', '--force', '--', ...byMachine], env);
  // A repository inside the repository is not written out with a commit, so Git sees it as removed. It is put back.
  for (const [path, mode] of held) {
    if (mode !== GITLINK) continue;
    if (git(repository, ['ls-files', '-z', '--', path], env) !== '') continue;
    const inside = git(repository, ['ls-files', '-z', '--', `${path}/`], env);
    if (inside !== '') continue;
    git(repository, ['update-index', '--add', '--cacheinfo', `${GITLINK},${git(repository, ['rev-parse', `${commit}:${path}`]).trim()},${path}`], env);
  }
  return git(repository, ['write-tree'], env).trim();
}

/** The ignored files that no .gitignore of the project ignores: the clone's own exclude file does. */
function ignoredOutsideProject(repository: string, own: string[], env: Record<string, string>, paths: string[]): string[] {
  const out = execFileSync('git', [...own, 'check-ignore', '--verbose', '-z', '--stdin'], {
    cwd: repository,
    input: paths.join('\0'),
    encoding: 'utf8',
    env: { ...process.env, ...env },
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  }).split('\0');
  const found: string[] = [];
  // Each match is four fields: the file with the pattern, the line, the pattern and the path.
  for (let index = 0; index + 3 < out.length; index += 4) {
    const source = (out[index] ?? '').replaceAll('\\', '/');
    if (source !== '.gitignore' && !source.endsWith('/.gitignore')) found.push(out[index + 3] ?? '');
  }
  return found;
}

/** The files that differ between a commit and a tree, with the mode each had in the commit and has in the tree. */
function changesOf(repository: string, commit: string, tree: string): { path: string; from: string; mode: string }[] {
  const parts = git(repository, ['diff-tree', '-r', '--no-renames', '-z', commit, tree]).split('\0').filter(Boolean);
  const changed: { path: string; from: string; mode: string }[] = [];
  for (let index = 0; index + 1 < parts.length; index += 2) {
    const [before = '', mode = ''] = (parts[index] ?? '').split(' ');
    changed.push({ path: parts[index + 1] ?? '', from: before.replace(':', ''), mode });
  }
  return changed;
}
