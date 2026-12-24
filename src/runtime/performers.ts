// The effects the runtime performs itself, in a repository and at a host.
import type { Performer } from '../kernel/runner.ts';
import { recordCandidate } from './candidate.ts';
import { runChecks } from './checks.ts';
import { publishDecision } from './host.ts';
import type { Host } from './host.ts';

export function performers(repository: string, host: Host): Record<string, Performer> {
  return { candidate: recordCandidate(repository), checks: runChecks(repository), publish: publishDecision(host) };
}
