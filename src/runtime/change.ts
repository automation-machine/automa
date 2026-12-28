// What the runtime does itself in the change flow: it records the base and
// the frame the project has set, checks a plan against them, writes the
// approved acceptance criteria into the specs, verifies what a worker made of
// them, and integrates the accepted result. Each is one effect that returns
// one event. Nothing here asks a worker or a judge.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';
import { readPolicy } from './candidate.ts';
import { git, resolveCommit } from './git.ts';
import { changedFiles, commitsOf, contentOf, matchesPath } from './runs.ts';
import { checkSpecChange, checkSpecs, highestId, linkTests, parseSpec, SPECS_DIRECTORY } from './specs.ts';
import type { Spec } from './specs.ts';
import { removeWork, WORK_BRANCHES, worktreeOf } from './writing.ts';

/**
 * Where a project keeps the documents that frame its work (DR-0011): the vision, the goals, the strategy and the
 * decision records. An agent may propose a change to one of them, and a person approves it.
 */
export const GOALS_DIRECTORY = 'docs/goals';
const DECISIONS_DIRECTORY = 'docs/decisions';
/** The files of the setup in every project. A policy can name more. */
export const SETUP = ['.automa/policies/**', '.automa/workers.json'];
export const FRAME = ['docs/vision.md', `${GOALS_DIRECTORY}/**`, 'docs/strategy.md', `${DECISIONS_DIRECTORY}/**`];

/** One acceptance criterion a plan adds, with the spec it belongs to. */
export const plannedCriterion = z.strictObject({
  spec: z.string().regex(/^[a-z0-9][a-z0-9-]*\.md$/, 'expected the name of a file, such as export.md').describe('The file of the spec under docs/specs/, such as export.md.'),
  capability: z.string().nullable().describe('The name of the capability, when the spec does not exist yet. Otherwise null.'),
  purpose: z.string().nullable().describe('Who needs the capability and what for, when the spec does not exist yet. Otherwise null.'),
  id: z.string().describe('The acceptance ID, such as EXPORT-004: the prefix of the spec and a number above every number the prefix has had.'),
  title: z.string().min(1).regex(/^[^\r\n]+$/, 'expected one line'),
  text: z.string().min(1).describe('The behavior, so that it can hold or fail on its own.'),
});

type Planned = z.infer<typeof plannedCriterion>;

function files(repository: string, commit: string, directory: string): { path: string; text: string }[] {
  const paths = git(repository, ['ls-tree', '-r', '-z', '--name-only', commit, '--', `${directory}/`]).split('\0').filter(Boolean);
  return paths.map((path) => ({ path, text: git(repository, ['cat-file', 'blob', `${commit}:${path}`]) }));
}

function has(repository: string, commit: string, path: string): boolean {
  return git(repository, ['ls-tree', '--name-only', commit, '--', path]).trim() !== '';
}

function textAt(repository: string, commit: string, path: string): string | null {
  return has(repository, commit, path) ? git(repository, ['cat-file', 'blob', `${commit}:${path}`]) : null;
}

/** The specs a commit holds, each with what is wrong with it alone. */
function parsedAt(repository: string, commit: string): ReturnType<typeof parseSpec>[] {
  return files(repository, commit, SPECS_DIRECTORY).filter(({ path }) => path.endsWith('.md')).map(({ path, text }) => parseSpec(path, text));
}

function specsAt(repository: string, commit: string): { specs: Spec[]; problems: string[] } {
  const parsed = parsedAt(repository, commit);
  return { specs: parsed.map(({ spec }) => spec), problems: parsed.flatMap(({ problems }) => problems) };
}

/** One spec in the list a planner chooses from. */
const listedSpec = z.strictObject({
  /** The file under docs/specs/, as a plan names it. */
  file: z.string(),
  title: z.string(),
  purpose: z.string(),
  /** The prefix and the acceptance ID with the highest number, or null when no criterion could be read. */
  prefix: z.string().nullable(),
  highest: z.string().nullable(),
  /** What keeps the spec from being read in full. Empty when nothing does. */
  problems: z.array(z.string()),
});

export type ListedSpec = z.infer<typeof listedSpec>;

function specListAt(repository: string, commit: string): ListedSpec[] {
  return parsedAt(repository, commit).map(({ spec, problems }) => ({
    file: spec.path.slice(SPECS_DIRECTORY.length + 1),
    title: spec.title,
    purpose: spec.purpose,
    ...highestId(spec),
    problems,
  }));
}

const titleOf = (text: string) => /^# +(.+?)\s*$/m.exec(text)?.[1] ?? '';

/** The goals a commit holds, by the name of their file among the goals. A README is not a goal. */
function goalsAt(repository: string, commit: string): { id: string; title: string; text: string }[] {
  return files(repository, commit, GOALS_DIRECTORY)
    .filter(({ path }) => path.endsWith('.md') && !/(^|\/)README\.md$/i.test(path))
    .map(({ path, text }) => ({ id: path.slice(GOALS_DIRECTORY.length + 1, -'.md'.length), title: titleOf(text), text }));
}

// --- The base and the frame ---

const BaseParams = z.strictObject({ base: z.string().min(1), policy: z.string().min(1) });

export function baseRecorded<Policy extends z.ZodType>(policy: Policy) {
  return z.strictObject({
    /** The branch the change is integrated into, and the commit it stood for when the run recorded it. */
    baseName: z.string(),
    base: z.string(),
    /** The branch the runtime makes for the change, and removes again. */
    branch: z.string(),
    policy,
    policyVersion: z.string(),
    /** The goals of the project, by the name of their file, each with its text. Empty when the project has none. */
    goals: z.array(z.strictObject({ id: z.string(), title: z.string(), text: z.string() })),
    /** The vision and the strategy of the project, as the base holds them, or null when it has none. A plan is held against them. */
    vision: z.string().nullable(),
    strategy: z.string().nullable(),
    /** The specs the base holds, so that a planner can choose a spec, a prefix and a number. Empty when it has none. */
    specs: z.array(listedSpec),
  });
}

export const baseEffect = { base: (_: unknown, _params: z.infer<typeof BaseParams>): void => {} };

export function recordBase(repository: string): Performer {
  return (params, { key }) => {
    const names = BaseParams.parse(params);
    // The branches under automa/ are the runtime's own, and a change is not integrated into the branch of another.
    if (names.base.startsWith(WORK_BRANCHES)) throw new Error(`"${names.base}" is a branch the runtime makes for a change. Name the branch the change is integrated into`);
    // The accepted change moves this branch, so it has to be one of the repository's own.
    try {
      git(repository, ['show-ref', '--verify', '--quiet', `refs/heads/${names.base}`]);
    } catch {
      throw new Error(`"${names.base}" is not a branch of ${repository}. A change is integrated into a local branch`);
    }
    // The full name of the branch: a tag of the same name would otherwise be read before it.
    const base = resolveCommit(repository, `refs/heads/${names.base}`);
    const goals = goalsAt(repository, base);
    return {
      type: 'base.recorded',
      baseName: names.base,
      base,
      // The key starts with the identifier of the run, so each run has a branch of its own.
      branch: `${WORK_BRANCHES}${key.slice(0, key.lastIndexOf(':'))}`,
      ...readPolicy(repository, base, names.policy),
      goals,
      vision: textAt(repository, base, 'docs/vision.md'),
      strategy: textAt(repository, base, 'docs/strategy.md'),
      specs: specListAt(repository, base),
    };
  };
}

// --- The workers ---

const RolesParams = z.strictObject({ roles: z.array(z.string().min(1)) });

/** The roles the run needs, each of which had a worker before the planning started. */
export const workersFound = z.strictObject({ roles: z.array(z.string()) });

export const rolesEffect = { roles: (_: unknown, _params: z.infer<typeof RolesParams>): void => {} };

/** Stops with a fault that names every role without a worker, so the run stays where it is until each has one. */
export function findWorkers(): Performer {
  return (params, { takes }) => {
    const { roles } = RolesParams.parse(params);
    const missing = roles.filter((role) => !takes(role));
    if (missing.length > 0) throw new Error(`No worker takes the ${missing.length === 1 ? 'role' : 'roles'} ${missing.map((role) => `"${role}"`).join(', ')}`);
    return { type: 'workers.found', roles };
  };
}

// --- The plan ---

const PlanParams = z.strictObject({ base: z.string().min(1), goal: z.string().nullable(), refers: z.array(z.string()), criteria: z.array(plannedCriterion) });

const written = z.strictObject({ id: z.string(), title: z.string(), text: z.string() });

type Written = z.infer<typeof written>;

/** A text as a base that moved has it: written out, or said to be missing. */
const asMoved = z.union([written, z.strictObject({ id: z.string(), missing: z.literal(true) })]);

/** The goal a plan names, written out as a commit has it, or null when the commit has no such goal. */
function goalAt(repository: string, commit: string, goal: string): Written | null {
  // The name is one of those the planner was given: a file among the goals, whatever letters it has. A name
  // that is not among them, such as one that leads out of the directory, names no goal.
  const found = goalsAt(repository, commit).find(({ id }) => id === goal);
  return found === undefined ? null : { id: goal, title: found.title, text: found.text };
}

/** Writes out the acceptance criteria and decision records a plan refers to, as a commit has them, or null for each it has not. */
function referredAt(repository: string, commit: string, refers: string[]): { id: string; found: Written | null }[] {
  const known = new Map(specsAt(repository, commit).specs.flatMap((spec) => spec.criteria.map((criterion) => [criterion.id, criterion] as const)));
  return refers.map((id) => {
    const criterion = known.get(id);
    if (criterion !== undefined) return { id, found: { id, title: criterion.title, text: criterion.text } };
    const record = /^DR-\d{4}$/.test(id) ? files(repository, commit, DECISIONS_DIRECTORY).find(({ path }) => path.startsWith(`${DECISIONS_DIRECTORY}/${id}-`)) : undefined;
    return { id, found: record === undefined ? null : { id, title: titleOf(record.text).replace(`${id}: `, ''), text: record.text } };
  });
}

export const planChecked = z.strictObject({
  /** The commit the plan was checked against. */
  base: z.string(),
  /** What is wrong with the plan. It goes to a judge only when this is empty. */
  problems: z.array(z.string()),
  /** The goal the plan names, written out, or null when it names none. */
  goal: written.nullable(),
  /** What the plan refers to, written out: acceptance criteria and decision records. */
  referred: z.array(written),
});

export const planEffect = { plan: (_: unknown, _params: z.infer<typeof PlanParams>): void => {} };

export function checkPlan(repository: string): Performer {
  return (params) => {
    const { base, goal, refers, criteria } = PlanParams.parse(params);
    const problems: string[] = [];
    const named = goal === null ? null : goalAt(repository, base, goal);
    if (goal !== null && named === null) problems.push(`The plan names the goal "${goal}", and the project has no such goal`);
    const before = specsAt(repository, base);
    const known = new Set(before.specs.flatMap((spec) => spec.criteria.map(({ id }) => id)));
    const referred: Written[] = [];
    for (const { id, found } of referredAt(repository, base, refers)) {
      if (found !== null) referred.push(found);
      else problems.push(`The plan refers to "${id}", and the project has no acceptance criterion or decision record with that identifier`);
    }
    const after = specsWith(repository, base, criteria);
    // What is wrong with the specs of the base already is not this plan's to answer for.
    const old = new Set([...before.problems, ...checkSpecs(before.specs)]);
    // A spec that could not be read is reported alone. One the base already had so does not stop the rules for
    // acceptance IDs from being checked.
    const unread = after.problems.filter((problem) => !old.has(problem));
    const found = unread.length > 0 ? unread : [...checkSpecs(after.specs), ...checkSpecChange(before.specs, after.specs)];
    problems.push(...found.filter((problem) => !old.has(problem)));
    // The specs must gain exactly what the plan lists, read back as it was written. A text with a heading of
    // its own could otherwise add a criterion or a section that no judge was shown.
    const gained = after.specs.flatMap((spec) => spec.criteria.filter(({ id }) => !known.has(id)).map((criterion) => ({ path: spec.path, ...criterion })));
    for (const planned of criteria) {
      const read = gained.find(({ id, path }) => id === planned.id && path === `${SPECS_DIRECTORY}/${planned.spec}`);
      if (read === undefined || read.title !== planned.title || read.text.trim() !== planned.text.trim()) {
        problems.push(`${planned.id} would not be read from ${planned.spec} as the plan states it. Its text may hold a heading or an unfinished code block`);
      }
    }
    for (const { id } of gained) {
      if (!criteria.some((planned) => planned.id === id)) problems.push(`The text of a criterion adds the criterion ${id}, which the plan does not list`);
    }
    return { type: 'plan.checked', base, problems, goal: named, referred };
  };
}

/** The text of each spec a plan changes, with its criteria added. */
function specTexts(repository: string, base: string, criteria: Planned[]): { texts: Map<string, string>; problems: string[] } {
  const texts = new Map<string, string>();
  const problems: string[] = [];
  for (const criterion of criteria) {
    const path = `${SPECS_DIRECTORY}/${criterion.spec}`;
    let text = texts.get(path);
    if (text === undefined && has(repository, base, path)) text = git(repository, ['cat-file', 'blob', `${base}:${path}`]);
    if (text === undefined) {
      if (criterion.capability === null || criterion.purpose === null || criterion.capability.trim() === '' || criterion.purpose.trim() === '') {
        problems.push(`${path} does not exist, and the plan gives no capability and purpose for a new spec`);
        continue;
      }
      text = `# ${criterion.capability.trim()}\n\n${criterion.purpose.trim()}\n\n## Acceptance criteria\n`;
    }
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n');
    const headings = sectionsOf(lines);
    const section = headings.find((index) => /^## +Acceptance criteria\s*$/.test(lines[index] ?? '')) ?? -1;
    const next = section === -1 ? -1 : (headings.find((index) => index > section) ?? -1);
    const added = ['', `### ${criterion.id}: ${criterion.title}`, '', criterion.text.trim()];
    // A new criterion goes last in its section.
    if (next === -1) lines.push(...added);
    else lines.splice(next, 0, ...added.slice(1), '');
    texts.set(path, `${lines.join('\n')}\n`);
  }
  return { texts, problems };
}

/** The lines that start a section of level 2. What looks like one inside a code block is not one. */
function sectionsOf(lines: string[]): number[] {
  const found: number[] = [];
  let fence: string | null = null;
  lines.forEach((line, index) => {
    const mark = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark?.[1] !== undefined) {
      if (fence === null) fence = mark[1];
      else if (mark[1].startsWith(fence) && mark[2]?.trim() === '') fence = null;
    } else if (fence === null && /^## /.test(line)) {
      found.push(index);
    }
  });
  return found;
}

function specsWith(repository: string, base: string, criteria: Planned[]): { specs: Spec[]; problems: string[] } {
  const { texts, problems } = specTexts(repository, base, criteria);
  const untouched = files(repository, base, SPECS_DIRECTORY).filter(({ path }) => path.endsWith('.md') && !texts.has(path));
  const parsed = [...untouched, ...[...texts].map(([path, text]) => ({ path, text }))].map(({ path, text }) => parseSpec(path, text));
  return { specs: parsed.map(({ spec }) => spec), problems: [...problems, ...parsed.flatMap((each) => each.problems)] };
}

// --- The spec, written by the runtime ---

const SpecParams = z.strictObject({ base: z.string().min(1), branch: z.string().min(1), title: z.string().min(1), criteria: z.array(plannedCriterion) });

export const specWritten = z.strictObject({ base: z.string(), commit: z.string(), files: z.array(z.string()) });

export const specEffect = { spec: (_: unknown, _params: z.infer<typeof SpecParams>): void => {} };

export function writeSpec(repository: string): Performer {
  return (params) => {
    const { base, branch, title, criteria } = SpecParams.parse(params);
    if (!branch.startsWith(WORK_BRANCHES)) throw new Error(`The runtime writes only to branches under ${WORK_BRANCHES}`);
    const { texts, problems } = specTexts(repository, base, criteria);
    if (problems.length > 0) throw new Error(`The approved criteria cannot be written: ${problems.join('; ')}`);
    const root = mkdtempSync(join(tmpdir(), 'automa-spec-'));
    try {
      const env = { GIT_INDEX_FILE: join(root, 'index') };
      git(repository, ['read-tree', base], env);
      for (const [path, text] of texts) {
        const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repository, input: text, encoding: 'utf8', windowsHide: true }).trim();
        git(repository, ['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`], env);
      }
      const tree = git(repository, ['write-tree'], env).trim();
      const commit = git(repository, ['commit-tree', tree, '-p', base, '-m', `Specify: ${title}`]).trim();
      git(repository, ['update-ref', `refs/heads/${branch}`, commit]);
      return { type: 'spec.written', base, commit, files: [...texts.keys()].sort() };
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
}

// --- What a worker made of it ---

const VerifyParams = z.strictObject({
  base: z.string().min(1),
  candidate: z.string().min(1),
  /** The acceptance IDs the plan added. Each needs a test that names it. */
  added: z.array(z.string()),
  /** The files of tests, of the configuration of the checks and of the setup, as glob patterns. */
  tests: z.array(z.string()),
  testBasis: z.array(z.string()),
  setup: z.array(z.string()),
});

export const workVerified = z.strictObject({
  base: z.string(),
  candidate: z.string(),
  /** The identifier of the candidate's content, as an approval is bound to it. */
  content: z.string(),
  commits: z.array(z.strictObject({ commit: z.string(), title: z.string() })),
  files: z.array(z.string()),
  /** What is wrong with the specs of the candidate. A worker cannot correct it, because a worker may not change a spec. */
  specProblems: z.array(z.string()),
  /** The added criteria that no test names, and tests that name a criterion that does not hold. */
  linkProblems: z.array(z.string()),
  /** The tests the base already had that the candidate changes or removes. A test the candidate adds is not among them. */
  weakened: z.array(z.string()),
  /** The changed files that decide what the checks prove. */
  testBasis: z.array(z.string()),
  /** The changed files that belong to the setup, and to the vision, the goals, the strategy and the decision records. */
  setup: z.array(z.string()),
  frame: z.array(z.string()),
});

export const verifyEffect = { verify: (_: unknown, _params: z.infer<typeof VerifyParams>): void => {} };

export function verifyWork(repository: string): Performer {
  return (params) => {
    const { base, candidate, added, tests, testBasis, setup } = VerifyParams.parse(params);
    const before = specsAt(repository, base);
    const after = specsAt(repository, candidate);
    // What is wrong with the base already is not this change's to settle: a worker often cannot correct it.
    const old = new Set([...before.problems, ...checkSpecs(before.specs), ...linkOf(repository, base, before.specs, tests).problems]);
    const unread = after.problems.filter((problem) => !old.has(problem));
    const specProblems = (unread.length > 0 ? unread : [...checkSpecs(after.specs), ...checkSpecChange(before.specs, after.specs)]).filter((problem) => !old.has(problem));
    const link = linkOf(repository, candidate, after.specs, tests);
    const linkProblems = [
      ...added.filter((id) => (link.tested.get(id) ?? []).length === 0).map((id) => `${id}: no test names this criterion`),
      // A criterion from before the change that has no test is left alone as well.
      ...link.problems.filter((problem) => !problem.startsWith('No test names ') && !old.has(problem)),
    ];
    const changed = changedFiles(repository, base, candidate);
    return {
      type: 'work.verified',
      base,
      candidate,
      content: contentOf(repository, candidate),
      commits: commitsOf(repository, base, candidate),
      files: changed,
      specProblems,
      linkProblems,
      ...classify(repository, base, changed, { tests, testBasis, setup }),
    };
  };
}

function linkOf(repository: string, commit: string, specs: Spec[], tests: string[]) {
  const all = git(repository, ['ls-tree', '-r', '-z', '--name-only', commit]).split('\0').filter(Boolean);
  const testFiles = all.filter((path) => tests.some((pattern) => matchesPath(path, pattern))).map((path) => ({ path, text: git(repository, ['cat-file', 'blob', `${commit}:${path}`]) }));
  return linkTests(specs, testFiles);
}

/** The changed files that a judge has to know of, by what they are. The integration check computes the same. */
export function classify(repository: string, base: string, changed: string[], patterns: { tests: string[]; testBasis: string[]; setup: string[] }) {
  // A test that was there before can be made to prove less. A new one cannot take anything away.
  const existed = new Set(git(repository, ['ls-tree', '-r', '-z', '--name-only', base]).split('\0').filter(Boolean));
  const among = (globs: string[]) => changed.filter((path) => globs.some((pattern) => matchesPath(path, pattern)));
  return {
    weakened: among(patterns.tests).filter((path) => existed.has(path)),
    testBasis: among(patterns.testBasis),
    setup: among(patterns.setup),
    frame: among(FRAME),
  };
}

// --- Integration ---

const IntegrateParams = z.strictObject({
  baseName: z.string().min(1),
  base: z.string().min(1),
  candidate: z.string().min(1),
  branch: z.string().min(1),
  policy: z.string().min(1),
  /** The goal the plan names and what it refers to: what the reviews were made against. */
  goal: z.string().nullable(),
  refers: z.array(z.string()),
});

export const changeIntegrated = z.strictObject({ baseName: z.string(), commit: z.string() });
/** The base moved while the change was under way. `candidate` is the change brought up to date, or null when Git could not do it. */
export const baseMoved = z.strictObject({
  base: z.string(),
  candidate: z.string().nullable(),
  /** The identifier of the policy as the new base holds it. A run does not go on under a policy the base no longer has. */
  policyVersion: z.string(),
  reason: z.string(),
  /** The files that differ between the base the run had recorded and the new one. Empty when `candidate` is null. */
  incoming: z.array(z.string()),
  /** Those among them that the reviews rest on. Every review runs again when there is one. */
  affected: z.array(z.string()),
  /** What the reviews are made against, as the new base has it, or null when no review runs again. */
  texts: z.strictObject({ goal: asMoved.nullable(), referred: z.array(asMoved) }).nullable(),
});

type Rest = { previous: string; base: string; candidate: string; updated: string; goal: string | null; refers: string[] };

/**
 * The files that came in from a base that moved, and those among them that the reviews of the candidate rest on: a
 * file the change touches, or a file the reviews were made against. `updated` is the candidate brought up to date.
 * The integration check computes the same.
 */
export function movedFiles(repository: string, { previous, base, candidate, updated, goal, refers }: Rest): { incoming: string[]; affected: string[] } {
  // Without renames, a file that was moved away is listed as well as the one it became.
  const incoming = git(repository, ['diff', '--name-only', '--no-renames', '-z', previous, base, '--']).split('\0').filter(Boolean);
  // A base that was reset or amended can have dropped work that the candidate was built on. The updated candidate
  // brings it back, so the change touches that too, though the candidate did not against the base it had.
  const touched = new Set([...changedFiles(repository, previous, candidate), ...changedFiles(repository, base, updated)]);
  if (goal !== null) touched.add(`${GOALS_DIRECTORY}/${goal}.md`);
  // A criterion may have left its spec or arrived in another, so both bases say which specs hold it.
  for (const commit of [previous, base]) {
    for (const spec of specsAt(repository, commit).specs) if (spec.criteria.some(({ id }) => refers.includes(id))) touched.add(spec.path);
  }
  const records = refers.filter((id) => /^DR-\d{4}$/.test(id)).map((id) => `${DECISIONS_DIRECTORY}/${id}-`);
  return { incoming, affected: incoming.filter((path) => touched.has(path) || records.some((start) => path.startsWith(start))) };
}

// --- A moved base that repeats no review ---

const carriedReviews = z.array(z.strictObject({ kind: z.string(), candidate: z.string() }));

const CarryParams = z.strictObject({ candidate: z.string().min(1), reviews: carriedReviews, accepted: z.string().min(1), incoming: z.array(z.string()) });

/** The earlier reviews and the earlier acceptance count for a candidate that was brought up to date. */
export const acceptanceCarried = z.strictObject({
  /** The updated candidate. */
  candidate: z.string(),
  /** Each review that is carried over, with the candidate it was made on. */
  reviews: carriedReviews,
  /** The earlier acceptance that is applied to the updated candidate, by the candidate it was given for. */
  acceptance: z.strictObject({ candidate: z.string() }),
  /** The files that came in from the base since the reviews were made. */
  incoming: z.array(z.string()),
  reason: z.string(),
});

export const carryEffect = { carry: (_: unknown, _params: z.infer<typeof CarryParams>): void => {} };

export function carryOver(): Performer {
  return (params) => {
    const { candidate, reviews, accepted, incoming } = CarryParams.parse(params);
    return {
      type: 'acceptance.carried',
      candidate,
      reviews,
      acceptance: { candidate: accepted },
      incoming,
      reason: 'None of the files that came in from the base is a file the change touches, the file of the goal the plan names, a spec that holds a criterion the plan refers to, or a decision record the plan refers to.',
    };
  };
}

export const integrateEffect = { integrate: (_: unknown, _params: z.infer<typeof IntegrateParams>): void => {} };

export function integrateChange(repository: string): Performer {
  return (params) => {
    const { baseName, base, candidate, branch, policy, goal, refers } = IntegrateParams.parse(params);
    const ref = `refs/heads/${baseName}`;
    const current = resolveCommit(repository, ref);
    // An attempt that was interrupted after it moved the branch has already integrated, also when the base has
    // gone on since.
    if (!holds(repository, current, candidate)) {
      if (current !== base) {
        const moved = broughtUpToDate(repository, current, candidate, branch);
        const rest = moved.candidate === null ? { incoming: [], affected: [] } : movedFiles(repository, { previous: base, base: current, candidate, updated: moved.candidate, goal, refers });
        return {
          ...moved,
          ...rest,
          texts: rest.affected.length === 0 ? null : textsAt(repository, current, goal, refers),
          policyVersion: policyVersionAt(repository, current, policy),
        };
      }
      const where = worktreeOf(repository, ref);
      if (where !== null) {
        // The files of whoever has the branch checked out are brought along, in whichever working tree that is.
        // Git refuses when uncommitted work is in the way, and nothing is changed.
        try {
          git(where, ['merge', '--ff-only', '--quiet', candidate]);
        } catch (error) {
          const said = stderrOf(error);
          // Git says what stands in the way. Without that, nothing is claimed about uncommitted work.
          throw new Error(
            said === ''
              ? `The accepted change could not be integrated into ${baseName} in ${where}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`
              : `The accepted change cannot be integrated into ${baseName} while uncommitted work is in the way in ${where}. ${said}`,
          );
        }
      } else {
        git(repository, ['update-ref', ref, candidate, base]);
      }
    }
    removeWork(repository, branch);
    return { type: 'change.integrated', baseName, commit: candidate };
  };
}

/** What the reviews are made against, as a commit has it. What it no longer has is given as missing. The integration check computes the same. */
export function textsAt(repository: string, commit: string, goal: string | null, refers: string[]) {
  return {
    goal: goal === null ? null : (goalAt(repository, commit, goal) ?? { id: goal, missing: true as const }),
    referred: referredAt(repository, commit, refers).map(({ id, found }) => found ?? { id, missing: true as const }),
  };
}

/** Says whether a commit already holds another: it is that commit or comes after it. */
function holds(repository: string, commit: string, other: string): boolean {
  try {
    git(repository, ['merge-base', '--is-ancestor', other, commit]);
    return true;
  } catch {
    return false;
  }
}

/** The identifier of the policy at a commit, or nothing when the commit has no policy that can be read: either way not the one a run recorded. */
function policyVersionAt(repository: string, commit: string, path: string): string {
  try {
    return readPolicy(repository, commit, path).policyVersion;
  } catch {
    return '';
  }
}

function broughtUpToDate(repository: string, current: string, candidate: string, branch: string) {
  let tree: string;
  try {
    tree = git(repository, ['merge-tree', '--write-tree', '--no-messages', current, candidate]).trim().split('\n')[0] ?? '';
  } catch (error) {
    // Git ends with 1 when the two cannot be merged. Anything else is a fault, and the run can be taken up again.
    if ((error as { status?: unknown } | null)?.status !== 1) throw error;
    return { type: 'base.moved', base: current, candidate: null, reason: 'The base has changed the same lines as the change, and Git cannot bring the two together.' };
  }
  const merged = git(repository, ['commit-tree', tree, '-p', current, '-p', candidate, '-m', 'Bring the change up to date with its base']).trim();
  // Someone who has the branch checked out to look at the work keeps the files they see, without the branch.
  const where = worktreeOf(repository, `refs/heads/${branch}`);
  if (where !== null) git(where, ['checkout', '--quiet', '--detach']);
  git(repository, ['update-ref', `refs/heads/${branch}`, merged]);
  return { type: 'base.moved', base: current, candidate: merged, reason: 'The base moved while the change was under way.' };
}


function stderrOf(error: unknown): string {
  const text = (error as { stderr?: unknown } | null)?.stderr;
  return typeof text === 'string' ? text.trim().split('\n').slice(0, 3).join(' ') : '';
}

// --- Giving a change up ---

const DiscardParams = z.strictObject({ branch: z.string(), reason: z.string() });

/** `reason` says why the change was given up, for whoever reads how the run ended. */
export const workDiscarded = z.strictObject({ branch: z.string(), reason: z.string() });

export const discardEffect = { discard: (_: unknown, _params: z.infer<typeof DiscardParams>): void => {} };

export function discardWork(repository: string): Performer {
  return (params) => {
    const { branch, reason } = DiscardParams.parse(params);
    // A run that ends before it recorded its base has made no branch.
    if (branch !== '') removeWork(repository, branch);
    return { type: 'work.discarded', branch, reason };
  };
}
