// The report of a test runner, and what it shows about acceptance criteria.
// The runtime reads the report itself, so that what is recorded about a test
// is what the runner wrote and not what an agent read. A report has a form, and
// each form has one reader. docs/change-flow.md says where a policy names it.
import { z } from 'zod';
import { namedIds } from './specs.ts';

/** Whether a path, from the root of the checkout, names a file that stays inside it. */
const inside = (path: string) =>
  !path.includes('\0') && !/^([\\/]|[A-Za-z]:)/.test(path) && !/(^|[\\/])\.?$/.test(path) && path.split(/[\\/]/).every((part) => part !== '..');

/** Where a check writes the report of its tests, and in which form. */
export const report = z.strictObject({
  form: z.enum(['junit']).describe('The form of the report. "junit" is JUnit XML, which the test runner of Node writes with its junit reporter.'),
  path: z
    .string()
    .min(1)
    .refine(inside, 'expected the path of a file inside the checkout')
    .describe('The file the command writes the report to, from the root of the checkout of the candidate.'),
});

export type Report = z.infer<typeof report>;

export const reportedTest = z.strictObject({
  /** The names of the groups around the test and its own, the outermost first, with " > " between them. */
  name: z.string(),
  outcome: z.enum(['passed', 'failed', 'skipped', 'todo']),
  file: z.string().optional(),
  message: z.string().optional(),
});

export type ReportedTest = z.infer<typeof reportedTest>;

/** What the report of one check shows about the acceptance criteria that were asked about. */
export const evidence = z.strictObject({
  /** Which of the results is that of the check that names the report, counted from 0. */
  check: z.int().min(0),
  /** What is wrong with the report, when it cannot be read. */
  problem: z.string().nullable(),
  /** Each criterion with the tests that name it. Empty when the report cannot be read. */
  criteria: z.array(z.strictObject({ id: z.string(), tests: z.array(reportedTest) })),
});

export type Evidence = z.infer<typeof evidence>;

/** The tests that name each criterion, by their own name or that of a group around them. */
export function testsNaming(tests: readonly ReportedTest[], ids: readonly string[]): Evidence['criteria'] {
  const named = tests.map((test) => ({ test, ids: namedIds(test.name) }));
  return ids.map((id) => ({ id, tests: named.filter((each) => each.ids.has(id)).map(({ test }) => test) }));
}

const isShown = ({ tests }: Evidence['criteria'][number]) => tests.length > 0 && tests.every(({ outcome }) => outcome === 'passed');

/** Whether the report was read and shows every criterion: each has a test, and every test that names it passed. */
export const shows = ({ problem, criteria }: Evidence) => problem === null && criteria.every(isShown);

/**
 * What the implementer is told about a check that did not pass, beside its output. A command that failed and left
 * no report that can be read has said why in its output, so nothing is said about the report.
 */
export function notShown(found: Evidence, exitCode: number | null): string[] {
  if (found.problem !== null) return exitCode === 0 ? [found.problem] : [];
  const missing = found.criteria.filter((criterion) => !isShown(criterion));
  if (missing.length === 0) return [];
  return [
    'The test report does not show these acceptance criteria. Each needs a test that names it, and every test that names it has to run and pass:',
    ...missing.map(
      ({ id, tests }) =>
        `- ${id}: ${tests.length === 0 ? 'the report holds no test that names it' : tests.map(({ name, outcome }) => `"${name}" ${outcome}`).join(', ')}`,
    ),
  ];
}

// --- JUnit XML ---

/** An element that is open, with the failures, errors and skips found in it. */
type Element = { tag: string; attributes: Map<string, string>; marks: Omit<Element, 'marks'>[] };

/** One piece of XML: a comment, a CDATA section, an instruction, an end tag, a start tag or text. */
const PIECE =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/([^\s<>/]+)\s*>|<([^\s<>/!?="']+)((?:\s+[^\s<>/="']+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|[^<]+/y;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decoded(value: string): string {
  return value.replace(/&(?:(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);)?/g, (_, name: string | undefined) => {
    if (name === undefined) throw new Error('it holds an "&" that starts no reference');
    if (!name.startsWith('#')) return NAMED[name]!;
    return String.fromCodePoint(Number(name.startsWith('#x') ? `0x${name.slice(2)}` : name.slice(1)));
  });
}

function attributesOf(text: string): Map<string, string> {
  return new Map([...text.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((found) => [found[1]!, decoded(found[2] ?? found[3] ?? '')]));
}

function testOf({ attributes, marks }: Element, around: readonly Element[]): ReportedTest {
  const own = attributes.get('name');
  if (own === undefined) throw new Error('a testcase has no name');
  const groups = around.flatMap((element) => (element.tag === 'testsuite' ? [element.attributes.get('name') ?? ''] : []));
  const skipped = marks.filter((mark) => mark.tag === 'skipped');
  const failed = marks.find((mark) => mark.tag === 'failure' || mark.tag === 'error');
  const outcome = skipped.some((mark) => mark.attributes.get('type') === 'todo') ? 'todo' : skipped.length > 0 ? 'skipped' : failed ? 'failed' : 'passed';
  const file = attributes.get('file');
  const message = (failed ?? skipped[0])?.attributes.get('message');
  return {
    name: [...groups.filter(Boolean), own].join(' > '),
    outcome,
    ...(file === undefined ? {} : { file }),
    // The runner of Node writes "true" for a test that was skipped without a reason.
    ...(message === undefined || message === '' || message === 'true' ? {} : { message: message.slice(0, 4000) }),
  };
}

/**
 * Reads the tests of a report in JUnit XML. It reads the part of XML such a report is written in, and throws for
 * what is not well-formed, is cut off or has another root.
 */
function readJUnit(text: string): ReportedTest[] {
  const source = text.replace(/^\uFEFF/, '');
  const piece = new RegExp(PIECE);
  const open: Element[] = [];
  const tests: ReportedTest[] = [];
  let hasRoot = false;
  const close = (element: Element) => {
    if (element.tag === 'testcase') tests.push(testOf(element, open));
    else if (['failure', 'error', 'skipped'].includes(element.tag)) open.at(-1)?.marks.push(element);
  };
  while (piece.lastIndex < source.length) {
    const found = piece.exec(source);
    if (found === null) throw new Error('it is not well-formed XML, or it is cut off');
    const [, end, start, attributes = '', empty] = found;
    const part = found[0]!;
    if (start !== undefined) {
      if (open.length === 0 && (hasRoot || (start !== 'testsuites' && start !== 'testsuite'))) throw new Error('it is not a JUnit report: its one root is testsuites or testsuite');
      hasRoot = true;
      const element: Element = { tag: start, attributes: attributesOf(attributes), marks: [] };
      if (empty === '/') close(element);
      else open.push(element);
    } else if (end !== undefined) {
      const element = open.pop();
      if (element?.tag !== end) throw new Error('it is not well-formed XML: an end tag closes another element than the open one');
      close(element);
    } else if (open.length === 0 && !part.startsWith('<') && part.trim() !== '') {
      throw new Error('it holds text outside its root');
    }
  }
  if (!hasRoot || open.length > 0) throw new Error('it is empty or cut off');
  return tests;
}

/** The reader of each form a policy can name. */
export const READERS: Record<Report['form'], (text: string) => ReportedTest[]> = { junit: readJUnit };
