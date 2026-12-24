// Records what a run is about: the exact commits behind the names it was
// given. Everything later in the run refers to these commits, so a name that
// moves afterwards does not change what was reviewed and tested.
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';
import { git, resolveCommit } from './git.ts';

const Params = z.strictObject({ candidate: z.string().min(1), base: z.string().min(1) });

/** The fields of the event this effect returns. */
export const candidateRecorded = z.strictObject({
  /** The names the run was given. */
  candidateName: z.string(),
  baseName: z.string(),
  /** The commits they stood for when the run recorded them. */
  candidate: z.string(),
  base: z.string(),
  /** The files the candidate changes since it left the base. */
  files: z.array(z.string()),
});

/** The effect by which a state asks for the candidate to be recorded. */
export const candidateEffect = {
  candidate: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

export function recordCandidate(repository: string): Performer {
  return (params) => {
    const names = Params.parse(params);
    const candidate = resolveCommit(repository, names.candidate);
    const base = resolveCommit(repository, names.base);
    const files = git(repository, ['diff', '--name-only', '-z', `${base}...${candidate}`]).split('\0').filter(Boolean);
    return { type: 'candidate.recorded', candidateName: names.candidate, baseName: names.base, candidate, base, files };
  };
}
