// The effects the runtime performs itself, in a repository and at a host.
import type { Performer } from '../kernel/runner.ts';
import { recordCandidate, recordPolicy } from './candidate.ts';
import { carryOver, checkPlan, discardWork, findWorkers, integrateChange, milestonesSourceAt, recordBase, verifyWork, writeSpec } from './change.ts';
import { readPlace } from './milestones.ts';
import { runChecks } from './checks.ts';
import { git } from './git.ts';
import { publishAnswers, publishCandidate, publishDecision, publishOutcome, publishQuestion } from './host.ts';
import type { Host } from './host.ts';
import { readItem, readTakenUp, takeIn } from './inbox.ts';
import { tryFaults } from './mutation.ts';
import { removedFiles } from './runs.ts';

/** The name Git has for the user of the repository, or nothing when it has none. */
function userName(repository: string): string {
  try {
    return git(repository, ['config', '--get', 'user.name']).trim();
  } catch {
    return '';
  }
}

/** `hosts` holds the hosts the runtime can publish to, by name. */
export function performers(repository: string, hosts: Record<string, Host>): Record<string, Performer> {
  return {
    candidate: recordCandidate(repository), checks: runChecks(repository), publish: publishDecision(hosts),
    question: publishQuestion(hosts), answers: publishAnswers(hosts),
    candidatePublication: publishCandidate(hosts, (base, candidate) => removedFiles(repository, base, candidate)),
    outcomePublication: publishOutcome(hosts),
    policy: recordPolicy(repository), item: readItem(repository),
    taken: readTakenUp(repository),
    place: readPlace(repository, (commit) => milestonesSourceAt(repository, commit)),
    intake: takeIn(repository, () => userName(repository)),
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
