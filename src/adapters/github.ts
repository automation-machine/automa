// The adapter for GitHub as a host. It publishes an approval as a comment on
// the pull request of the candidate, through the `gh` command, which holds the
// user's access. Each comment carries the key of its step in a hidden line, so
// the host can be asked whether a publication is already there. It publishes
// no other kind.
import type { Approval, Host, Publication } from '../runtime/host.ts';
import { runProgram, tail } from './process.ts';

export type GitHubOptions = {
  /** The program and its first arguments. Default: `gh`. */
  command?: string[];
};

/** The hidden line that carries the key of a publication. */
function markerOf(key: string): string {
  if (!/^[A-Za-z0-9:-]+$/.test(key)) throw new Error(`"${key}" cannot be used as the key of a publication`);
  return `<!-- automa:${key} -->`;
}

export function gitHub(repository: string, options: GitHubOptions = {}): Host {
  const command = options.command ?? ['gh'];

  /** Calls the GitHub API. `gh` fills in the owner and the name of the repository it runs in. */
  async function api(args: string[], input = ''): Promise<string> {
    const { code, stdout, stderr } = await runProgram([...command, 'api', ...args], { cwd: repository, input, signal: new AbortController().signal });
    if (code !== 0) throw new Error(`GitHub did not answer (gh api ${args[0]}). ${tail(stderr || stdout)}`);
    return stdout;
  }

  /** The comments of a pull request that carry the key, as their addresses. */
  async function commentsWith(pullRequest: number, key: string): Promise<string[]> {
    const select = `.[] | select(.body | contains("${markerOf(key)}")) | .html_url`;
    const found = await api([`repos/{owner}/{repo}/issues/${pullRequest}/comments`, '--paginate', '--jq', select]);
    return found.split('\n').filter(Boolean);
  }

  /** The open pull request that holds the commit. */
  async function pullRequestOf(commit: string): Promise<number> {
    const open = await api([`repos/{owner}/{repo}/commits/${commit}/pulls`, '--jq', '.[] | select(.state == "open") | .number']);
    const [number] = open.split('\n').filter(Boolean);
    if (number === undefined) {
      throw new Error(`GitHub has no open pull request that holds the commit ${commit}. Push the branch and open a pull request, then take the run up`);
    }
    return Number(number);
  }

  /** Refuses another kind before anything is asked of GitHub. */
  function approvalOf(publication: Publication): Approval {
    if (publication.kind !== 'approval') throw new Error(`The host for GitHub publishes only approvals, not a publication of the kind "${publication.kind}"`);
    return publication;
  }

  // A publication is looked for where it would be made: on the pull request of its candidate.
  return {
    async find(key, publication) {
      const [reference] = await commentsWith(await pullRequestOf(approvalOf(publication).candidate), key);
      return reference === undefined ? null : { reference };
    },
    async publish(key, publication: Publication) {
      const { candidate, title, text } = approvalOf(publication);
      const pullRequest = await pullRequestOf(candidate);
      const body = [markerOf(key), `**${title}**`, '', text].join('\n');
      const created = await api(['--method', 'POST', `repos/{owner}/{repo}/issues/${pullRequest}/comments`, '--input', '-', '--jq', '.html_url'], JSON.stringify({ body }));
      return { reference: created.trim() };
    },
  };
}
