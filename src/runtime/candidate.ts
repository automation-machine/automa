// Records what a run is about: the exact commits behind the names it was
// given, and the policy as the base holds it. Everything later in the run
// refers to these, so a name that moves afterwards does not change what was
// reviewed and tested, and a candidate cannot loosen the rules it is judged by.
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';
import { git, resolveCommit } from './git.ts';
import { changedFiles, commitsOf, contentOf } from './runs.ts';

const Params = z.strictObject({
  candidate: z.string().min(1),
  base: z.string().min(1),
  /** The path of the policy file in the repository. */
  policy: z.string().min(1),
});

/** The fields of the event this effect returns, for a flow whose policy has the given definition. */
export function candidateRecorded<Policy extends z.ZodType>(policy: Policy) {
  return z.strictObject({
    /** The names the run was given. */
    candidateName: z.string(),
    baseName: z.string(),
    /** The commits they stood for when the run recorded them. */
    candidate: z.string(),
    base: z.string(),
    /** The identifier of the candidate's content: its files without the logs of runs. An approval is bound to it. */
    content: z.string(),
    /** The commits of the candidate that the base does not have, oldest first, with their titles. */
    commits: z.array(z.strictObject({ commit: z.string(), title: z.string() })),
    /** The files the candidate changes since it left the base. */
    files: z.array(z.string()),
    /** The policy as the base holds it, and the identifier Git gives that content. */
    policy,
    policyVersion: z.string(),
  });
}

/** The effect by which a state asks for the candidate to be recorded. */
export const candidateEffect = {
  candidate: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

export function recordCandidate(repository: string): Performer {
  return (params) => {
    const names = Params.parse(params);
    const candidate = resolveCommit(repository, names.candidate);
    const base = resolveCommit(repository, names.base);
    const commits = commitsOf(repository, base, candidate);
    const files = changedFiles(repository, base, candidate);
    const { policy, policyVersion } = readPolicy(repository, base, names.policy);
    const content = contentOf(repository, candidate);
    return { type: 'candidate.recorded', candidateName: names.candidate, baseName: names.base, candidate, base, content, commits, files, policy, policyVersion };
  };
}

const PolicyParams = z.strictObject({ base: z.string().min(1), policy: z.string().min(1) });

/** The fields of the event that records the policy of a flow that has a base and no candidate. */
export function policyRecorded<Policy extends z.ZodType>(policy: Policy) {
  return z.strictObject({
    /** The name the run was given, and the commit it stood for. */
    baseName: z.string(),
    base: z.string(),
    /** The policy as the base holds it, and the identifier Git gives that content. */
    policy,
    policyVersion: z.string(),
  });
}

/** The effect by which a state asks for the policy of the base to be recorded. */
export const policyEffect = {
  policy: (_: unknown, _params: z.infer<typeof PolicyParams>): void => {},
};

export function recordPolicy(repository: string): Performer {
  return (params) => {
    const names = PolicyParams.parse(params);
    const base = resolveCommit(repository, names.base);
    return { type: 'policy.recorded', baseName: names.base, base, ...readPolicy(repository, base, names.policy) };
  };
}

/** Reads the policy from a commit, never from the working tree. */
export function readPolicy(repository: string, commit: string, path: string): { policy: unknown; policyVersion: string } {
  let policyVersion: string;
  try {
    policyVersion = git(repository, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${commit}:${path}`]).trim();
  } catch {
    throw new Error(`The base ${commit} holds no policy at ${path}`);
  }
  try {
    return { policy: JSON.parse(git(repository, ['cat-file', 'blob', policyVersion])), policyVersion };
  } catch {
    throw new Error(`The policy at ${path} in the base ${commit} is not valid JSON`);
  }
}
