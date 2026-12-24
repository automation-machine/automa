// The effects the runtime performs itself in a repository.
import type { Performer } from '../kernel/runner.ts';
import { recordCandidate } from './candidate.ts';
import { runChecks } from './checks.ts';

export function performers(repository: string): Record<string, Performer> {
  return { candidate: recordCandidate(repository), checks: runChecks(repository) };
}
