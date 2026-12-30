// A worker that writes. The runtime writes the files of a commit to a
// directory of its own and runs an agent harness there with permission to
// change them. The worker has no repository and no tool that removes a file:
// its answer names the files to be removed. When it is done, the runtime
// removes them, reads what was changed, refuses a change to a file the task
// protects, and makes the commit on the branch of the change itself. Nothing
// reaches the repository when the task fails or is interrupted.
//
// The directories of a run's workers are kept in a place of the run's own. An
// attempt that was interrupted or ran out of its time leaves its directory
// there, and the next attempt is given a new one with those unfinished changes.
// A process of the earlier attempt that still runs has only the old directory.
import { chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';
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
 * is the worker's answer with `commit` and `files` written by the runtime, and
 * without the list `remove`, which the runtime has carried out.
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
    const mayNot = refusedBy(kept);
    const earlier = earlierSuggestions(repository, task);

    // A task that belongs to no run has no later attempt that could be given its work.
    const place = workPlace(task.run);
    if (place !== null) persistWayTo(place, mkdirSync(place, { recursive: true, mode: 0o700 }));
    const root = mkdtempSync(place === null ? join(tmpdir(), 'automa-worker-') : join(place, ATTEMPT));
    try {
      const directory = join(root, 'work');
      const unfinished = prepare(repository, start, place, root, directory, mayNot);
      const rules = [
        'The current directory holds the files to work on. You may read and change them, and add files. You may not run commands or use the network.',
        'To remove a file, give its path from the root of the files under remove in your answer. The runtime removes these files when you are done. Emptying a file does not remove it. To move a file, write it under its new path and name the old one under remove.',
        ...(unfinished.given
          ? [
              'The files hold your own unfinished work from an earlier attempt at this task. Go on from there. A file may have been left half written, and a file that the earlier attempt meant to remove may still be there, so name under remove every file that shall be removed.',
            ]
          : []),
        ...(unfinished.left.length > 0 ? [`These paths of your unfinished work were left out and are as the commit has them, because a result may not change them: ${JSON.stringify(unfinished.left)}.`] : []),
        ...(kept.length > 0 ? [`You may not change these files: ${kept.join(', ')}. A result that changes one is refused.`] : []),
        'The runtime commits your changes and runs the checks when you are done.',
      ];
      rules.push(...earlier.lines);
      // The runtime states the commit and the files itself, so the worker is not asked for them.
      const asked = { ...task, form: answerForm(task.form) };
      const answer = await harness.run({ prompt: promptFor(asked, rules), form: asked.form, directory, root, write: true, signal, report });
      if (signal.aborted) throw new Error('The worker was stopped before it was done');
      if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) throw new Error('The answer is not an object');
      earlier.check(answer);
      const { remove: named = [], ...said } = answer as Record<string, unknown>;
      if (!Array.isArray(named) || !named.every((name) => typeof name === 'string')) {
        throw new Error('The answer gives under remove something else than a list of paths');
      }

      // The links and the repositories inside the repository that the commit holds stay as they are.
      const held = linksAt(repository, start);
      removeNamed(repository, start, directory, named, held, mayNot);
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
      const refused = files.filter(mayNot);
      if (refused.length > 0) throw new Error(`The worker changed files it may not change: ${refused.join(', ')}`);

      const commit = git(repository, ['commit-tree', tree, '-p', start, '-m', title.trim()]).trim();
      git(repository, ['update-ref', ref, commit]);
      // The runtime states what was committed. What the worker says about it does not count.
      return { ...said, commit, files };
    } finally {
      if (place === null) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      // A task that ran out of its time is aborted. Its directory stays, for the next attempt to go on from.
      else if (!signal.aborted) {
        // The record goes first, so a directory that is partly removed is never taken for unfinished work.
        forget(place, basename(root));
        discard(root);
      }
    }
  };
  return Object.assign(worker, { identity: harness.identity });
}

/** Says of a path whether a worker may not change it. */
function refusedBy(kept: string[]): (file: string) => boolean {
  // A file where the directory of the logs belongs would keep every later run from being recorded.
  const always = [`${RUNS_DIRECTORY}/**`, RUNS_DIRECTORY, RUNS_DIRECTORY.slice(0, RUNS_DIRECTORY.indexOf('/'))];
  // On a file system that does not tell capitals from small letters, `.automa/Runs` is the directory of the logs.
  return (file) => always.some((pattern) => matchesPath(file.toLowerCase(), pattern)) || kept.some((pattern) => matchesPath(file, pattern));
}

/**
 * Removes the files a worker named, with the directories they leave empty. Every name is checked before anything is
 * removed. A name counts only when it is exactly the path of a regular file as the directory lists it, so no name
 * leads out of the directory or through a link. A file of the start commit that is already gone, with nothing else
 * at its path, counts as removed: an attempt can have been interrupted just after the runtime removed it.
 */
function removeNamed(repository: string, start: string, directory: string, names: string[], held: Map<string, string>, mayNot: (file: string) => boolean): void {
  if (names.length === 0) return;
  const found = contentsOf(directory);
  const committed = new Set(git(repository, ['ls-tree', '-r', '-z', '--name-only', start]).split('\0').filter(Boolean));
  const barred: string[] = [];
  const refused: string[] = [];
  const unknown: string[] = [];
  const there: string[] = [];
  for (const name of new Set(names)) {
    const parts = name.split('/');
    const way = parts.map((_, index) => parts.slice(0, index + 1).join('/'));
    if (way.some((path) => found.links.has(path) || held.get(path) === SYMLINK)) barred.push(`${name} (a symbolic link, or a path through one)`);
    else if (way.some((path) => found.repositories.has(path) || held.get(path) === GITLINK)) barred.push(`${name} (a repository inside the repository, or a path into one)`);
    else if (mayNot(name)) refused.push(name);
    else if (found.files.has(name)) there.push(name);
    // A file of the start commit is gone only when nothing else has taken its path, such as a directory.
    else if (!committed.has(name) || found.directories.has(name) || found.others.has(name)) unknown.push(name);
  }
  const wrong = [
    ...(barred.length > 0 ? [`The worker named to be removed what a worker may not remove: ${barred.sort().join(', ')}`] : []),
    ...(refused.length > 0 ? [`The worker named to be removed files it may not change: ${refused.sort().join(', ')}`] : []),
    ...(unknown.length > 0
      ? [`The worker named to be removed what is not a file in its directory: ${unknown.sort().map((name) => JSON.stringify(name)).join(', ')}. A name is the path of a file from the root of the files, written exactly as the file is called`]
      : []),
  ];
  if (wrong.length > 0) throw new Error(wrong.join('. '));
  for (const name of there) {
    // A process the harness left behind may have put a link in the way since the directory was listed.
    wayTo(directory, dirname(name));
    rmSync(join(directory, name), { force: true });
    removeEmpty(directory, dirname(name));
  }
}

// --- What is kept for a run ---

/** How the name of the directory of an attempt starts, in the place of a run. */
const ATTEMPT = 'attempt-';
/** The file in the place of a run that names the attempt whose directory holds the work. */
const RECORD = 'current.json';

/** Which attempt holds the work, and the commit it started from. */
type Attempt = { attempt: string; start: string };

/**
 * The directory of a run's workers, or null for a task without a run. It follows from the identifier of the run,
 * so a run that is taken up finds it. It is among the user's application data and not among the temporary files,
 * which some systems empty at a restart.
 */
export function workPlace(run: string | undefined): string | null {
  // The identifier is read from a log, and it must not lead anywhere else.
  if (run === undefined || !/^[A-Za-z0-9_-]+$/.test(run)) return null;
  return join(dataDirectory(), 'automa', 'work', run);
}

function dataDirectory(): string {
  const set = process.platform === 'win32' ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME;
  if (set !== undefined && isAbsolute(set)) return set;
  if (process.platform === 'win32') return join(homedir(), 'AppData', 'Local');
  return process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : join(homedir(), '.local', 'share');
}

/** Removes what was kept for a run. It fails while another program holds the files, and can then be done again. */
export function removeKept(run: string): void {
  const place = workPlace(run);
  if (place === null) return;
  remove(place);
  // The removal is on the disk before the run is recorded as ended.
  if (existsSync(dirname(place))) persistNames(dirname(place));
}

/**
 * Writes through to the disk the names that lead to the place of a run, so a power loss does not take the place
 * with all it holds. `made` is the highest directory that had to be made for it.
 */
function persistWayTo(place: string, made: string | undefined): void {
  const data = dirname(dirname(dirname(place)));
  const top = made !== undefined && made.length <= data.length ? dirname(made) : data;
  for (let at = dirname(place); ; at = dirname(at)) {
    persistNames(at);
    if (at === top || at === dirname(at)) return;
  }
}

/** Removes a file or a directory with all it holds, also what is read-only or closed to its owner. */
function remove(path: string): void {
  const options = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 };
  try {
    rmSync(path, options);
  } catch {
    // Windows may refuse to remove a read-only file, and Linux and macOS what lies in a directory without access.
    giveAccess(path);
    rmSync(path, options);
  }
}

/**
 * Gives the owner the access to a directory and all it holds that removing it needs, as far as that can be done.
 * A process that still runs may put a link in the place of anything at any time, so nothing is changed by its path:
 * a file or directory is opened first, and only what was opened is changed.
 */
function giveAccess(path: string): void {
  if (process.platform === 'linux') giveAccessFrom(path);
  else giveAccessIn(path, '');
}

/** Linux: opens something without needing access to it. Node has no constant for it. */
const O_PATH = 0o10000000;

/**
 * Linux only: each directory is reached from the open one above it, so no link can lead the way elsewhere. Only
 * directories need access here, because Linux removes a file whatever its own permissions are.
 */
function giveAccessFrom(path: string): void {
  try {
    const file = openSync(path, O_PATH | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const opened = `/proc/self/fd/${file}`;
      chmodSync(opened, 0o700);
      for (const entry of readdirSync(opened, { withFileTypes: true })) if (entry.isDirectory()) giveAccessFrom(`${opened}/${entry.name}`);
    } finally {
      closeSync(file);
    }
  } catch {
    // Removing it then says what is wrong.
  }
}

/**
 * Windows and macOS cannot reach a path from an open directory in Node. What was opened is changed only when the way
 * to it is made of directories, the same before and after, and the path leads to it. A directory that macOS does not
 * let its owner read cannot be opened. It is left as it is, and removing it then fails.
 */
function giveAccessIn(top: string, path: string): void {
  try {
    const at = join(top, path);
    const way = path === '' ? '' : wayTo(top, dirname(path));
    const file = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let isDirectory: boolean;
    try {
      const opened = fstatSync(file, { bigint: true });
      const found = lstatSync(at, { bigint: true });
      if (found.isSymbolicLink() || found.ino !== opened.ino) return;
      if (path !== '' && wayTo(top, dirname(path)) !== way) return;
      isDirectory = opened.isDirectory();
      try {
        fchmodSync(file, 0o700);
      } catch {
        // Windows may not allow this for a directory. What it holds is still looked at.
      }
    } finally {
      closeSync(file);
    }
    if (!isDirectory) return;
    for (const name of readInside(top, path, () => readdirSync(at))) giveAccessIn(top, path === '' ? name : `${path}/${name}`);
  } catch {
    // Removing it then says what is wrong.
  }
}

/** Removes the directory of an attempt if it can. What another program holds is removed when the run ends. */
function discard(directory: string): void {
  try {
    remove(directory);
  } catch {
    // The run does not fail for it here.
  }
}

/** The attempt that holds the work of a run, or null when there is none that can be read. */
function recorded(place: string): Attempt | null {
  try {
    const { attempt, start } = JSON.parse(readFileSync(join(place, RECORD), 'utf8')) as Record<string, unknown>;
    if (typeof attempt !== 'string' || !attempt.startsWith(ATTEMPT) || basename(attempt) !== attempt) return null;
    if (typeof start !== 'string') return null;
    return { attempt, start };
  } catch {
    return null;
  }
}

function forget(place: string, attempt: string): void {
  if (recorded(place)?.attempt !== attempt) return;
  rmSync(join(place, RECORD), { force: true });
  persistNames(place);
}

/** Writes a file, or the names a directory holds, through to the disk. */
function persistPath(path: string, flags: 'r' | 'r+'): void {
  const file = openSync(path, flags);
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** Writes the names a directory holds through to the disk. */
function persistNames(directory: string): void {
  // Windows cannot be asked this of a directory. NTFS keeps the names in a journal, which it writes in order.
  if (process.platform !== 'win32') persistPath(directory, 'r');
}

/** Writes a directory and all it holds through to the disk, so it is still there after the computer stops. */
function persist(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) persist(path);
    // Windows writes a file out only for someone who may write to it.
    else if (entry.isFile()) persistPath(path, process.platform === 'win32' ? 'r+' : 'r');
  }
  persistNames(directory);
}

/**
 * Writes out the directory of an attempt: the files of the commit, with the unfinished changes of the attempt
 * before it. The record names the new directory only when it is complete and on the disk, and the old one is
 * removed only when the record is on the disk too, so an interruption at any point, also when the computer stops,
 * leaves one complete directory. `left` names the paths left out of what is given now, and not of earlier hand-overs.
 *
 * A process of the attempt before may still run and write into the old directory while it is read, and what it
 * writes then can be given back too. It is unfinished work of the same worker, and the same rules apply to it.
 */
function prepare(repository: string, start: string, place: string | null, root: string, directory: string, mayNot: (file: string) => boolean): { given: boolean; left: string[] } {
  exportCommit(repository, start, root, directory);
  let unfinished = { given: false, left: [] as string[] };
  if (place === null) return unfinished;
  const last = recorded(place);
  // Something that cannot be read as a record may also not let itself be replaced by one.
  if (last === null) remove(join(place, RECORD));
  else if (last.start === start) {
    try {
      unfinished = giveBack(repository, start, join(place, last.attempt, 'work'), directory, mayNot);
    } catch {
      // Work that cannot be read is not continued, and nothing of it stays in the new directory.
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      exportCommit(repository, start, root, directory);
    }
  }
  const record: Attempt = { attempt: basename(root), start };
  persist(root);
  persistNames(place);
  writeFileSync(join(place, `${RECORD}.new`), JSON.stringify(record), { flush: true });
  // Windows may refuse to replace a read-only file.
  giveAccess(join(place, RECORD));
  renameSync(join(place, `${RECORD}.new`), join(place, RECORD));
  persistNames(place);
  for (const name of readdirSync(place)) if (name.startsWith(ATTEMPT) && name !== record.attempt) discard(join(place, name));
  return unfinished;
}

type Contents = { files: Set<string>; links: Set<string>; directories: Set<string>; repositories: Set<string>; others: Set<string> };

/** Says whether a name is the one that makes a directory a repository. Git reads it in any capitals. */
const isGit = (name: string): boolean => name.toLowerCase() === '.git';

/**
 * What a directory holds, by path from it. A link is named and never followed. A directory with a `.git` in it is a
 * repository, whatever that is and leads to. In the directory itself, the `.git` alone is named as the repository.
 */
function contentsOf(directory: string, prefix = '', found: Contents = { files: new Set(), links: new Set(), directories: new Set(), repositories: new Set(), others: new Set() }): Contents {
  // What was a directory when the one above it was read may be a link by now.
  const entries = readInside(directory, prefix, () => readdirSync(join(directory, prefix), { withFileTypes: true }));
  if (prefix !== '') {
    if (entries.some((entry) => isGit(entry.name))) {
      found.repositories.add(prefix);
      return found;
    }
    found.directories.add(prefix);
  }
  for (const entry of entries) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (isGit(entry.name)) found.repositories.add(path);
    else if (entry.isSymbolicLink()) found.links.add(path);
    else if (entry.isFile()) found.files.add(path);
    else if (entry.isDirectory()) contentsOf(directory, path, found);
    else found.others.add(path);
  }
  return found;
}

/** Which directories lead from a directory to a path in it, both included. It fails when one is a link or missing. */
function wayTo(directory: string, path: string): string {
  let way = directory;
  return ['', ...path.split('/')].map((part) => {
    way = join(way, part);
    const found = lstatSync(way, { bigint: true });
    if (!found.isDirectory()) throw new Error(`The way to ${path} is not made of directories`);
    return `${found.dev}:${found.ino}`;
  }).join('/');
}

/**
 * Reads something in the directory at `path` without going through a link. A process of an earlier attempt may
 * replace a directory at any time, so the way is looked at just before, and what was read counts only when the way
 * is the same afterwards. Node cannot read the names in a directory it has opened, which would leave no moment between.
 */
function readInside<T>(directory: string, path: string, read: () => T): T {
  const before = wayTo(directory, path);
  const found = read();
  if (wayTo(directory, path) !== before) throw new Error(`${path} was replaced while it was read`);
  return found;
}

/** Says whether a path, or a directory it lies in, is among some paths. */
function within(path: string, paths: { has(path: string): boolean }): boolean {
  const parts = path.split('/');
  return parts.some((_, index) => paths.has(parts.slice(0, index + 1).join('/')));
}

/**
 * Gives the unfinished changes in `old` to `directory`, which holds the files of the commit. What a worker may
 * not change stays as the commit has it and is named under `left`. `given` says whether anything was changed.
 */
function giveBack(repository: string, start: string, old: string, directory: string, mayNot: (file: string) => boolean): { given: boolean; left: string[] } {
  const found = contentsOf(old);
  const held = linksAt(repository, start);
  const left = new Set<string>();
  let given = false;
  /** Says whether a file that stays as the commit has it was altered. One that cannot be read was. */
  const altered = (path: string): boolean => {
    try {
      return !holds(readOwn(old, path), join(directory, path));
    } catch {
      return true;
    }
  };

  // The links and the repositories of the commit are never touched. One the worker altered is named.
  for (const [path, mode] of held) {
    const now = lstatSync(join(directory, path), { throwIfNoEntry: false });
    let same: boolean;
    if (mode === GITLINK) {
      const empty = found.directories.has(path) && readInside(old, path, () => readdirSync(join(old, path))).length === 0;
      same = empty || (now === undefined && !found.files.has(path) && !found.links.has(path) && !found.directories.has(path) && !found.repositories.has(path));
    } else if (now?.isSymbolicLink() === true) {
      same = found.links.has(path) && readInside(old, dirname(path), () => readlinkSync(join(old, path))) === readlinkSync(join(directory, path));
    } else {
      // A system without symbolic links has a file that names the target.
      same = found.files.has(path) && !altered(path);
    }
    if (!same) left.add(path);
  }

  // What the commit has at and under these paths stays. Some file systems read other capitals and small letters as
  // the same path, so a new link, a new repository and an altered one are looked for in any of them.
  const anyCapitals = new Set([...left, ...[...held].filter(([, mode]) => mode === GITLINK).map(([path]) => path)].map((path) => path.toLowerCase()));
  for (const path of [...found.links, ...found.repositories]) {
    if (within(path, held)) continue;
    anyCapitals.add(path.toLowerCase());
    left.add(path);
  }
  const stays = (path: string): boolean => {
    if (within(path, held)) return true;
    if (!within(path.toLowerCase(), anyCapitals)) return false;
    left.add(path);
    return true;
  };

  // Removals come first: a file may have made way for a directory, or have a new name in other capitals.
  const tracked = git(repository, ['ls-tree', '-r', '-z', '--name-only', start]).split('\0').filter(Boolean);
  for (const path of tracked) {
    if (found.files.has(path) || stays(path)) continue;
    if (mayNot(path)) {
      left.add(path);
      continue;
    }
    rmSync(join(directory, path), { force: true });
    removeEmpty(directory, dirname(path));
    given = true;
  }

  for (const path of found.files) {
    if (stays(path)) continue;
    if (mayNot(path)) {
      // It stays as the commit has it, whatever it holds. It is read only to tell the worker whether it was altered.
      if (altered(path)) left.add(path);
      continue;
    }
    // Read once: what is compared is what is written.
    const file = readOwn(old, path);
    if (holds(file, join(directory, path))) continue;
    if (!makeRoom(directory, path)) {
      left.add(path);
      continue;
    }
    writeFileSync(join(directory, path), file.bytes);
    // The worker goes on with the file, and Windows writes out only a file that may be written to.
    chmodSync(join(directory, path), (file.mode & 0o777) | 0o600);
    given = true;
  }
  return { given, left: [...left].sort() };
}

type FileRead = { bytes: Buffer; mode: number };

/**
 * Reads a file of unfinished work without following a link: after the file is opened, the way to it must be
 * directories and the path must still lead to it. This does not show whether the file was written to while it was
 * read.
 */
function readOwn(directory: string, path: string): FileRead {
  const at = join(directory, path);
  // A system that lacks one of the flags has no constant for it. A pipe put in the place of a file must not block.
  const file = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(file, { bigint: true });
    wayTo(directory, dirname(path));
    const found = lstatSync(at, { bigint: true });
    if (!found.isFile() || found.ino !== opened.ino) throw new Error(`${path} changed while it was read`);
    return { bytes: readFileSync(file), mode: Number(opened.mode) };
  } finally {
    closeSync(file);
  }
}

/** Says whether a path is a file with these bytes that may be run alike. It may be something else, or missing. */
function holds(file: FileRead, path: string): boolean {
  let found: Stats | undefined;
  try {
    found = lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    // Linux and macOS say this, and not that the path is missing, when a directory it would lie in is a file.
    if ((error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error;
  }
  return found?.isFile() === true && (found.mode & 0o111) === (file.mode & 0o111) && file.bytes.equals(readFileSync(path));
}

/** Makes the directories a file needs, without going through a link. False when something else is in the way. */
function makeRoom(directory: string, path: string): boolean {
  let at = directory;
  const parts = path.split('/');
  for (const part of parts.slice(0, -1)) {
    at = join(at, part);
    const found = lstatSync(at, { throwIfNoEntry: false });
    if (found === undefined) mkdirSync(at);
    else if (!found.isDirectory()) return false;
  }
  const found = lstatSync(join(at, parts.at(-1) ?? ''), { throwIfNoEntry: false });
  return found === undefined || found.isFile();
}

/** Removes a directory and those above it, as far as they are empty. */
function removeEmpty(directory: string, path: string): void {
  for (let at = path; at !== '.'; at = dirname(at)) {
    try {
      rmdirSync(join(directory, at));
    } catch {
      return;
    }
  }
}

/** The list in an answer that names the files to be removed. */
const REMOVE = {
  type: 'array',
  items: { type: 'string' },
  description: 'The paths, from the root of the files, of the files that shall be removed. The runtime removes them when you are done. Empty when there is none.',
};

/** The form of an answer as the worker is given it: without the fields the runtime fills in, and with the list of files to be removed. */
function answerForm(form: Record<string, unknown> | null): Record<string, unknown> {
  const filled = ['commit', 'files'];
  const given = form ?? { type: 'object' };
  const properties = typeof given.properties === 'object' && given.properties !== null ? (given.properties as Record<string, unknown>) : {};
  const required = Array.isArray(given.required) ? given.required : [];
  return {
    ...given,
    properties: { ...Object.fromEntries(Object.entries(properties).filter(([name]) => !filled.includes(name))), remove: REMOVE },
    required: [...required.filter((name) => !filled.includes(name)), 'remove'],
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
