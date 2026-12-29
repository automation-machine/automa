// The processes of an attempt that lets a worker write. A harness runs as a
// process of its own and can outlive the runtime that started it. The runtime
// therefore records the process beside the files it was given, and the next
// attempt ends it and what it started before those files are read. When it
// cannot be established that they have ended, the files are not read at all.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

/** The file in the directory of an attempt that names the process of its harness. */
const FILE = 'process.json';
/** The environment variable that marks the processes of an attempt. A process gives its environment to those it starts. */
const MARK = 'AUTOMA_ATTEMPT';
/** How long the processes of an earlier attempt may take to end, and to be looked for. */
const LIMIT_MS = 15_000;
/** How far the clock of a process may be from the clock of the runtime, on Windows. */
const SLACK_MS = 100;

/**
 * The system a process belongs to. A process does not outlive the start of the computer, and one in another
 * container cannot be seen.
 */
const system = z.strictObject({ boot: z.string().min(1), space: z.string() });

/** A process as it was started: between which two times and, except on Windows, what the system says of its start. */
const recordedProcess = z.strictObject({
  mark: z.string().min(1),
  before: z.number(),
  after: z.number(),
  pid: z.int().min(2),
  start: z.string().nullable(),
  system: system.nullable(),
});
type RecordedProcess = z.infer<typeof recordedProcess>;

/**
 * Records that a process is about to be started for the attempt in `root`. The process is given `env`, and
 * `started` is called with its identifier. A record that was never completed says that a process may run that is
 * not known.
 */
export function recordProcess(root: string): { env: Record<string, string>; started(pid: number | undefined): void } {
  const mark = randomUUID();
  const before = Date.now();
  writeRecord(root, { mark });
  return {
    env: { [MARK]: mark },
    started(pid) {
      if (pid === undefined) return;
      const after = Date.now();
      try {
        const windows = process.platform === 'win32';
        const start = windows ? null : (running(mark).find((each) => each.pid === pid)?.start ?? null);
        writeRecord(root, { mark, before, after, pid, start, system: windows ? null : systemNow() });
      } catch {
        // The worker can do its work all the same. If it is interrupted, its work is not continued.
      }
    },
  };
}

function writeRecord(root: string, record: unknown): void {
  writeFileSync(join(root, `${FILE}.new`), JSON.stringify(record), { flush: true });
  renameSync(join(root, `${FILE}.new`), join(root, FILE));
}

/** Says whether a process was started for the attempt in a directory. A harness that is a function starts none. */
export function startedProcess(root: string): boolean {
  return lstatSync(join(root, FILE), { throwIfNoEntry: false }) !== undefined;
}

/**
 * Ends the process that was started for the attempt in a directory, and those it started. False when it cannot be
 * established that they have ended. A process that is not known to be one of them is never stopped.
 */
export async function endProcesses(root: string): Promise<boolean> {
  try {
    const record = recordedProcess.parse(JSON.parse(readFileSync(join(root, FILE), 'utf8')));
    return process.platform === 'win32' ? await endOnWindows(record) : await endOnPosix(record);
  } catch {
    return false;
  }
}

/** Stops a program with everything it started. A program that is stopped alone leaves its children running. */
export function stopTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true });
    return;
  }
  try {
    // The program leads a process group of its own.
    process.kill(-pid, 'SIGKILL');
  } catch {
    // It ended in the meantime.
  }
}

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // It ended in the meantime, or may not be stopped. The next look tells which.
  }
}

// --- Linux and macOS ---

type Running = { pid: number; group: number; start: string; marked: boolean };

async function endOnPosix(record: RecordedProcess): Promise<boolean> {
  const now = systemNow();
  if (record.system === null) return false;
  if (record.system.boot !== now.boot) return true;
  if (record.system.space !== now.space) return false;

  const until = performance.now() + LIMIT_MS;
  // The group is known by a process in it that has the mark, or by its leader. Its number may belong to others by now.
  let own = false;
  for (let quiet = 0; ; ) {
    const all = running(record.mark);
    const inGroup = all.filter(({ group }) => group === record.pid);
    own ||= inGroup.some(({ pid, start, marked }) => marked || (pid === record.pid && start === record.start));
    const found = all.filter(({ marked, group }) => marked || (own && group === record.pid));
    // Seen twice, because a process can start another while the list is made.
    quiet = found.length === 0 && inGroup.length === 0 ? quiet + 1 : 0;
    if (quiet === 2) return true;
    for (const { pid } of found) kill(pid);
    if (performance.now() >= until) return false;
    await sleep(50);
  }
}

/** The processes that run now. One that has ended and was not yet collected by its parent is not among them. */
function running(mark: string): Running[] {
  const found = process.platform === 'linux' ? fromProc(mark) : process.platform === 'darwin' ? fromPs(mark) : [];
  if (!found.some(({ pid }) => pid === process.pid)) throw new Error('The processes of this system cannot be listed');
  return found;
}

function fromProc(mark: string): Running[] {
  const found: Running[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    let stat: string;
    try {
      stat = readFileSync(`/proc/${name}/stat`, 'latin1');
    } catch {
      continue;
    }
    // The name of the program is in parentheses and may hold anything. After it come the state, the parent and the group.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z' || fields[0] === 'X') continue;
    let marked = false;
    try {
      marked = readFileSync(`/proc/${name}/environ`, 'latin1').split('\0').includes(`${MARK}=${mark}`);
    } catch {
      // The environment of another user's process cannot be read.
    }
    found.push({ pid: Number(name), group: Number(fields[2]), start: fields[19] ?? '', marked });
  }
  return found;
}

function fromPs(mark: string): Running[] {
  const out = execFileSync('ps', ['-A', '-E', '-ww', '-o', 'pid=,pgid=,stat=,lstart=,command='], {
    encoding: 'latin1',
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: LIMIT_MS,
  });
  const found: (Running & { ended: boolean })[] = [];
  for (const line of out.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+\d+:\d+:\d+\s+\d{4})(?:\s|$)/.exec(line);
    const marked = line.includes(`${MARK}=${mark}`);
    if (match !== null) {
      found.push({ pid: Number(match[1]), group: Number(match[2]), ended: match[3]?.startsWith('Z') === true, start: match[4] ?? '', marked });
      continue;
    }
    // A value in the environment can hold a line feed, and the line then goes on.
    const last = found.at(-1);
    if (last !== undefined && marked) last.marked = true;
  }
  return found.filter(({ ended }) => !ended);
}

function systemNow(): z.infer<typeof system> {
  if (process.platform === 'linux') {
    return { boot: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), space: readlinkSync('/proc/self/ns/pid') };
  }
  return { boot: execFileSync('sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), space: '' };
}

// --- Windows ---

type OnWindows = { pid: number; parent: number; created: number };

async function endOnWindows(record: RecordedProcess): Promise<boolean> {
  const until = performance.now() + LIMIT_MS;
  // The processes of the attempt, with the time each was created. Those that have ended stay, to find their children.
  const own = new Map<number, number>();
  for (;;) {
    const all = onWindows();
    const holder = all.find(({ pid }) => pid === record.pid);
    if (holder !== undefined && holder.created >= record.before - SLACK_MS && holder.created <= record.after + SLACK_MS) own.set(holder.pid, holder.created);
    // A child of a process that ended before it was seen here. It names a parent whose number others may have had since,
    // so it is not known whose it is.
    const unknown =
      !own.has(record.pid) &&
      all.some(({ parent, created }) => parent === record.pid && created >= record.before - SLACK_MS && created < (holder?.created ?? Infinity));
    for (let size = -1; size !== own.size; ) {
      size = own.size;
      for (const { pid, parent, created } of all) {
        const since = own.get(parent);
        if (since !== undefined && created >= since && !own.has(pid)) own.set(pid, created);
      }
    }
    const found = all.filter(({ pid, created }) => own.get(pid) === created);
    if (found.length === 0 && !unknown) return true;
    for (const { pid } of found) kill(pid);
    if (performance.now() >= until) return false;
    await sleep(50);
  }
}

function onWindows(): OnWindows[] {
  const list = "Get-CimInstance Win32_Process | Where-Object { $_.CreationDate } | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }";
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', list], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: LIMIT_MS,
    windowsHide: true,
  });
  const found = [...out.matchAll(/^(\d+) (\d+) (\d+)\r?$/gm)].map(([, pid, parent, created]) => ({ pid: Number(pid), parent: Number(parent), created: Number(created) }));
  if (!found.some(({ pid }) => pid === process.pid)) throw new Error('The processes of this system cannot be listed');
  return found;
}
