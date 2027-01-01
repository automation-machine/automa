// A stand-in for an agent harness in the tests of the adapters. It is started
// like `claude` or `opencode`, records how it was started, and answers as the
// environment variable FAKE_HARNESS says.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const [kind, ...args] = process.argv.slice(2);
const behavior = process.env.FAKE_HARNESS ?? 'ok';
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

if (process.env.FAKE_HARNESS_RECORD) {
  const record = {
    kind,
    args,
    prompt,
    files: readdirSync('.').sort(),
    value: existsSync('value.txt') ? readFileSync('value.txt', 'utf8') : null,
    configuration: existsSync('../opencode.json') ? JSON.parse(readFileSync('../opencode.json', 'utf8')) : null,
    environment: { disable: process.env.OPENCODE_DISABLE_PROJECT_CONFIG ?? null, config: process.env.OPENCODE_CONFIG ?? null },
  };
  writeFileSync(process.env.FAKE_HARNESS_RECORD, JSON.stringify(record));
}

if (behavior === 'slow') await new Promise((resolve) => setTimeout(resolve, 60_000));
if (behavior === 'writes') writeFileSync('value.txt', 'ok\n');
if (behavior === 'adds') writeFileSync('.hidden-note', 'left behind\n');
if (behavior === 'edits') writeFileSync('value.txt', 'fixed\n');
if (behavior === 'crashes') {
  console.error('The harness could not reach its model');
  process.exit(3);
}

const review = {
  summary: 'Reviewed by the fake harness.',
  findings: [],
  suggestions: behavior === 'repeats-unknown' ? [{ title: 'Again', text: 'The same as before.', repeats: ['abcdef12:3.1'] }] : [],
};
// The models Claude Code says a session used, one key for each. A session that answers in text names none.
const modelUsage = { 'claude-sonnet-5-6-20261101': { outputTokens: 280 }, 'claude-haiku-5-5[1m]': { outputTokens: 20 } };
if (kind === 'claude') {
  if (behavior === 'refuses') {
    console.log(JSON.stringify({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'Ran out of turns', modelUsage }));
  } else if (behavior === 'text') {
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: `Here it is:\n${JSON.stringify(review)}` }));
  } else {
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: review, total_cost_usd: 0.25, usage: { input_tokens: 1000, cache_creation_input_tokens: 500, cache_read_input_tokens: 20000, output_tokens: 300 }, modelUsage }));
  }
} else {
  const text = (value) => console.log(JSON.stringify({ type: 'text', part: { type: 'text', text: value } }));
  console.log(JSON.stringify({ type: 'step_start', part: { type: 'step-start' } }));
  if (behavior === 'refuses') {
    console.log(JSON.stringify({ type: 'error', error: { name: 'ProviderError', message: 'No credit left' } }));
  } else if (behavior === 'text') {
    text('I could not decide.');
  } else {
    text('Let me read the files first.');
    text('```json\n' + JSON.stringify(review, null, 2) + '\n```');
  }
  console.log(JSON.stringify({ type: 'step_finish', part: { type: 'step-finish', reason: 'tool-calls', cost: 0.002, tokens: { input: 900, output: 40, reasoning: 60, cache: { read: 0, write: 0 } } } }));
  console.log(JSON.stringify({ type: 'step_finish', part: { type: 'step-finish', reason: 'stop', cost: 0.001, tokens: { input: 100, output: 150, reasoning: 50, cache: { read: 8000, write: 0 } } } }));
}
