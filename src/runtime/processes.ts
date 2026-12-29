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

/**
 * The system a process belongs to. A process does not outlive the start of the computer, and one in another
 * container cannot be seen.
 */
const system = z.strictObject({ boot: z.string().min(1), space: z.string() });
type System = z.infer<typeof system>;

/** A process as it was started. Its number can be given to another process later, and `start` tells the two apart. */
const recordedProcess = z.strictObject({
  mark: z.string().min(1),
  pid: z.int().min(2),
  start: z.string().nullable(),
  system,
});
export type RecordedProcess = z.infer<typeof recordedProcess>;

/**
 * Records that a process is about to be started for the attempt in `root`. The process is given `env`, and
 * `started` is called with its identifier. A record that was never completed says that a process may run that is
 * not known.
 */
export function recordProcess(root: string): { env: Record<string, string>; started(pid: number | undefined): void } {
  const mark = randomUUID();
  writeRecord(root, { mark });
  return {
    env: { [MARK]: mark },
    started(pid) {
      if (pid === undefined) return;
      try {
        let start: string | null;
        let now: System;
        if (process.platform === 'win32') {
          const { all } = onWindows();
          const created = all.find((each) => each.pid === pid)?.created;
          if (created === undefined) return;
          start = String(created);
          now = systemOnWindows(all);
        } else {
          start = running(mark).find((each) => each.pid === pid)?.start ?? null;
          now = systemNow();
        }
        writeRecord(root, { mark, pid, start, system: now } satisfies RecordedProcess);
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

export type Running = { pid: number; group: number; start: string; marked: boolean };

/** What ending processes needs of Linux or macOS. */
export type PosixHost = { system(): System; list(mark: string): Running[]; stop(pid: number): void };

export async function endOnPosix(record: RecordedProcess, host: PosixHost = { system: systemNow, list: running, stop: kill }, limitMs = LIMIT_MS): Promise<boolean> {
  const now = host.system();
  if (record.system.boot !== now.boot) return true;
  if (record.system.space !== now.space) return false;

  const until = performance.now() + limitMs;
  // The processes that were seen in the group of the attempt. The number of a group is not given to another while one
  // of them is in it, but it can be when they have all ended. Each look therefore settles anew whose the group is.
  const members = new Set<string>();
  const key = ({ pid, start }: Running) => `${pid} ${start}`;
  for (let quiet = 0; ; ) {
    const all = host.list(record.mark);
    const inGroup = all.filter(({ group }) => group === record.pid);
    const holder = all.find(({ pid }) => pid === record.pid);
    // The number of the leader is given to another process only when the whole group has ended.
    const others = holder !== undefined && !holder.marked && record.start !== null && holder.start !== record.start;
    const own = !others && inGroup.some((each) => each.marked || members.has(key(each)) || (each.pid === record.pid && each.start === record.start));
    if (own) for (const each of inGroup) members.add(key(each));
    const unknown = !own && !others && inGroup.length > 0;
    const found = all.filter(({ marked, group }) => marked || (own && group === record.pid));
    // Seen twice, because a process can start another while the list is made.
    quiet = found.length === 0 && !unknown ? quiet + 1 : 0;
    if (quiet === 2) return true;
    for (const { pid } of found) host.stop(pid);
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

function systemNow(): System {
  if (process.platform === 'linux') {
    return { boot: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(), space: readlinkSync('/proc/self/ns/pid') };
  }
  return { boot: execFileSync('sysctl', ['-n', 'kern.bootsessionuuid'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), space: '' };
}

// --- Windows ---

/** A process, with the time it was created in milliseconds. Its number and that time together name it. */
export type OnWindows = { pid: number; parent: number; created: number };
/** The processes that run, and a time shortly before they were looked up. */
export type Listed = { at: number; all: OnWindows[] };

/** What ending processes needs of Windows. `stop` returns those it stopped, with the time each ended. */
export type WindowsHost = { list(): Listed; stop(found: OnWindows[]): { pid: number; created: number; ended: number }[] };

/** The process of the system itself. It is created when Windows starts, and lives as long as Windows runs. */
const SYSTEM_PID = 4;

function systemOnWindows(all: OnWindows[]): System {
  const created = all.find(({ pid }) => pid === SYSTEM_PID)?.created;
  if (created === undefined) throw new Error('It cannot be told when this system was started');
  return { boot: String(created), space: '' };
}

export async function endOnWindows(record: RecordedProcess, host: WindowsHost = { list: onWindows, stop: stopOnWindows }, limitMs = LIMIT_MS): Promise<boolean> {
  if (record.start === null) return false;
  const until = performance.now() + limitMs;
  const key = ({ pid, created }: { pid: number; created: number }) => `${pid} ${created}`;
  // The processes of the attempt. Those that have ended stay, to find their children. A child names its parent by
  // number only, and the number can be another's when the parent has ended. `last` is the latest time the parent is
  // known to have run, and `ended` says that it ended then.
  const start = Number(record.start);
  const first = { pid: record.pid, created: start, last: start, ended: false };
  const own = new Map([[key(first), first]]);
  for (;;) {
    const { at, all } = host.list();
    if (systemOnWindows(all).boot !== record.system.boot) return true;
    const holders = new Map(all.map((each) => [each.pid, each]));
    const runs = (each: { pid: number; created: number }) => holders.get(each.pid)?.created === each.created;
    for (const each of own.values()) if (runs(each)) each.last = Math.max(each.last, at);

    for (let size = -1; size !== own.size; ) {
      size = own.size;
      for (const each of all) {
        if (own.has(key(each))) continue;
        const known = [...own.values()].some((parent) => parent.pid === each.parent && each.created >= parent.created && (runs(parent) || each.created <= parent.last));
        if (known) own.set(key(each), { pid: each.pid, created: each.created, last: Math.max(each.created, at), ended: false });
      }
    }
    // A process that was created after its parent was last seen, and before the number of the parent is known to be
    // another's. It may be a child of the attempt or of a process that had the number since.
    const unknown = all.some(
      (each) =>
        !own.has(key(each)) &&
        [...own.values()].some((parent) => parent.pid === each.parent && !parent.ended && !runs(parent) && each.created > parent.last && each.created < (holders.get(parent.pid)?.created ?? Infinity)),
    );
    const found = all.filter((each) => own.has(key(each)));
    if (found.length === 0 && !unknown) return true;
    if (found.length > 0) {
      for (const stopped of host.stop(found)) {
        const each = own.get(key(stopped));
        if (each !== undefined) Object.assign(each, { last: stopped.ended, ended: true });
      }
    }
    if (performance.now() >= until) return false;
    await sleep(50);
  }
}

/** Runs a script of Windows PowerShell and returns what it wrote. */
function powershell(script: string): string {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: LIMIT_MS,
    windowsHide: true,
  });
}

/**
 * Stops processes. Each is opened first, which keeps its number from being given to another, and is stopped only
 * when it is the one that was created at that time. Two ways of asking may round that time differently.
 */
function stopOnWindows(found: OnWindows[]): { pid: number; created: number; ended: number }[] {
  const script = [
    `foreach ($each in '${found.map(({ pid, created }) => `${pid}:${created}`).join(' ')}'.Split(' ')) {`,
    "  $number, $created = $each.Split(':')",
    '  try {',
    '    $process = [System.Diagnostics.Process]::GetProcessById([int]$number)',
    '    $null = $process.Handle',
    '    $since = ([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds()',
    '    if ([Math]::Abs($since - [long]$created) -le 1) {',
    '      $process.Kill()',
    "      if ($process.WaitForExit(2000)) { '{0} {1} {2}' -f $number, $created, ([DateTimeOffset]$process.ExitTime).ToUnixTimeMilliseconds() }",
    '    }',
    '  } catch { }',
    '}',
    // A process that could not be stopped is seen in the next look, and is no fault of the script.
    'exit 0',
  ].join('\n');
  return [...powershell(script).matchAll(/^(\d+) (\d+) (\d+)\r?$/gm)].map(([, pid, created, ended]) => ({ pid: Number(pid), created: Number(created), ended: Number(ended) }));
}

function onWindows(): Listed {
  const at = Date.now();
  const list = "Get-CimInstance Win32_Process | Where-Object { $_.CreationDate } | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }";
  const all = [...powershell(list).matchAll(/^(\d+) (\d+) (\d+)\r?$/gm)].map(([, pid, parent, created]) => ({ pid: Number(pid), parent: Number(parent), created: Number(created) }));
  if (!all.some(({ pid }) => pid === process.pid)) throw new Error('The processes of this system cannot be listed');
  return { at, all };
}
