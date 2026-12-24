// Keeps docs/architecture/stack.md and package.json in agreement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('../package.json')) as Record<string, Record<string, string> | undefined>;
const document = read('../docs/architecture/stack.md');

function section(title: string): string {
  const start = document.indexOf(`## ${title}\n`);
  assert.notEqual(start, -1, `the document has no section "${title}"`);
  const end = document.indexOf('\n## ', start + 1);
  return document.slice(start, end === -1 ? undefined : end);
}

function packagesIn(text: string): string[] {
  return [...text.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1] ?? '').sort();
}

test('the stack document lists exactly the dependencies of package.json', () => {
  assert.deepEqual(packagesIn(section('Dependencies')), Object.keys(manifest.dependencies ?? {}).sort());
});

test('the stack document lists exactly the development dependencies of package.json', () => {
  assert.deepEqual(packagesIn(section('Development dependencies')), Object.keys(manifest.devDependencies ?? {}).sort());
});
