// Keeps an order the same on every computer, whatever language it is set to.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inOrder } from '../src/runtime/order.ts';

test('two texts are ordered by their characters, and not by the language of the computer', () => {
  // In Danish "aa" is a letter that comes after "z".
  assert.ok(inOrder('aaaaaaaa-0000', 'bbbbbbbb-0000') < 0);
  assert.ok(inOrder('bbbbbbbb-0000', 'aaaaaaaa-0000') > 0);
  assert.equal(inOrder('aa', 'aa'), 0);
  assert.ok(inOrder('2027-01-01T00:00:00.000Z', '2027-01-01T00:00:00.001Z') < 0);
  assert.deepEqual(['b', 'aa', 'z', 'a'].sort(inOrder), ['a', 'aa', 'b', 'z']);
});

test('no code of Automa orders by the language of the computer', () => {
  const source = fileURLToPath(new URL('../src/', import.meta.url));
  const files = (readdirSync(source, { recursive: true }) as string[]).filter((file) => file.endsWith('.ts'));
  assert.ok(files.length > 10);
  const found = files.filter((file) => /localeCompare|Intl\.Collator|toLocale(?:Lower|Upper)Case/.test(readFileSync(join(source, file), 'utf8').replace(/^\s*\/\/.*$/gm, '')));
  assert.deepEqual(found, []);
});
