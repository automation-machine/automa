// Controlled faults: whether the tests a change creates or alters can fail when
// the behavior is wrong. The runtime finds those tests in the two commits, puts
// one small fault at a time into the code the change touched, in a checkout of
// its own, and records which fault made which test fail on an assertion. No
// agent takes part, and no other test is run. docs/change-flow.md gives the
// design.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { limitAwake } from '../kernel/limit.ts';
import type { Performer } from '../kernel/runner.ts';
import { runCommand, runTests, within } from './checks.ts';
import { COMMIT_HASH, git } from './git.ts';
import { report } from './report.ts';
import type { ReadTest } from './report.ts';
import { matchesPath, RUNS_DIRECTORY } from './runs.ts';
import { isCode, lineAt, placesOf, testsOf, withoutTypes } from './source.ts';

const atLeastOne = z.int().min(1);

/** The setting of the change flow that turns controlled faults on. */
export const faultsSetting = z.strictObject({
  run: z
    .string()
    .min(1)
    .describe('The command line that runs one test and writes the test report a check of the policy names. The environment variables AUTOMA_TEST_FILE and AUTOMA_TEST_NAME give the file of the test and its name, with the names of the groups around it before it and a space between them.'),
  prepare: z.string().min(1).describe('A command line that prepares the checkout before the first test, such as one that installs the dependencies.').optional(),
  files: z.array(z.string().min(1)).min(1).describe('The files that may be given faults, as glob patterns. Tests and the test basis are never given one.'),
  runTimeoutMs: atLeastOne.describe('How long one run of a test may take, in milliseconds.'),
  timeoutMs: atLeastOne.describe('How long the whole step may take, in milliseconds.'),
  faultsPerTest: atLeastOne.describe('How many faults are tried on one test at most.'),
});

/** A fault as it is recorded: where it is, and the lines it is on before and after it is made. */
const faultFields = {
  file: z.string(),
  line: z.int().min(1),
  column: z.int().min(1),
  before: z.string(),
  after: z.string(),
};

export type RecordedFault = z.infer<z.ZodObject<typeof faultFields>>;
export type PossibleFault = RecordedFault & { start: number; end: number; replacement: string };

/** How a run of a test with a fault ended. Only `assertion` shows the test. */
const ENDED = ['assertion', 'passed', 'error', 'timeout', 'no-report', 'no-result'] as const;

export const REASONS = {
  'no-fault': 'it exercises no place that can be given a fault',
  limit: 'a limit of the policy was reached before every fault was tried',
  'no-verdict': 'no fault left it passing and none made an assertion fail',
  'fails-alone': 'it did not pass alone without a fault',
  'computed-name': 'its name is computed, so it cannot be run alone',
  'not-prepared': 'the checkout could not be prepared, or a file in it could not be given a fault',
} as const;

type Reason = keyof typeof REASONS;

const triedTest = z.strictObject({
  file: z.string(),
  line: z.int().min(1),
  /** The names of the groups around the test and its own, with " > " between them. */
  name: z.string(),
  outcome: z.enum(['shown', 'survived', 'not decided']),
  /** Why it was not decided. */
  reason: z.enum(['no-fault', 'limit', 'no-verdict', 'fails-alone', 'computed-name', 'not-prepared']).optional(),
  faults: z.array(z.strictObject({ ...faultFields, ended: z.enum(ENDED) })),
});

export type TriedTest = z.infer<typeof triedTest>;

export const faultsFinished = z.strictObject({
  /** The commit the faults were made in. */
  candidate: z.string(),
  /** Each test the change creates or alters. */
  tests: z.array(triedTest),
});

const Params = z.strictObject({
  base: z.string().min(1),
  candidate: z.string().min(1),
  tests: z.array(z.string()),
  testBasis: z.array(z.string()),
  setting: faultsSetting,
  report,
});

export const faultsEffect = { faults: (_: unknown, _params: z.infer<typeof Params>): void => {} };

// --- What the two commits say ---

/** The regular files of a commit, each with the blob that holds it. A link is no file that is read or given a fault. */
function regularFiles(repository: string, commit: string): Map<string, string> {
  // A name can come from a log that is being checked, so only the full hash of a commit reaches Git, never an option.
  if (!COMMIT_HASH.test(commit)) throw new Error(`"${commit}" is not the full hash of a commit.`);
  const found = new Map<string, string>();
  for (const entry of git(repository, ['ls-tree', '-r', '-z', commit]).split('\0')) {
    const [, blob, path] = /^100(?:644|755) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry) ?? [];
    if (blob !== undefined && path !== undefined && !path.startsWith(`${RUNS_DIRECTORY}/`)) found.set(path, blob);
  }
  return found;
}

const BOM = '\uFEFF';
const textOf = (repository: string, blob: string) => git(repository, ['cat-file', 'blob', blob]);
const withoutBom = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text);
const matching = (path: string, patterns: string[]) => patterns.some((pattern) => matchesPath(path, pattern));

function testsIn(repository: string, files: Map<string, string>, patterns: string[]) {
  return [...files]
    .filter(([path]) => isCode(path) && matching(path, patterns))
    .flatMap(([file, blob]) => {
      const text = withoutBom(textOf(repository, blob));
      // A file whose types cannot be replaced is read with them: they do not hide a call of a test.
      return testsOf(withoutTypes(file, text) ?? text, text).map((test) => ({ file, ...test }));
    });
}

export type CreatedTest = { file: string; line: number; names: string[]; computed: boolean };

/** The tests of the candidate for which no test file of the base holds a test with the same text under the same groups. */
export function createdTests(repository: string, base: string, candidate: string, patterns: string[]): CreatedTest[] {
  const identity = (test: { names: string[]; text: string }) => JSON.stringify([test.names.slice(0, -1), test.text]);
  const known = new Set(testsIn(repository, regularFiles(repository, base), patterns).map(identity));
  return testsIn(repository, regularFiles(repository, candidate), patterns)
    .filter((test) => !known.has(identity(test)))
    .map(({ file, line, names, computed }) => ({ file, line, names, computed }))
    .sort((one, other) => (one.file < other.file ? -1 : one.file > other.file ? 1 : one.line - other.line));
}

/** The lines of a file of the candidate that the change added or altered, or null when all of them are new. */
function changedLines(repository: string, before: string, after: string): Set<number> {
  // The difference must not depend on how Git is set up on the computer, because the integration check computes it too.
  const diff = git(repository, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--text', '--diff-algorithm=myers', '--no-indent-heuristic', '--unified=0', '--inter-hunk-context=0', before, after]);
  const lines = new Set<number>();
  for (const [, from, count = '1'] of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    for (let line = Number(from); line < Number(from) + Number(count); line += 1) lines.add(line);
  }
  return lines;
}

/** The lines a place stands on, before and after the fault is made. */
function shownAs(text: string, { start, end, replacement }: { start: number; end: number; replacement: string }) {
  const from = text.lastIndexOf('\n', start - 1) + 1;
  const next = text.indexOf('\n', end);
  const to = next === -1 ? text.length : next;
  const short = (lines: string) => {
    const plain = lines.replace(/\r/g, '').trim();
    return plain.length > 500 ? `${plain.slice(0, 500)}…` : plain;
  };
  return {
    column: start - from + 1,
    before: short(text.slice(from, to)),
    after: short(text.slice(from, start) + replacement + text.slice(end, to)),
  };
}

/**
 * The faults that can be made in a candidate: those on a line the change added or altered, inside a function, in a
 * file the policy allows that is neither a test nor test basis. In the order of the files and of their text.
 */
export function possibleFaults(repository: string, base: string, candidate: string, patterns: { files: string[]; tests: string[]; testBasis: string[] }): PossibleFault[] {
  const before = regularFiles(repository, base);
  return [...regularFiles(repository, candidate)]
    .filter(([path, blob]) => before.get(path) !== blob && isCode(path) && matching(path, patterns.files) && !matching(path, [...patterns.tests, ...patterns.testBasis]))
    .sort(([one], [other]) => (one < other ? -1 : 1))
    .flatMap(([file, blob]) => {
      const text = withoutBom(textOf(repository, blob));
      const code = withoutTypes(file, text);
      // A file that is not UTF-8 cannot be written back as it is.
      if (code === null || text.includes('\uFFFD')) return [];
      const old = before.get(file);
      const changed = old === undefined ? null : changedLines(repository, old, blob);
      return placesOf(code, text).flatMap((place) => {
        const line = lineAt(text, place.start);
        const last = lineAt(text, place.end - 1);
        if (changed !== null && !Array.from({ length: last - line + 1 }, (_, index) => line + index).some((each) => changed.has(each))) return [];
        return [{ file, line, ...shownAs(text, place), ...place }];
      });
    });
}

export const recorded = ({ file, line, column, before, after }: RecordedFault): RecordedFault => ({ file, line, column, before, after });

// --- One run of a test ---

/** The functions of each script that Node ran, by the file in the checkout, with how often each was called. */
type Ran = Map<string, { start: number; end: number; count: number }[][]>;

/**
 * The path a script was run from, with the links on the way to it followed. A file that a command removed after the
 * run still ran, so it keeps its name, and the fault that cannot be made in it is recorded as such.
 */
function ranFrom(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    try {
      return join(realpathSync(dirname(path)), basename(path));
    } catch {
      return path;
    }
  }
}

function coverageIn(directory: string, checkout: string): Ran {
  const found: Ran = new Map();
  const root = realpathSync(checkout);
  let names: string[] = [];
  try {
    names = readdirSync(directory);
  } catch {
    return found;
  }
  for (const name of names) {
    try {
      const { result } = JSON.parse(readFileSync(join(directory, name), 'utf8')) as {
        result: { url: string; functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[] }[];
      };
      for (const script of result) {
        if (!script.url.startsWith('file:')) continue;
        const path = ranFrom(fileURLToPath(script.url));
        if (!within(root, path)) continue;
        const functions = script.functions.flatMap(({ ranges: [range] }) => (range === undefined ? [] : [{ start: range.startOffset, end: range.endOffset, count: range.count }]));
        // The first one that starts where the file does is the script itself, and no function.
        const whole = functions.findIndex(({ start }) => start === 0);
        const file = relative(root, path).split(sep).join('/');
        found.set(file, [...(found.get(file) ?? []), functions.filter((_, index) => index !== whole)]);
      }
    } catch {
      // A file that a process did not finish writing says nothing.
    }
  }
  return found;
}

/** Whether the innermost function around a place ran. */
function exercised(ran: Ran, { file, start }: PossibleFault): boolean {
  return (ran.get(file) ?? []).some((functions) => {
    const around = functions.filter((each) => each.start <= start && start < each.end);
    const [innermost] = around.sort((one, other) => one.end - one.start - (other.end - other.start));
    return innermost !== undefined && innermost.count > 0;
  });
}

type Result = Awaited<ReturnType<typeof runTests>>;

// The reporter of Node writes a quotation mark in a name twice escaped.
const plain = (name: string) => name.replaceAll('&quot;', '"').replace(/\s+/g, ' ');

/** The results of one test in a report: its own, and those of the tests inside it. */
function resultsOf(tests: ReadTest[], names: string[]): ReadTest[] {
  const name = plain(names.join(' > '));
  return tests.filter((test) => plain(test.name) === name || plain(test.name).startsWith(`${name} > `));
}

function passed(result: Result, names: string[]): boolean {
  const own = resultsOf(result.tests, names);
  return !result.timedOut && result.exitCode === 0 && result.problem === null && own.length > 0 && own.every(({ outcome }) => outcome === 'passed');
}

function endOf(result: Result, names: string[]): (typeof ENDED)[number] {
  if (result.timedOut) return 'timeout';
  if (result.problem !== null) return 'no-report';
  const own = resultsOf(result.tests, names);
  const failed = own.filter(({ outcome }) => outcome === 'failed');
  if (failed.length > 0) return failed.every(({ assertion }) => assertion === true) ? 'assertion' : 'error';
  if (own.length === 0 || own.some(({ outcome }) => outcome !== 'passed')) return 'no-result';
  return result.exitCode === 0 ? 'passed' : 'error';
}

// --- The files of the checkout ---
//
// The commands of the policy and the candidate's own code run in the checkout, so a file that is to be given a fault
// may be gone, be something else or refuse to be written by the time its turn comes.

/** What a file of the checkout holds, or null when it cannot be given a fault: it is gone, is no file, leads out of the checkout or cannot be read. */
function held(directory: string, file: string): Buffer | null {
  try {
    if (!lstatSync(file).isFile() || !within(realpathSync(directory), realpathSync(file))) return null;
    return readFileSync(file);
  } catch {
    return null;
  }
}

/** Writes a file, and says whether it could. */
function written(file: string, content: Buffer | string): boolean {
  try {
    writeFileSync(file, content);
    return true;
  } catch {
    return false;
  }
}

/** Puts back what a file held before a fault, and says whether it holds that again. Nothing is written through a link. */
function putBack(directory: string, file: string, content: Buffer): boolean {
  try {
    if (!within(realpathSync(directory), realpathSync(dirname(file)))) return false;
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(file);
  } catch {
    return false;
  }
  return written(file, content) || held(directory, file)?.equals(content) === true;
}

// --- The step ---

export function tryFaults(repository: string): Performer {
  return async (params) => {
    const { base, candidate, tests, testBasis, setting, report: form } = Params.parse(params);
    const created = createdTests(repository, base, candidate, tests);
    const record = (test: CreatedTest, outcome: TriedTest['outcome'], reason?: Reason, faults: TriedTest['faults'] = []): TriedTest => ({
      file: test.file,
      line: test.line,
      name: test.names.join(' > '),
      outcome,
      ...(reason === undefined ? {} : { reason }),
      faults,
    });
    // A name with a zero in it cannot be given to a command either.
    const unnamed = (test: CreatedTest) => test.computed || test.names.join(' ').includes('\0');
    const finished = (tried: TriedTest[]) => ({ type: 'faults.finished', candidate, tests: tried });
    // Without a test that can be run, no checkout is made.
    if (created.every(unnamed)) return finished(created.map((test) => record(test, 'not decided', 'computed-name')));

    const possible = possibleFaults(repository, base, candidate, { files: setting.files, tests, testBasis });
    const root = mkdtempSync(join(tmpdir(), 'automa-faults-'));
    const directory = join(root, 'candidate');
    const limit = new AbortController();
    const stopCounting = limitAwake(setting.timeoutMs, () => limit.abort());
    try {
      git(repository, ['worktree', 'add', '--quiet', '--detach', directory, candidate]);
      const temporary = join(root, 'tmp');
      mkdirSync(temporary);
      // A runner that is started from within another one would report to that one, and coverage of the runtime's own
      // process is not asked for.
      const { NODE_TEST_CONTEXT: _, NODE_V8_COVERAGE: __, ...own } = process.env;
      const env = { ...own, TMPDIR: temporary, TEMP: temporary, TMP: temporary };

      let prepared = true;
      if (setting.prepare !== undefined) prepared = (await runCommand(setting.prepare, directory, setting.timeoutMs, { env, signal: limit.signal })).exitCode === 0;

      // Set when a file could not be put back. The places of the faults then no longer fit the checkout.
      let spoiled = false;
      const tryOne = async (test: CreatedTest): Promise<TriedTest> => {
        const named = { ...env, AUTOMA_TEST_FILE: test.file, AUTOMA_TEST_NAME: test.names.join(' ') };
        const run = (more: NodeJS.ProcessEnv = {}) => runTests(setting.run, directory, setting.runTimeoutMs, form, { env: { ...named, ...more }, signal: limit.signal });
        const coverage = mkdtempSync(join(root, 'coverage-'));
        const alone = await run({ NODE_V8_COVERAGE: coverage });
        if (limit.signal.aborted) return record(test, 'not decided', 'limit');
        if (!passed(alone, test.names)) return record(test, 'not decided', 'fails-alone');
        const ran = coverageIn(coverage, directory);
        const faults = possible.filter((fault) => exercised(ran, fault));
        if (faults.length === 0) return record(test, 'not decided', 'no-fault');
        const made: TriedTest['faults'] = [];
        for (const fault of faults) {
          if (made.length >= setting.faultsPerTest || limit.signal.aborted) break;
          const file = join(directory, fault.file);
          // The candidate and its commands decide what is there, so nothing is written through a link.
          const original = spoiled ? null : held(directory, file);
          if (original === null) return record(test, 'not decided', 'not-prepared', made);
          const text = original.toString('utf8');
          const bom = text.startsWith(BOM) ? BOM : '';
          const source = withoutBom(text);
          let result: Result;
          try {
            if (!written(file, bom + source.slice(0, fault.start) + fault.replacement + source.slice(fault.end))) return record(test, 'not decided', 'not-prepared', made);
            result = await run();
          } finally {
            if (!putBack(directory, file, original)) spoiled = true;
          }
          // A run that the limit of the step stopped says nothing about the fault.
          if (limit.signal.aborted) break;
          const ended = endOf(result, test.names);
          made.push({ ...recorded(fault), ended });
          if (ended === 'assertion') return record(test, 'shown', undefined, made);
        }
        if (made.length < faults.length) return record(test, 'not decided', 'limit', made);
        return made.some(({ ended }) => ended === 'passed') ? record(test, 'survived', undefined, made) : record(test, 'not decided', 'no-verdict', made);
      };

      const tried: TriedTest[] = [];
      for (const test of created) {
        if (unnamed(test)) tried.push(record(test, 'not decided', 'computed-name'));
        else if (limit.signal.aborted) tried.push(record(test, 'not decided', 'limit'));
        else if (!prepared || spoiled) tried.push(record(test, 'not decided', 'not-prepared'));
        else tried.push(await tryOne(test));
      }
      return finished(tried);
    } finally {
      stopCounting();
      try {
        git(repository, ['worktree', 'remove', '--force', directory]);
      } catch {
        // What is left of the directory is removed below, and Git forgets it.
      }
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      git(repository, ['worktree', 'prune']);
    }
  };
}
