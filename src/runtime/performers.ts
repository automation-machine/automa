// The effects the runtime performs itself, in a repository and at a host.
import type { Performer } from '../kernel/runner.ts';
import { recordCandidate } from './candidate.ts';
import { carryOver, checkPlan, discardWork, findWorkers, integrateChange, recordBase, verifyWork, writeSpec } from './change.ts';
import { runChecks } from './checks.ts';
import { publishDecision } from './host.ts';
import type { Host } from './host.ts';
import { tryFaults } from './mutation.ts';
import { readSuggestion } from './suggestions.ts';

/** `hosts` holds the hosts a decision can be published to, by name. */
export function performers(repository: string, hosts: Record<string, Host>): Record<string, Performer> {
  return {
    candidate: recordCandidate(repository), checks: runChecks(repository), publish: publishDecision(hosts), suggestion: readSuggestion(repository),
    base: recordBase(repository),
    roles: findWorkers(),
    plan: checkPlan(repository),
    spec: writeSpec(repository),
    verify: verifyWork(repository),
    faults: tryFaults(repository),
    carry: carryOver(),
    integrate: integrateChange(repository),
    discard: discardWork(repository),
  };
}
