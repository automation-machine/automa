// The format of a spec, and Automa's own specs read by it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkSpecChange, checkSpecs, linkTests, parseSpec, SPECS_DIRECTORY } from '../src/runtime/specs.ts';
import type { Spec } from '../src/runtime/specs.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

/** A valid spec with the given criteria, written as `ID: title` or `ID (retired): title`. */
function spec(path: string, ...headings: string[]): Spec {
  const text = ['# Export', '', 'For the accountant.', '', '## Acceptance criteria', '', ...headings.flatMap((heading) => [`### ${heading}`, '', 'It holds.', ''])];
  const parsed = parseSpec(path, text.join('\n'));
  assert.deepEqual(parsed.problems, []);
  return parsed.spec;
}

test('SPEC-001: the example in the format document is read', () => {
  const example = /```markdown\n([\s\S]*?)\n```/.exec(read('docs/formats/spec.md'))?.[1] ?? '';

  const { spec, problems } = parseSpec('docs/specs/export.md', example);

  assert.deepEqual(problems, []);
  assert.equal(spec.title, 'Export');
  assert.equal(spec.purpose, 'Lets an accountant move the invoices of a month into another system.');
  assert.deepEqual(
    spec.criteria.map(({ id, title, retired }) => ({ id, title, retired })),
    [
      { id: 'EXPORT-001', title: 'Every invoice of the month is in the file', retired: false },
      { id: 'EXPORT-002', title: 'The file has a line with the total', retired: true },
      { id: 'EXPORT-003', title: 'A month without invoices gives an empty file', retired: false },
    ],
  );
  assert.match(spec.criteria[2]?.text ?? '', /^Given a month without invoices, .* has no lines\.$/);
});

test('SPEC-001: free sections, smaller headings and code blocks belong to the text around them', () => {
  const text = [
    '# Export', '', 'For the accountant.', '', '```', '## Acceptance criteria', '```', '',
    '## Background', '', '### Not a criterion', '',
    '## Acceptance criteria', '', 'An introduction.', '',
    '### EXPORT-001: It exports', '', 'The file is:', '', '````', '```', '### a comment in the file', '````', '', '#### Example', '', 'A case.', '',
    '## Notes', '', 'More.', '',
  ].join('\n');

  for (const source of [text, text.replaceAll('\n', '\r\n')]) {
    const { spec, problems } = parseSpec('export.md', source);
    assert.deepEqual(problems, []);
    assert.equal(spec.criteria.length, 1);
    assert.equal(spec.criteria[0]?.text, 'The file is:\n\n````\n```\n### a comment in the file\n````\n\n#### Example\n\nA case.');
    assert.equal(spec.purpose, 'For the accountant.\n\n```\n## Acceptance criteria\n```');
  }
});

test('SPEC-002: a spec that breaks the format is refused with everything that is wrong', () => {
  const text = ['# Export', '# Import', '', '## Acceptance criteria', '', '### It exports', '', '### export-1: small letters', '', '### EXPORT-001: It exports', '', '### IMPORT-002: It imports', '', 'It does.'];

  assert.deepEqual(parseSpec('export.md', text.join('\n')).problems, [
    'export.md, line 2: a spec has one title',
    'export.md, line 6: "It exports" is not a criterion. Expected an acceptance ID and a title, such as "EXPORT-003: An empty list gives an empty file"',
    'export.md, line 8: "export-1: small letters" is not a criterion. Expected an acceptance ID and a title, such as "EXPORT-003: An empty list gives an empty file"',
    'export.md: the spec does not say what the capability is for',
    'export.md: EXPORT-001 does not describe a behavior',
    'export.md: the criteria of a spec share one prefix, found EXPORT and IMPORT',
  ]);
  const repeated = ['# Export', '', 'For the accountant.', '', '## Acceptance criteria', '', '### EXPORT-001: A', '', 'It holds.', '', '## Notes', '', '## Acceptance criteria', ''];
  assert.deepEqual(parseSpec('twice.md', repeated.join('\n')).problems, ['twice.md, line 13: a spec has one section "Acceptance criteria"']);
  assert.deepEqual(parseSpec('empty.md', '').problems, [
    'empty.md: the spec has no title',
    'empty.md: the spec does not say what the capability is for',
    'empty.md: the spec has no criterion under "## Acceptance criteria"',
  ]);
});

test('SPEC-003: an ID or a prefix that is used twice is reported', () => {
  const one = spec('one.md', 'EXPORT-001: A', 'EXPORT-002: B');

  assert.deepEqual(checkSpecs([one, spec('two.md', 'IMPORT-001: A')]), []);
  assert.deepEqual(checkSpecs([spec('one.md', 'EXPORT-001: A', 'EXPORT-001: B')]), ['EXPORT-001 is used twice, in one.md']);
  assert.deepEqual(checkSpecs([one, spec('two.md', 'EXPORT-002: B')]), [
    'EXPORT-002 is used twice, in one.md and two.md',
    'The prefix EXPORT belongs to one spec, and both one.md and two.md use it',
  ]);
});

test('SPEC-004: an ID that is removed, revived or given an earlier number is reported', () => {
  const before = [spec('one.md', 'EXPORT-001: A', 'EXPORT-003 (retired): C', 'EXPORT-009: I')];

  // A spec may be renamed, a criterion reworded or retired, and a new one added.
  assert.deepEqual(checkSpecChange(before, [spec('renamed.md', 'EXPORT-001: Reworded', 'EXPORT-003 (retired): C', 'EXPORT-009 (retired): I', 'EXPORT-010: J')]), []);
  assert.deepEqual(checkSpecChange([], before), []);
  assert.deepEqual(checkSpecChange(before, [spec('one.md', 'EXPORT-002: B', 'EXPORT-003: C', 'EXPORT-009: I')]), [
    'EXPORT-001 was removed. A criterion that no longer holds is marked as retired',
    'EXPORT-003 was retired and cannot be taken into use again. A new criterion gets a new ID',
    'EXPORT-002 is new and must have a number above 9',
  ]);
});

test('SPEC-005: a criterion that no test names is reported, and a retired one is not', () => {
  const specs = [spec('one.md', 'EXPORT-001: A', 'EXPORT-002 (retired): B', 'EXPORT-003: C')];
  const tests = [
    { path: 'a.test.ts', text: "test('EXPORT-001: a case')\ntest('EXPORT-001: another')" },
    { path: 'b.py', text: 'def test_all():  # EXPORT-001' },
  ];

  const { tested, problems } = linkTests(specs, tests);

  assert.deepEqual(problems, ['No test names EXPORT-003: C']);
  assert.deepEqual([...tested], [['EXPORT-001', ['a.test.ts', 'b.py']]]);
});

test('SPEC-006: a test that names a criterion that is retired or does not exist is reported', () => {
  const specs = [spec('one.md', 'EXPORT-001: A', 'EXPORT-002 (retired): B')];
  // Longer names and names with another prefix are not acceptance IDs of these specs.
  const text = 'EXPORT-001 EXPORT-002 EXPORT-0011 OTHER-123 RE-EXPORT-444 EXPORT-555x sha-256 ISO-8601';

  assert.deepEqual(linkTests(specs, [{ path: 'a.test.ts', text }]).problems, [
    'a.test.ts names EXPORT-002, which is retired',
    'a.test.ts names EXPORT-0011, which no spec has',
  ]);
});

test("Automa's own specs follow the format, and each criterion has a test that names it", () => {
  const own = readdirSync(new URL(SPECS_DIRECTORY, root)).map((name) => parseSpec(`${SPECS_DIRECTORY}/${name}`, read(`${SPECS_DIRECTORY}/${name}`)));
  const tests = readdirSync(new URL('test', root)).filter((name) => name.endsWith('.test.ts')).map((name) => ({ path: `test/${name}`, text: read(`test/${name}`) }));
  const specs = own.map(({ spec }) => spec);

  assert.deepEqual(own.flatMap(({ problems }) => problems), []);
  assert.deepEqual(checkSpecs(specs), []);
  assert.deepEqual(linkTests(specs, tests).problems, []);
});
