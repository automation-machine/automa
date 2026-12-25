// A stand-in for the `gh` command in the tests of the GitHub adapter. It
// answers the three calls the adapter makes from a file that holds the pull
// requests and their comments, and fails as FAKE_GH says.
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const file = process.env.FAKE_GH_STATE;
const state = JSON.parse(readFileSync(file, 'utf8'));
const save = () => writeFileSync(file, JSON.stringify(state));
let input = '';
for await (const chunk of process.stdin) input += chunk;

state.calls.push(args);
save();
if (process.env.FAKE_GH === 'down') {
  console.error('error connecting to api.github.com');
  process.exit(1);
}

const path = args.find((arg) => arg.startsWith('repos/{owner}/{repo}/')) ?? '';
const jq = args[args.indexOf('--jq') + 1] ?? '';
const pulls = /commits\/([0-9a-f]+)\/pulls$/.exec(path);
const comments = /issues\/(\d+)\/comments$/.exec(path);

if (args[0] !== 'api') {
  process.exit(2);
} else if (pulls) {
  for (const pull of state.pulls[pulls[1]] ?? []) if (pull.state === 'open') console.log(pull.number);
} else if (comments && args.includes('POST')) {
  const list = (state.comments[comments[1]] ??= []);
  const html_url = `https://github.example/pull/${comments[1]}#comment-${list.length + 1}`;
  list.push({ body: JSON.parse(input).body, html_url });
  save();
  if (process.env.FAKE_GH === 'lost') process.exit(1);
  console.log(html_url);
} else if (comments) {
  const marker = /contains\("(.*)"\)/.exec(jq)?.[1] ?? '';
  for (const comment of state.comments[comments[1]] ?? []) if (comment.body.includes(marker)) console.log(comment.html_url);
} else {
  process.exit(2);
}
