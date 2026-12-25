import assert from 'node:assert/strict';
import { test } from 'node:test';
import { printable, render } from '../src/render.ts';

test('data is written as lines a person can read', () => {
  const evidence = {
    candidate: 'abc123',
    files: ['src/a.ts', 'src/b.ts'],
    review: {
      summary: 'Two things.\nBoth small.',
      findings: [
        { severity: 'fault', file: 'src/a.ts', line: 7, text: 'Sorts as text.' },
        { severity: 'remark', file: 'src/b.ts', text: 'A longer name\nwould read better.' },
      ],
    },
    checks: { isolated: false, results: [{ name: 'test', command: ['node', 'check.mjs'], exitCode: 0, timedOut: false, output: 'ok\n' }] },
    notes: [],
    missing: null,
  };

  assert.deepEqual(render(evidence, '  '), [
    '  candidate: abc123',
    '  files: src/a.ts src/b.ts',
    '  review:',
    '    summary: Two things.',
    '      Both small.',
    '    findings:',
    '      - severity: fault',
    '        file: src/a.ts',
    '        line: 7',
    '        text: Sorts as text.',
    '      - severity: remark',
    '        file: src/b.ts',
    '        text: A longer name',
    '          would read better.',
    '  checks:',
    '    isolated: false',
    '    results:',
    '      - name: test',
    '        command: node check.mjs',
    '        exitCode: 0',
    '        timedOut: false',
    '        output: ok',
    '  notes: none',
    '  missing: none',
  ]);
});

test('a long list and a list of text with line breaks are written one item on each line', () => {
  const files = Array.from({ length: 12 }, (_, index) => `src/module-${index}/index.ts`);

  assert.deepEqual(render({ files }).slice(0, 3), ['files:', '  - src/module-0/index.ts', '  - src/module-1/index.ts']);
  assert.deepEqual(render({ risks: ['One.\nStill one.', 'Two.'] }), ['risks:', '  - One.', '    Still one.', '  - Two.']);
});

test('long text is shortened in the middle, and says so', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');

  assert.deepEqual(render({ output: lines(40) }), [
    'output: line 1',
    '  line 2',
    '  [29 lines left out; the log of the run has them]',
    ...Array.from({ length: 9 }, (_, index) => `  line ${index + 32}`),
  ]);
  assert.equal(render({ output: lines(12) }).length, 12);
});

test('characters that hide or reorder text in a terminal are written as codes', () => {
  assert.equal(printable('+safe\u001b[2K\u001b[1A'), '+safe<U+001B>[2K<U+001B>[1A');
  assert.equal(printable('a\u202eb\u0085c\rd'), 'a<U+202E>b<U+0085>c<U+000D>d');
  assert.equal(printable('\tæøå “quoted” 日本 🙂'), '\tæøå “quoted” 日本 🙂');
});
