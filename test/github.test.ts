// The GitHub adapter, with a stand-in for the `gh` command. The tests show
// what the adapter asks of GitHub and that an approval is published once.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';
import { gitHub } from '../src/adapters/github.ts';
import { answerDecision } from '../src/kernel/run.ts';
import type { Run } from '../src/kernel/run.ts';
import { runSteps } from '../src/kernel/runner.ts';
import { performers } from '../src/runtime/performers.ts';
import { eventsIn, feature, honest, person, scene } from './helpers/scene.ts';

const fake = [process.execPath, fileURLToPath(new URL('./helpers/fake-gh.mjs', import.meta.url))];
type State = { pulls: Record<string, { number: number; state: string }[]>; comments: Record<string, { body: string; html_url: string }[]>; calls: string[][] };

afterEach(() => {
  delete process.env.FAKE_GH;
  delete process.env.FAKE_GH_STATE;
});

/** A run whose policy publishes to GitHub, approved by a person, with a pull request for the candidate unless told otherwise. */
async function approvedOnGitHub(pulls?: State['pulls']) {
  const made = scene(feature, { host: 'github' });
  const file = join(mkdtempSync(join(tmpdir(), 'automa-gh-')), 'state.json');
  const write = (state: State) => writeFileSync(file, JSON.stringify(state));
  const read = (): State => JSON.parse(readFileSync(file, 'utf8'));
  write({ pulls: pulls ?? { [made.candidate]: [{ number: 7, state: 'open' }] }, comments: {}, calls: [] });
  process.env.FAKE_GH_STATE = file;
  const steps = (run: Run = made.run) =>
    runSteps(run, { workers: { reviewer: honest }, performers: performers(made.repository.directory, { github: gitHub(made.repository.directory, { command: fake }) }) });
  await steps();
  answerDecision(made.run, person);
  return { ...made, steps, read, write };
}

test('an approval is published as a comment on the pull request of the candidate', async () => {
  const { candidate, base, file, run, steps, read } = await approvedOnGitHub();

  assert.equal(await steps(), 'done');

  assert.equal(run.snapshot().value, 'approved');
  const [comment] = read().comments['7'] ?? [];
  assert.equal(
    comment?.body,
    [
      `<!-- automa:${run.id}:5 -->`,
      '**Review of change approved**',
      '',
      'Approved by Ada (person): The change does what it says.',
      `Candidate ${candidate} against base ${base}.`,
      'Review: Looks fine.',
    ].join('\n'),
  );
  assert.deepEqual(eventsIn(file).at(-1), { type: 'decision.published', host: 'github', key: `${run.id}:5`, reference: comment?.html_url, found: false });
});

test('the body goes to GitHub as data on standard input, not as an argument', async () => {
  const { steps, read } = await approvedOnGitHub();
  await steps();

  const post = read().calls.find((call) => call.includes('POST'));
  assert.deepEqual(post, ['api', '--method', 'POST', 'repos/{owner}/{repo}/issues/7/comments', '--input', '-', '--jq', '.html_url']);
});

test('a candidate without an open pull request is a fault, and the approval is published when there is one', async () => {
  const { candidate, run, steps, read, write, restarted } = await approvedOnGitHub({});

  await assert.rejects(steps(), /GitHub has no open pull request that holds the commit [0-9a-f]{40}\. Push the branch and open a pull request, then take the run up/);
  assert.equal(run.snapshot().value, 'publishing');

  write({ ...read(), pulls: { [candidate]: [{ number: 3, state: 'closed' }, { number: 9, state: 'open' }] } });
  const again = restarted();
  assert.equal(await steps(again.run), 'done');

  assert.equal(again.run.snapshot().value, 'approved');
  assert.equal(read().comments['9']?.length, 1);
  assert.equal(read().comments['3'], undefined);
});

test('a run interrupted after GitHub took the comment does not comment again', async () => {
  const { file, steps, read, restarted } = await approvedOnGitHub();
  process.env.FAKE_GH = 'lost';

  // GitHub has the comment, and its answer never arrives.
  await assert.rejects(steps(), /GitHub did not answer/);
  assert.equal(read().comments['7']?.length, 1);

  delete process.env.FAKE_GH;
  const again = restarted();
  assert.equal(await steps(again.run), 'done');

  assert.equal(read().comments['7']?.length, 1);
  const published = eventsIn(file).at(-1);
  assert.equal(published?.found, true);
  assert.equal(published?.reference, read().comments['7']?.[0]?.html_url);
});

test('a comment of another run on the same pull request is not taken for this one', async () => {
  const { steps, read, write } = await approvedOnGitHub();
  write({ ...read(), comments: { '7': [{ body: '<!-- automa:00000000-0000-4000-8000-000000000000:5 -->\n**Review approved**', html_url: 'https://github.example/pull/7#comment-0' }] } });

  await steps();

  assert.equal(read().comments['7']?.length, 2);
});

test('GitHub that cannot be reached is a fault, and nothing is recorded', async () => {
  const { file, run, steps } = await approvedOnGitHub();
  process.env.FAKE_GH = 'down';

  await assert.rejects(steps(), /GitHub did not answer \(gh api repos.*\)\. error connecting to api\.github\.com/);

  assert.equal(run.snapshot().value, 'publishing');
  assert.equal(eventsIn(file).some((event) => event.type === 'decision.published'), false);
});

test('a policy that names a host the runtime does not have is a fault', async () => {
  const made = scene(feature, { host: 'github' });
  await made.steps();
  answerDecision(made.run, person);

  await assert.rejects(made.steps(), /The policy publishes to the host "github", which this runtime does not have/);
});
