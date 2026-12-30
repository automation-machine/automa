// What becomes of the tests of a criterion a plan rewords or retires. The
// runtime finds the tests of the base that name it, and after a round of work
// records what became of each one. Everything follows from two commits, the
// patterns of the test files and the plan, so the integration check computes
// the same, and no worker is asked. Tests are told apart one by one in
// JavaScript and TypeScript. Elsewhere, or where a file holds the ID and no
// test in it names the criterion, the file stands for its tests.
// docs/change-flow.md gives the design.
import { z } from 'zod';
import { COMMIT_HASH, git } from './git.ts';
import { criteriaNamedIn } from './mutation.ts';
import { matchesPath } from './runs.ts';
import { isCode, testsOf, withoutTypes } from './source.ts';
import { namedIds } from './specs.ts';

/** Whether a rewording changes what is promised, as the plan states it. */
export const BEHAVIOR = ['changes', 'text only'] as const;

/** A test by where it is, or a test file that stands in place of its tests, which has no line and no name. */
const place = z.strictObject({
  file: z.string(),
  line: z.int().min(1).optional(),
  /** The names of the groups around the test and its own, with " > " between them. */
  name: z.string().optional(),
});

type Place = z.infer<typeof place>;

/** For each criterion a plan rewords or retires, the tests of a commit that name it. */
export const namingTests = z.array(z.strictObject({ id: z.string(), tests: z.array(place) }));

export type NamingTests = z.infer<typeof namingTests>;

const recordedTest = z.strictObject({
  ...place.shape,
  outcome: z.enum(['kept', 'moved', 'altered', 'no longer names it', 'removed']),
  /** Where a test that was found now is. */
  now: place.optional(),
  /** The old text of one that is altered, removed or no longer naming the criterion. */
  text: z.string().optional(),
  /** For one that is removed or no longer names the criterion: the other accepted criteria it named, those among them that no test names any more, and the accepted criteria it names now. */
  dropped: z.strictObject({ named: z.array(z.string()), untested: z.array(z.string()), names: z.array(z.string()) }).optional(),
});

/** What became of the tests of each criterion a plan rewords or retires. */
export const testRecord = z.array(
  z.strictObject({
    id: z.string(),
    change: z.enum(['reworded', 'retired']),
    behavior: z.enum(BEHAVIOR).optional(),
    tests: z.array(recordedTest),
    /** The tests that name the criterion and stand for none of the base. */
    added: z.array(place),
  }),
);

export type TestRecord = z.infer<typeof testRecord>;

/** A criterion a plan rewords or retires. */
export type Change = { id: string; change: 'reworded' | 'retired'; behavior?: (typeof BEHAVIOR)[number] };

/** The criteria a plan rewords and retires. The plan can come from a log that is being checked, so it is read as data. */
export function changesOf(plan: object | null): Change[] {
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  const { rewords, retires } = (plan ?? {}) as { rewords?: unknown; retires?: unknown };
  return [
    ...list(rewords).map((each): Change => ({ id: String(each?.id), change: 'reworded', behavior: each?.behavior === 'changes' ? 'changes' : 'text only' })),
    ...list(retires).map((each): Change => ({ id: String(each?.id), change: 'retired' })),
  ];
}

type Case = {
  file: string;
  line: number;
  /** The names with the groups around the test, as recorded. */
  name: string;
  /** What two tests share when one is the other, unchanged: the groups and the text. */
  identity: string;
  /** The text apart from the name. */
  rest: string;
  /** The names apart from acceptance IDs. A name of nothing but IDs leaves an empty one. */
  plain: string;
};

type Snapshot = { files: Map<string, string>; cases: Case[] };

function withoutIds(name: string): string {
  let left = name;
  for (const id of namedIds(name)) left = left.replace(new RegExp(`(?<![A-Za-z0-9_-])${id}(?![A-Za-z0-9_])`, 'g'), ' ');
  return left
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,.–—-]+|[\s:;,.–—-]+$/g, '');
}

/** The test files of a commit, and the tests in those that can be read one by one. */
function snapshot(repository: string, commit: string, patterns: string[]): Snapshot {
  // A name can come from a log that is being checked, so only the full hash of a commit reaches Git, never an option.
  if (!COMMIT_HASH.test(commit)) throw new Error(`"${commit}" is not the full hash of a commit.`);
  const files = new Map(
    git(repository, ['ls-tree', '-r', '-z', '--name-only', commit])
      .split('\0')
      .filter((path) => path !== '' && patterns.some((pattern) => matchesPath(path, pattern)))
      .map((path) => [path, git(repository, ['cat-file', 'blob', `${commit}:${path}`])] as const),
  );
  const cases = [...files]
    .filter(([path]) => isCode(path))
    .flatMap(([file, raw]) => {
      const text = raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
      return testsOf(withoutTypes(file, text) ?? text, text).map((test): Case => ({
        file,
        line: test.line,
        name: test.names.join(' > '),
        identity: JSON.stringify([test.names.slice(0, -1), test.text]),
        rest: test.rest,
        plain: test.names.map(withoutIds).join(' > '),
      }));
    });
  return { files, cases };
}

/** A test that names a criterion, or a file in place of one. */
type Named = { file: string; test?: Case };

function naming({ files, cases }: Snapshot, id: string): Named[] {
  return [...files].flatMap(([file, text]): Named[] => {
    const found = cases.filter((test) => test.file === file && namedIds(test.name).has(id));
    if (found.length > 0) return found.map((test) => ({ file, test }));
    return namedIds(text).has(id) ? [{ file }] : [];
  });
}

const placeOf = ({ file, test }: Named): Place => (test === undefined ? { file } : { file, line: test.line, name: test.name });

/** For each criterion, the tests of a commit that name it. */
export function namingAt(repository: string, commit: string, patterns: string[], changes: Change[]): NamingTests {
  if (changes.length === 0) return [];
  const found = snapshot(repository, commit, patterns);
  return changes.map(({ id }) => ({ id, tests: naming(found, id).map(placeOf) }));
}

/**
 * Which test of the candidate stands for which test of the base: at most one for each. Unchanged ones are taken first,
 * and then those that are found in another form. The tests in `first` are served before the others.
 */
function standsFor(before: Case[], after: Case[], first: Set<Case>): Map<Case, Case> {
  const found = new Map<Case, Case>();
  const used = new Set<Case>();
  const ordered = [...before.filter((test) => first.has(test)), ...before.filter((test) => !first.has(test))];
  const pair = (among: Case[], same: (old: Case, now: Case) => boolean) => {
    for (const old of ordered) {
      if (found.has(old)) continue;
      const now = among.find((each) => !used.has(each) && same(old, each));
      if (now === undefined) continue;
      found.set(old, now);
      used.add(now);
    }
  };
  const sameFile = (old: Case, now: Case) => old.file === now.file;
  pair(after, (old, now) => sameFile(old, now) && old.identity === now.identity);
  pair(after, (old, now) => old.identity === now.identity);
  // One that equals a test of the base is no other form of a test.
  const known = new Set(before.map(({ identity }) => identity));
  const others = after.filter(({ identity }) => !known.has(identity));
  // The name as it is goes before the name apart from IDs, which several tests can share.
  const sameName = (old: Case, now: Case) => old.name === now.name;
  const samePlain = (old: Case, now: Case) => old.plain === now.plain;
  const sameRest = (old: Case, now: Case) => old.rest === now.rest;
  const both = (name: typeof sameName) => (old: Case, now: Case) => name(old, now) && sameRest(old, now);
  for (const alike of [both(sameName), both(samePlain), sameName, samePlain, sameRest]) {
    pair(others, (old, now) => sameFile(old, now) && alike(old, now));
    pair(others, alike);
  }
  return found;
}

/**
 * What became of the tests of each criterion the plan rewords or retires, and what is wrong where a rewording changes
 * the behavior and no test of the candidate that names the criterion is one the base did not have.
 */
export function changedTests(repository: string, base: string, candidate: string, patterns: string[], changes: Change[]): { record: TestRecord; problems: string[] } {
  if (changes.length === 0) return { record: [], problems: [] };
  const before = snapshot(repository, base, patterns);
  const after = snapshot(repository, candidate, patterns);
  const accepted = criteriaNamedIn(repository, candidate);
  const stillNamed = new Set([...after.files.values()].flatMap((text) => [...namedIds(text)]));
  const first = new Set(changes.flatMap(({ id }) => naming(before, id).flatMap(({ test }) => (test === undefined ? [] : [test]))));
  const counterpart = standsFor(before.cases, after.cases, first);
  const taken = new Set(counterpart.values());
  // A file that was only moved here holds what a file of the base no longer holds.
  const movedHere = (path: string, text: string) => !before.files.has(path) && [...before.files].some(([from, old]) => old === text && after.files.get(from) !== text);
  // A file in place of its tests is enough when it is new or its content changed.
  const isNewFile = (path: string) => {
    const text = after.files.get(path) ?? '';
    return before.files.get(path) !== text && !movedHere(path, text);
  };
  const baseRests = new Set(before.cases.map(({ rest }) => rest));

  const became = (id: string, old: Named): TestRecord[number]['tests'][number] => {
    const oldText = before.files.get(old.file) ?? '';
    let now: Named | undefined;
    let outcome: TestRecord[number]['tests'][number]['outcome'];
    if (old.test !== undefined) {
      const found = counterpart.get(old.test);
      if (found === undefined) outcome = 'removed';
      else {
        now = { file: found.file, test: found };
        if (found.identity === old.test.identity) outcome = found.file === old.file ? 'kept' : 'moved';
        else outcome = namedIds(found.name).has(id) ? 'altered' : 'no longer names it';
      }
    } else {
      const moved = after.files.get(old.file) === oldText ? old.file : [...after.files].find(([path, text]) => text === oldText && before.files.get(path) !== text)?.[0];
      const held = after.files.get(old.file);
      const there = moved ?? (held === undefined ? undefined : old.file);
      if (there !== undefined) now = { file: there };
      if (moved !== undefined) outcome = moved === old.file ? 'kept' : 'moved';
      else if (held !== undefined) outcome = namedIds(held).has(id) ? 'altered' : 'no longer names it';
      else outcome = 'removed';
    }
    const result = { ...placeOf(old), outcome, ...(now === undefined ? {} : { now: placeOf(now) }) };
    if (outcome === 'kept' || outcome === 'moved') return result;
    // The text of a test is what follows from its identity; a file is its own text.
    const text = old.test === undefined ? oldText : (JSON.parse(old.test.identity) as [string[], string])[1];
    if (outcome === 'altered') return { ...result, text };
    const named = accepted(old.test === undefined ? oldText : old.test.name).filter((each) => each !== id);
    const names = now === undefined ? [] : accepted(now.test === undefined ? (after.files.get(now.file) ?? '') : now.test.name);
    return { ...result, text, dropped: { named, untested: named.filter((each) => !stillNamed.has(each)), names } };
  };

  const problems: string[] = [];
  const record = changes.map(({ id, change, behavior }) => {
    const tests = naming(before, id).map((old) => became(id, old));
    const now = naming(after, id);
    const stands = new Set(tests.flatMap((each) => (each.name === undefined && each.now !== undefined ? [each.now.file] : [])));
    const added = now.filter((each) => (each.test === undefined ? !stands.has(each.file) : !taken.has(each.test))).map(placeOf);
    const isNew = ({ file, test }: Named) => (test === undefined ? isNewFile(file) : !baseRests.has(test.rest));
    if (behavior === 'changes' && now.length > 0 && !now.some(isNew)) {
      const listed = now.map(placeOf).map(({ file, line, name }) => (name === undefined ? file : `"${name}" in ${file}, line ${line}`));
      problems.push(`${id}: ${BEHAVIOR_UNTESTED}, apart from its name, the text of a test of the base: ${listed.join('; ')}`);
    }
    return { id, change, ...(behavior === undefined ? {} : { behavior }), tests, added };
  });
  return { record, problems };
}

/** How the problem of a changed behavior without a new test reads. */
const BEHAVIOR_UNTESTED = 'the plan says that its behavior changes, and every test that names it has';

/** One risk for each criterion of which a test was removed or no longer names it. */
export function droppedRisks(record: TestRecord): string[] {
  const listed = (ids: string[]) => (ids.length === 0 ? 'none' : ids.join(', '));
  return record.flatMap(({ id, change, tests }) => {
    const dropped = tests.filter((test) => test.dropped !== undefined);
    if (dropped.length === 0) return [];
    const each = dropped.map(({ file, name, outcome, dropped: what }) => {
      const test = name === undefined ? `the test file ${file}` : `"${name}" in ${file}`;
      const untested = what!.untested.length === 0 ? '' : ` (no test names ${what!.untested.join(', ')} any more)`;
      return `${test} ${outcome === 'removed' ? 'was removed' : 'no longer names it'}; other criteria it named: ${listed(what!.named)}${untested}; criteria it names now: ${listed(what!.names)}`;
    });
    return [`Tests of ${id}, which was ${change}, were dropped: ${each.join('. ')}.`];
  });
}
