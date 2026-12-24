// The integration check in a repository: a run's log is checked against the
// flow, against the commit that is about to be integrated and against the
// policy of the base it is integrated into. What the log says about the
// repository is compared with the repository.
import { isDeepStrictEqual } from 'node:util';
import type { Flow } from '../kernel/flow.ts';
import { checkRun } from '../kernel/integration.ts';
import type { RunCheck } from '../kernel/integration.ts';
import { readLog } from '../kernel/log.ts';
import type { FlowEvent, LogEntry } from '../kernel/log.ts';
import { git, resolveCommit } from './git.ts';

export type IntegrationOptions = {
  repository: string;
  flow: Flow;
  /** The file that holds the log of the run. */
  log: string;
  /** The names of what is integrated and of what it is integrated into. */
  candidate: string;
  base: string;
  /** The path of the flow's policy in the repository. */
  policy: string;
};

export function checkIntegration(options: IntegrationOptions): RunCheck {
  const { repository, flow, policy } = options;
  let entries: LogEntry[];
  let integrated: Record<string, string>;
  try {
    entries = readLog(options.log).entries;
    const base = resolveCommit(repository, options.base);
    integrated = { candidate: resolveCommit(repository, options.candidate), policyVersion: blobAt(repository, base, policy) };
  } catch (error) {
    return { problems: [error instanceof Error ? error.message : String(error)], state: null, binding: null };
  }
  const check = checkRun(flow, entries, integrated);
  if (check.state === null) return check;
  const recorded = entries.flatMap((entry) =>
    entry.event.type === 'candidate.recorded' ? verifyCandidate(repository, policy, entry.event).map((problem) => `Entry ${entry.seq}: ${problem}`) : [],
  );
  return { ...check, problems: [...check.problems, ...recorded] };
}

/** Compares what a `candidate.recorded` event says about the repository with the repository. */
function verifyCandidate(repository: string, policyPath: string, event: FlowEvent): string[] {
  const { candidate, base, files, policy, policyVersion } = event;
  try {
    const problems: string[] = [];
    const changed = git(repository, ['diff', '--name-only', '-z', `${String(base)}...${String(candidate)}`]).split('\0').filter(Boolean);
    if (!isDeepStrictEqual(files, changed)) problems.push('the files are not the ones the candidate changes');
    if (blobAt(repository, String(base), policyPath) !== policyVersion) {
      problems.push('the policy version is not the one the recorded base holds');
    } else if (!isDeepStrictEqual(policy, JSON.parse(git(repository, ['cat-file', 'blob', String(policyVersion)])))) {
      problems.push('the policy is not what the recorded base holds');
    }
    return problems;
  } catch {
    return ['the recorded commits or the policy cannot be read from the repository'];
  }
}

function blobAt(repository: string, commit: string, path: string): string {
  try {
    return git(repository, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${commit}:${path}`]).trim();
  } catch {
    throw new Error(`The commit ${commit} holds no policy at ${path}`);
  }
}
