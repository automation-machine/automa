// Automa runs the PR review flow on itself. These tests keep its own policy
// and workers file valid by the definitions in the code.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import './helpers/clock.ts';
import { POLICY_PATH as CHANGE_POLICY_PATH, policy as changePolicy } from '../src/flows/change.ts';
import { POLICY_PATH as INBOX_POLICY_PATH, policy as inboxPolicy } from '../src/flows/inbox.ts';
import { POLICY_PATH as PLACE_POLICY_PATH, policy as placePolicy } from '../src/flows/place.ts';
import { POLICY_PATH, policy } from '../src/flows/pr-review.ts';
import { matchesPath } from '../src/runtime/runs.ts';
import { workers, WORKERS_PATH } from '../src/runtime/workers.ts';

const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));

test("Automa's own policy of the PR review flow is valid", () => {
  const own = policy.parse(read(POLICY_PATH));

  assert.deepEqual(own.checks.map((check) => check.run), ['npm ci', 'npm run check']);
});

test("Automa's own policy of the inbox is valid, and a person decides", () => {
  assert.deepEqual(inboxPolicy.parse(read(INBOX_POLICY_PATH)).judges, ['person']);
});

test("Automa's own policy of the place flow is valid, and a person decides", () => {
  assert.deepEqual(placePolicy.parse(read(PLACE_POLICY_PATH)).judges, ['person']);
});

test("Automa's own workers file is valid and names a reviewer", () => {
  assert.equal('reviewer' in workers.parse(read(WORKERS_PATH)).roles, true);
});

test("Automa's own policy of the change flow is valid, and a person approves the plan", () => {
  const own = changePolicy.parse(read(CHANGE_POLICY_PATH));

  assert.deepEqual(own.checks.map((check) => check.run), ['npm ci', 'npm run check']);
  assert.equal(own.planApproval.mode, 'ask');
  // The check that runs the tests names their report, the script writes it there, and Git leaves it out.
  assert.deepEqual(own.checks.map((check) => check.report), [undefined, { form: 'junit', path: 'test-report.xml' }]);
  const text = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.match(text('scripts/test.ts'), /'--test-reporter=junit', '--test-reporter-destination=test-report\.xml'/);
  assert.match(text('.gitignore'), /^test-report\.xml$/m);
  // The flows of Automa are its own setup: a change to one says so in its plan and is accepted by a person.
  assert.deepEqual(own.setup, ['src/flows/**']);
});

test("Automa's own change flow tries faults only where they can do no harm outside a test", () => {
  const { faults } = changePolicy.parse(read(CHANGE_POLICY_PATH));

  assert.equal(faults?.run, 'node scripts/test.ts --one');
  const allowed = (path: string) =>
    (faults?.files ?? []).some((pattern) => matchesPath(path, pattern)) && !(faults?.except ?? []).some((pattern) => matchesPath(path, pattern));
  const runtime = [
    'candidate', 'change', 'checks', 'git', 'host', 'integration', 'local-host', 'mutation', 'performers', 'runs', 'simulated-host', 'suggestions', 'superseded', 'workers', 'workspace', 'writing',
  ].map((name) => `src/runtime/${name}.ts`);
  const adapters = ['claude-code', 'github', 'opencode', 'process'].map((name) => `src/adapters/${name}.ts`);
  for (const path of [...runtime, ...adapters, 'src/cli.ts', 'src/commands.ts']) assert.equal(allowed(path), false, path);
  for (const path of ['src/flows/change.ts', 'src/kernel/run.ts', 'src/render.ts', 'src/runtime/changed-tests.ts', 'src/runtime/inbox.ts', 'src/runtime/report.ts', 'src/runtime/source.ts', 'src/runtime/specs.ts']) {
    assert.equal(allowed(path), true, path);
  }
  assert.match(readFileSync(new URL('../scripts/test.ts', import.meta.url), 'utf8'), /AUTOMA_TEST_FILE: file, AUTOMA_TEST_NAME: name/);
});

test("Automa's own workers file names a planner, an implementer and a reviewer, and the last two are not the same worker", () => {
  const { roles } = workers.parse(read(WORKERS_PATH));

  assert.deepEqual(Object.keys(roles).sort(), ['code-reviewer', 'implementer', 'planner', 'reviewer']);
  assert.notEqual(roles.implementer?.model, roles.reviewer?.model);
});

test("Automa's own change flow makes a plan review and a code review, each by a worker that is not the implementer", () => {
  const own = changePolicy.parse(read(CHANGE_POLICY_PATH));
  const { roles } = workers.parse(read(WORKERS_PATH));

  assert.deepEqual(own.reviews, [{ kind: 'plan', role: 'reviewer' }, { kind: 'code', role: 'code-reviewer' }]);
  for (const { role } of own.reviews) assert.notEqual(roles[role]?.model, roles.implementer?.model);
  assert.deepEqual(roles['code-reviewer'], { harness: 'opencode', model: 'openrouter/deepseek/deepseek-v4.1-flash-1214', name: 'deepseek-code-reviewer' });
});
