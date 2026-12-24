// The log of a run: an append-only file with one JSON object on each line.
// The format is described in docs/formats/run-log.md.
import { closeSync, existsSync, fstatSync, fsyncSync, openSync, readFileSync, statSync, truncateSync, writeSync } from 'node:fs';

/** The version of the log format this code reads and writes. */
export const LOG_FORMAT = 1;

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** One recorded input to a run. */
export type FlowEvent = { type: string; [key: string]: unknown };

/** One line of a log: an event, its place in the order and when it was recorded. */
export type LogEntry = { seq: number; at: string; event: FlowEvent };

export type Log = {
  /** The entries recorded so far, in order. */
  entries(): readonly LogEntry[];
  /** Records an event durably and returns its entry. */
  append(event: FlowEvent): LogEntry;
};

export class LogError extends Error {
  override name = 'LogError';
}

/**
 * Reads a log file. A final line without a line ending was interrupted while
 * it was written and was never recorded; `incomplete` is its length in bytes.
 * Anything else that is not a valid entry in the right order is an error.
 */
export function readLog(file: string): { entries: LogEntry[]; incomplete: number } {
  if (!existsSync(file)) return { entries: [], incomplete: 0 };
  return parseLog(readFileSync(file), file);
}

/** Reads the content of a log file. `name` says where it came from, for the errors. */
export function parseLog(content: Buffer | string, name: string): { entries: LogEntry[]; incomplete: number } {
  const bytes = Buffer.from(content);
  const end = bytes.lastIndexOf(0x0a) + 1;
  const lines = bytes.subarray(0, end).toString('utf8').split('\n').slice(0, -1);
  const entries = lines.map((line, index) => parseEntry(name, line, index));
  return { entries, incomplete: bytes.length - end };
}

/**
 * Opens a log for one writer. An interrupted final line is removed, so the
 * next entry starts on a line of its own. The writer refuses to append when
 * the file is not as it left it, which is how a second writer is found.
 */
export function openLog(file: string, options: { now?: () => Date } = {}): Log {
  const now = options.now ?? (() => new Date());
  const { entries, incomplete } = readLog(file);
  if (incomplete > 0) truncateSync(file, readFileSync(file).length - incomplete);
  let size = existsSync(file) ? statSync(file).size : 0;

  return {
    entries: () => entries,
    append(event) {
      const entry: LogEntry = { seq: entries.length, at: now().toISOString(), event };
      const line = JSON.stringify(entry);
      if (!sameJson(JSON.parse(line), entry)) {
        throw new LogError(`Event "${event.type}" holds a value that JSON cannot record`);
      }
      const handle = openSync(file, 'a');
      try {
        if (fstatSync(handle).size !== size) throw new LogError(`${file} was changed by another writer`);
        size += writeSync(handle, line + '\n');
        fsyncSync(handle);
      } finally {
        closeSync(handle);
      }
      entries.push(entry);
      return entry;
    },
  };
}

function parseEntry(file: string, line: string, index: number): LogEntry {
  const where = `${file}, line ${index + 1}`;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    throw new LogError(`${where}: not valid JSON`);
  }
  const { seq, at, event, ...rest } = isRecord(value) ? value : {};
  const known = typeof at === 'string' && TIME.test(at) && isRecord(event) && typeof event.type === 'string' && event.type !== '';
  if (!known || Object.keys(rest).length > 0) {
    throw new LogError(`${where}: not a log entry`);
  }
  if (seq !== index) {
    throw new LogError(`${where}: expected seq ${index}, found ${String(seq)}`);
  }
  return { seq, at: at as string, event: event as FlowEvent };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => sameJson(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => key in b && sameJson(a[key], b[key]));
  }
  return false;
}
