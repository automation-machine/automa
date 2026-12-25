// Automa runs the PR review flow on itself. These tests keep its own policy
// and workers file valid by the definitions in the code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { POLICY_PATH, policy } from '../src/flows/pr-review.ts';
import { workers, WORKERS_PATH } from '../src/runtime/workers.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test("Automa's own policy of the PR review flow is valid", () => {
  const own = policy.parse(read(POLICY_PATH));

  assert.deepEqual(own.checks.map((check) => check.run), ['npm ci', 'npm run check']);
});

test("Automa's own workers file is valid and names a reviewer", () => {
  assert.equal('reviewer' in workers.parse(read(WORKERS_PATH)).roles, true);
});
