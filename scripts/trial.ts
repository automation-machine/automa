// Runs the PR review flow once with a real agent as the reviewer, in a small
// repository made for the purpose. It costs what the agent costs.
//
//   node scripts/trial.ts claude-code [model]
//   node scripts/trial.ts opencode <provider/model>
//
// The candidate adds a function with a fault that its own check does not
// catch, so a reviewer that reads the change has something to find.
import { claudeCode } from '../src/adapters/claude-code.ts';
import { openCode } from '../src/adapters/opencode.ts';
import { prReview } from '../src/flows/pr-review.ts';
import { openLog, readLog } from '../src/kernel/log.ts';
import { pendingDecision, startRun } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { newRunLog } from '../src/runtime/runs.ts';
import { simulatedHost } from '../src/runtime/simulated-host.ts';
import { readsCandidate } from '../src/runtime/workspace.ts';
import { newRepository } from '../test/helpers/repository.ts';

const [harnessName, model] = process.argv.slice(2);
const harness =
  harnessName === 'claude-code' ? claudeCode(model === undefined ? {} : { model })
  : harnessName === 'opencode' && model !== undefined ? openCode({ model })
  : null;
if (harness === null) {
  console.error('Usage: node scripts/trial.ts claude-code [model] | opencode <provider/model>');
  process.exit(2);
}

const check = `import assert from 'node:assert/strict';
import { median } from './statistics.mjs';
assert.equal(median([3, 1, 2]), 2);
console.log('median works');
`;
const statistics = `export function average(numbers) {
  return numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
}
`;
const withMedian = `${statistics}
/** The middle value of the numbers, or the average of the two middle values. */
export function median(numbers) {
  numbers.sort();
  return numbers[Math.floor(numbers.length / 2)];
}
`;

const repository = newRepository({
  reviewTimeoutMs: 300_000,
  checks: [{ name: 'median', command: [process.execPath, 'check.mjs'], timeoutMs: 30_000 }],
});
repository.write('statistics.mjs', statistics);
repository.write('check.mjs', "console.log('nothing to check yet');\n");
repository.commit('Add average');
repository.git('switch', '--quiet', '--create', 'change');
repository.write('statistics.mjs', withMedian);
repository.write('check.mjs', check);
repository.commit('Add median');

const { id, file } = newRunLog(repository.directory);
const run = startRun(prReview, openLog(file), { candidate: 'change', base: 'main' }, id);
console.log(`Repository: ${repository.directory}\nReviewer:   ${JSON.stringify(harness.identity)}\n`);

const started = Date.now();
const status = await runSteps(run, {
  workers: { reviewer: readsCandidate(repository.directory, harness) },
  performers: performers(repository.directory, { local: simulatedHost() }),
});

console.log(`The run is ${status} in state ${JSON.stringify(run.snapshot().value)} after ${Math.round((Date.now() - started) / 1000)} s.\n`);
for (const { seq, event } of readLog(file).entries) {
  const detail =
    event.type === 'task.failed' ? ` ${event.reason}: ${JSON.stringify(event.issues)}`
    : event.type === 'review.returned' ? ` by ${JSON.stringify(event.worker)}`
    : '';
  console.log(`${seq} ${event.type}${detail}`);
}
const request = pendingDecision(run);
if (request !== null) {
  const review = request.evidence.review as { summary: string; findings: { severity: string; file: string; line?: number; text: string }[] };
  console.log(`\nSummary: ${review.summary}`);
  for (const finding of review.findings) console.log(`- ${finding.severity} in ${finding.file}${finding.line === undefined ? '' : `:${finding.line}`}: ${finding.text}`);
  console.log(`\nRisks: ${JSON.stringify(request.risks)}`);
  console.log(`Recommendation: ${request.recommendation.option}. ${request.recommendation.reason}`);
}
console.log(`\nLog: ${file}`);
