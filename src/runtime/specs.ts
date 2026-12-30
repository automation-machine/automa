// Reads specs and compares them. A spec is a Markdown file that states the
// accepted behavior of one capability as acceptance criteria. The format is
// described in docs/formats/spec.md. Everything here works on text, so the
// same code reads a working tree, a commit and a plan.

/** The directory of the specs, from the root of the repository. */
export const SPECS_DIRECTORY = 'docs/specs';

export type Criterion = {
  /** The acceptance ID, such as `EXPORT-003`. */
  id: string;
  title: string;
  /** The behavior, as Markdown. */
  text: string;
  /** Whether the behavior is no longer promised. The ID stays taken. */
  retired: boolean;
};

export type Spec = { path: string; title: string; purpose: string; criteria: Criterion[] };

/** A file of tests, as the link between criteria and tests reads it. */
export type TestFile = { path: string; text: string };

const ID = /[A-Z][A-Z0-9]*-\d{3,}/;
const CRITERION = new RegExp(`^(${ID.source})( \\(retired\\))?: (\\S.*)$`);
const SECTION = 'Acceptance criteria';

/** Reads one spec. `problems` says what is wrong and where; the spec may be used only when it is empty. */
export function parseSpec(path: string, text: string): { spec: Spec; problems: string[] } {
  const problems: string[] = [];
  const spec: Spec = { path, title: '', purpose: '', criteria: [] };
  const purpose: string[] = [];
  let body = purpose;
  const bodies: string[][] = [];
  let section: string | null = null;
  let hasCriteria = false;
  let fence: string | null = null;

  text.split(/\r?\n/).forEach((line, index) => {
    const wrong = (what: string) => problems.push(`${path}, line ${index + 1}: ${what}`);
    // What looks like a heading inside a code block is not one.
    const mark = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark?.[1] !== undefined) {
      if (fence === null) fence = mark[1];
      else if (mark[1].startsWith(fence) && mark[2]?.trim() === '') fence = null;
      body.push(line);
      return;
    }
    const heading = fence === null ? /^(#{1,3}) +(.+?)\s*$/.exec(line) : null;
    const [, level = '', name = ''] = heading ?? [];
    if (level === '#') {
      if (spec.title === '') spec.title = name;
      else wrong('a spec has one title');
    } else if (level === '##') {
      if (name === SECTION && hasCriteria) wrong(`a spec has one section "${SECTION}"`);
      if (name === SECTION) hasCriteria = true;
      section = name;
      body = [];
    } else if (level === '###' && section === SECTION) {
      const [, id = '', retired, title = ''] = CRITERION.exec(name) ?? [];
      body = [];
      if (id === '') {
        wrong(`"${name}" is not a criterion. Expected an acceptance ID and a title, such as "EXPORT-003: An empty list gives an empty file"`);
      } else {
        spec.criteria.push({ id, title, text: '', retired: retired !== undefined });
        bodies.push(body);
      }
    } else {
      body.push(line);
    }
  });

  spec.purpose = purpose.join('\n').trim();
  spec.criteria.forEach((criterion, index) => (criterion.text = (bodies[index] ?? []).join('\n').trim()));
  if (spec.title === '') problems.push(`${path}: the spec has no title`);
  if (spec.purpose === '') problems.push(`${path}: the spec does not say what the capability is for`);
  if (spec.criteria.length === 0) problems.push(`${path}: the spec has no criterion under "## ${SECTION}"`);
  for (const { id, text: behavior } of spec.criteria) if (behavior === '') problems.push(`${path}: ${id} does not describe a behavior`);
  const prefixes = new Set(spec.criteria.map(({ id }) => prefixOf(id)));
  if (prefixes.size > 1) problems.push(`${path}: the criteria of a spec share one prefix, found ${[...prefixes].join(' and ')}`);
  return { spec, problems };
}

/**
 * The prefix of a spec and its acceptance ID with the highest number, retired
 * ones included, so that a new ID can be chosen. Both are null when no
 * criterion could be read. The prefix is that of the first criterion, as
 * `checkSpecs` takes it.
 */
export function highestId({ criteria }: Spec): { prefix: string | null; highest: string | null } {
  const [first] = criteria;
  if (first === undefined) return { prefix: null, highest: null };
  const prefix = prefixOf(first.id);
  const highest = criteria.filter(({ id }) => prefixOf(id) === prefix).reduce((top, { id }) => (numberOf(id) > numberOf(top) ? id : top), first.id);
  return { prefix, highest };
}

/** What is wrong between the specs of a project: an ID or a prefix that is used twice. */
export function checkSpecs(specs: readonly Spec[]): string[] {
  const problems: string[] = [];
  const ids = new Map<string, string>();
  const prefixes = new Map<string, string>();
  for (const { path, criteria } of specs) {
    for (const { id } of criteria) {
      const other = ids.get(id);
      if (other !== undefined) problems.push(`${id} is used twice, in ${other === path ? path : `${other} and ${path}`}`);
      ids.set(id, path);
    }
    const [first] = criteria;
    if (first === undefined) continue;
    const prefix = prefixOf(first.id);
    const owner = prefixes.get(prefix);
    if (owner !== undefined && owner !== path) problems.push(`The prefix ${prefix} belongs to one spec, and both ${owner} and ${path} use it`);
    else prefixes.set(prefix, path);
  }
  return problems;
}

/**
 * What is wrong with going from the specs of a base to those of a candidate.
 * An ID is never taken away, never comes back from retirement, and never
 * reuses a number, so a test or a log that names it keeps its meaning.
 */
export function checkSpecChange(before: readonly Spec[], after: readonly Spec[]): string[] {
  const problems: string[] = [];
  const now = new Map(after.flatMap(({ criteria }) => criteria.map((criterion) => [criterion.id, criterion])));
  const known = new Set<string>();
  const highest = new Map<string, number>();
  for (const { id, retired } of before.flatMap(({ criteria }) => criteria)) {
    known.add(id);
    highest.set(prefixOf(id), Math.max(highest.get(prefixOf(id)) ?? 0, numberOf(id)));
    const current = now.get(id);
    if (current === undefined) problems.push(`${id} was removed. A criterion that no longer holds is marked as retired`);
    else if (retired && !current.retired) problems.push(`${id} was retired and cannot be taken into use again. A new criterion gets a new ID`);
  }
  for (const id of now.keys()) {
    const taken = highest.get(prefixOf(id)) ?? 0;
    if (!known.has(id) && numberOf(id) <= taken) problems.push(`${id} is new and must have a number above ${taken}`);
  }
  return problems;
}

/** The acceptance IDs a text names. */
export function namedIds(text: string): Set<string> {
  return new Set([...text.matchAll(new RegExp(`(?<![A-Za-z0-9_-])${ID.source}(?![A-Za-z0-9_])`, 'g'))].map(([id]) => id));
}

/**
 * The link between criteria and tests, by the acceptance IDs the text of the
 * tests names. It does not say that a test shows the behavior; that is for a
 * reviewer. An ID with a prefix that no spec has is left alone, because it
 * may be a name of something else.
 */
export function linkTests(specs: readonly Spec[], tests: readonly TestFile[]): { tested: Map<string, string[]>; problems: string[] } {
  const criteria = new Map(specs.flatMap((spec) => spec.criteria.map((criterion) => [criterion.id, criterion])));
  const prefixes = new Set([...criteria.keys()].map(prefixOf));
  const tested = new Map<string, string[]>();
  const problems: string[] = [];
  for (const { path, text } of tests) {
    for (const id of namedIds(text)) {
      if (!prefixes.has(prefixOf(id))) continue;
      const criterion = criteria.get(id);
      if (criterion === undefined) problems.push(`${path} names ${id}, which no spec has`);
      else if (criterion.retired) problems.push(`${path} names ${id}, which is retired`);
      else tested.set(id, [...(tested.get(id) ?? []), path]);
    }
  }
  for (const { id, title, retired } of criteria.values()) {
    if (!retired && !tested.has(id)) problems.push(`No test names ${id}: ${title}`);
  }
  return { tested, problems };
}

function prefixOf(id: string): string {
  return id.slice(0, id.lastIndexOf('-'));
}

function numberOf(id: string): number {
  return Number(id.slice(id.lastIndexOf('-') + 1));
}
