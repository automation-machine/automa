// Every text file in the repository is UTF-8 with LF line endings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean);

function problems(check: (bytes: Buffer) => boolean): string[] {
  return files.filter((file) => {
    let bytes: Buffer;
    try {
      bytes = readFileSync(new URL(`../${file}`, import.meta.url));
    } catch {
      return false; // Deleted in the working tree and not yet committed.
    }
    return !bytes.includes(0) && check(bytes);
  });
}

test('no text file has a carriage return', () => {
  assert.deepEqual(problems((bytes) => bytes.includes(0x0d)), []);
});

test('every text file is valid UTF-8 without a byte order mark', () => {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const invalid = (bytes: Buffer) => {
    try {
      return decoder.decode(bytes).startsWith('\uFEFF');
    } catch {
      return true;
    }
  };
  assert.deepEqual(problems(invalid), []);
});

test('every text file ends with a line ending', () => {
  assert.deepEqual(problems((bytes) => bytes.length > 0 && bytes.at(-1) !== 0x0a), []);
});
