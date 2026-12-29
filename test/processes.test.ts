// Which processes the runtime takes for those of an earlier attempt. The number
// of a process is given to another when it has ended, which a test cannot bring
// about, so the lists of the system are made up here. The tests of the worker
// that writes end real processes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { endOnPosix, endOnWindows } from '../src/runtime/processes.ts';
import type { OnWindows, Running } from '../src/runtime/processes.ts';

const LIMIT_MS = 200;

/** Gives the lists one after the other, and the last one from then on. */
function inTurn<T>(lists: T[]): () => T {
  let next = 0;
  return () => lists[Math.min(next++, lists.length - 1)] as T;
}

// --- Linux and macOS ---

async function onPosix(lists: Running[][], boot = 'boot-1') {
  const stopped: string[] = [];
  const next = inTurn(lists);
  let last: Running[] = [];
  const host = {
    system: () => ({ boot, space: '' }),
    list: () => (last = next()),
    stop: (pid: number) => void stopped.push(`${pid} ${last.find((each) => each.pid === pid)?.start}`),
  };
  const ended = await endOnPosix({ mark: 'm', pid: 100, start: 'a', system: { boot: 'boot-1', space: '' } }, host, LIMIT_MS);
  return { ended, stopped };
}

const member = (pid: number, start: string, marked = false): Running => ({ pid, group: 100, start, marked });

test('WRITE-017: a group that got the number of the earlier process is not stopped, on Linux and macOS', async () => {
  const others = [member(100, 'x'), member(108, 'y')];

  assert.deepEqual(await onPosix([[member(100, 'a'), member(104, 'b')], others]), { ended: true, stopped: ['100 a', '104 b'] });
  assert.deepEqual(await onPosix([others]), { ended: true, stopped: [] });
  // Without its leader, it is not known whose the group is. It is left alone, and the work is not continued.
  assert.deepEqual(await onPosix([[member(100, 'a')], [member(108, 'y')]]), { ended: false, stopped: ['100 a'] });
});

test('WRITE-017: what the earlier process started is stopped until it has ended, also without its leader, on Linux and macOS', async () => {
  const known = await onPosix([[member(100, 'a'), member(104, 'b')], [member(104, 'b')], []]);
  assert.deepEqual(known, { ended: true, stopped: ['100 a', '104 b', '104 b'] });

  const marked = await onPosix([[member(108, 'c', true), member(112, 'd')], []]);
  assert.deepEqual(marked, { ended: true, stopped: ['108 c', '112 d'] });
});

// --- Windows ---

const WINDOWS: OnWindows = { pid: 4, parent: 0, created: 1 };
const child = (pid: number, parent: number, created: number): OnWindows => ({ pid, parent, created });

/** `ended` says when the processes that are stopped end, or is null when that is not learned. */
async function windows(lists: { at: number; all: OnWindows[] }[], ended: number | null, system = WINDOWS) {
  const stopped: string[] = [];
  const next = inTurn(lists);
  const host = {
    list: () => {
      const { at, all } = next();
      return { at, all: [system, ...all] };
    },
    stop: (found: OnWindows[]) => {
      stopped.push(...found.map(({ pid, created }) => `${pid} ${created}`));
      return ended === null ? [] : found.map(({ pid, created }) => ({ pid, created, ended }));
    },
  };
  const done = await endOnWindows({ mark: 'm', pid: 100, start: '1000', system: { boot: '1', space: '' } }, host, LIMIT_MS);
  return { ended: done, stopped };
}

test('WRITE-017: a process that got the number of an earlier one is not stopped, nor what it started, on Windows', async () => {
  const before = { at: 2000, all: [child(100, 8, 1000), child(104, 100, 1500)] };
  const after = { at: 3000, all: [child(100, 8, 2200), child(108, 100, 2300), child(112, 104, 2400)] };

  assert.deepEqual(await windows([before, after], 2100), { ended: true, stopped: ['100 1000', '104 1500'] });
  assert.deepEqual(await windows([{ at: 3000, all: [child(100, 8, 2200), child(108, 100, 2300)] }], 2100), { ended: true, stopped: [] });
});

test('WRITE-017: a process that may or may not come from the earlier one is not stopped, and the work is not continued, on Windows', async () => {
  const before = { at: 2000, all: [child(100, 8, 1000)] };
  const after = { at: 3000, all: [child(108, 100, 2300)] };

  assert.deepEqual(await windows([before, after], null), { ended: false, stopped: ['100 1000'] });
  assert.deepEqual(await windows([after], null), { ended: false, stopped: [] });
});

test('WRITE-017: what the earlier process started just before it was stopped is stopped too, on Windows', async () => {
  const before = { at: 2000, all: [child(100, 8, 1000)] };
  const after = { at: 2200, all: [child(104, 100, 2050)] };

  assert.deepEqual(await windows([before, after, { at: 2300, all: [] }], 2100), { ended: true, stopped: ['100 1000', '104 2050'] });
});

// --- A restart ---

test('WRITE-011: after the computer was started again, no process is taken for one of the earlier attempt', async () => {
  const all = [child(100, 8, 1000), child(108, 100, 5000)];

  assert.deepEqual(await windows([{ at: 6000, all }], null, { ...WINDOWS, created: 900 }), { ended: true, stopped: [] });
  assert.deepEqual(await onPosix([[member(100, 'a'), member(108, 'y')]], 'boot-2'), { ended: true, stopped: [] });
});
