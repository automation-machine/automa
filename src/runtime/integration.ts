// The integration check in a repository. The logs of runs are read from the
// commit that is about to be integrated. The candidate may be integrated when
// one of them is a run that was accepted for exactly this content, under the
// policy the base holds, and when what that log says about the repository is
// what the repository says.
import { isDeepStrictEqual } from 'node:util';
import type { Flow } from '../kernel/flow.ts';
import { checkRun } from '../kernel/integration.ts';
import { parseLog } from '../kernel/log.ts';
import type { FlowEvent, LogEntry } from '../kernel/log.ts';
import { classify, correctionOf, judgeTests, movedFiles, refersOf, SETUP, testedAt, textsAt } from './change.ts';
import { changesOf, namingAt } from './changed-tests.ts';
import { COMMIT_HASH, git, resolveCommit } from './git.ts';
import { changedCriteria, createdTests, criteriaNamedIn, leftAlone, leftOutFaults, lineBelongs, possibleFaults, recorded } from './mutation.ts';
import { changedFiles, commitsOf, contentOf, logFilesAt, removedFiles, RUNS_DIRECTORY } from './runs.ts';
import { namedIds } from './specs.ts';

export type IntegrationOptions = {
  repository: string;
  /** The flows a run may follow, by identifier, each with the path of its policy. */
  flows: Record<string, { flow: Flow; policy: string | null }>;
  /** The names of what is integrated and of what it is integrated into. */
  candidate: string;
  base: string;
};

export type IntegrationCheck = {
  /** What stands in the way. The candidate may be integrated only when this is empty. */
  problems: string[];
  /** The run that was accepted for this candidate, when there is one. */
  accepted: { log: string; run: string; binding: Record<string, string> } | null;
  /** Every log of a flow that accepts a candidate, with why its run does not count. */
  logs: { path: string; problems: string[] }[];
};

/** Flows Automa no longer has, which accepted no candidate. A project keeps their logs. */
const REMOVED_FLOWS = new Set(['suggestion']);

export function checkIntegration(options: IntegrationOptions): IntegrationCheck {
  const { repository, flows } = options;
  let candidate: string;
  let base: string;
  let content: string;
  let files: { path: string; text: string }[];
  try {
    candidate = resolveCommit(repository, options.candidate);
    base = resolveCommit(repository, options.base);
    content = contentOf(repository, candidate);
    files = logFilesAt(repository, candidate);
  } catch (error) {
    return { problems: [messageOf(error)], accepted: null, logs: [] };
  }

  const problems: string[] = [];
  const logs: IntegrationCheck['logs'] = [];
  let accepted: IntegrationCheck['accepted'] = null;
  // The logs that follow another version of their flow than this Automa has, with what to say about each.
  const otherVersions: { log: IntegrationCheck['logs'][number]; advice: string }[] = [];
  for (const { path, text } of files) {
    // The directory is not part of the candidate, so nothing but logs may be kept there.
    if (!/^[^/]+\.jsonl$/.test(path.slice(RUNS_DIRECTORY.length + 1))) {
      problems.push(`${path} is not a log. Only the logs of runs are kept in ${RUNS_DIRECTORY}/`);
      continue;
    }
    let entries: LogEntry[];
    try {
      entries = parseLog(text, path).entries;
    } catch (error) {
      problems.push(messageOf(error));
      continue;
    }
    const check = checkLog(repository, flows, entries, { content, base });
    // The run of a flow that accepts no candidate, such as a decision about an item, says nothing about this one.
    if (check === null) continue;
    const log = { path, problems: check.problems };
    logs.push(log);
    const advice = versionAdvice(flows, entries);
    if (advice !== null) otherVersions.push({ log, advice });
    if (check.problems.length === 0 && accepted === null && check.binding !== null) {
      accepted = { log: path, run: String(entries[0]?.event.run), binding: check.binding };
    }
  }
  if (accepted === null) {
    // A project keeps the logs of earlier versions, so only a log that the candidate brings is worth the advice.
    const brought = broughtLogs(repository, base, candidate);
    for (const { log, advice } of otherVersions) if (brought.has(log.path)) log.problems.push(advice);
    problems.push(`No run in ${RUNS_DIRECTORY}/ of ${candidate} was accepted for this candidate`);
  }
  return { problems, accepted, logs };
}

/**
 * What to say about a log that follows another version of its flow than this Automa has, or null when it follows the
 * same one. The check reads no flow from a commit, so only the Automa of the base can tell what such a run was worth.
 */
function versionAdvice(flows: IntegrationOptions['flows'], entries: LogEntry[]): string | null {
  const start = entries[0]?.event;
  const id = String(start?.flow);
  const known = Object.hasOwn(flows, id) ? flows[id] : undefined;
  const version = known?.flow.machine.version ?? null;
  if (known === undefined || start?.version === version) return null;
  // The version of the run comes from its log, which can say anything, so it is written as JSON.
  const named = (value: unknown) => (value == null ? '(none)' : JSON.stringify(value));
  return `The run followed version ${named(start?.version)} of the flow "${id}", and this Automa has version ${named(version)}. Run the check with the Automa of the base`;
}

/** The logs of a candidate that its base does not hold as they are. */
function broughtLogs(repository: string, base: string, candidate: string): Set<string> {
  const listed = (commit: string) => git(repository, ['ls-tree', '-r', '-z', commit, '--', `${RUNS_DIRECTORY}/`]).split('\0').filter(Boolean);
  const held = new Set(listed(base));
  // A line holds the identifier of the content and, after a tab, the path.
  return new Set(listed(candidate).filter((line) => !held.has(line)).map((line) => line.slice(line.indexOf('\t') + 1)));
}

function checkLog(
  repository: string,
  flows: IntegrationOptions['flows'],
  entries: LogEntry[],
  integrated: { content: string; base: string },
): { problems: string[]; binding: Record<string, string> | null } | null {
  const id = String(entries[0]?.event.flow);
  const known = Object.hasOwn(flows, id) ? flows[id] : undefined;
  if (known === undefined) {
    return REMOVED_FLOWS.has(id) ? null : { problems: [`The run follows the flow "${id}", which is not one this check knows`], binding: null };
  }
  if (known.policy === null) return null;
  const policyPath = known.policy;
  try {
    const facts = { content: integrated.content, policyVersion: blobAt(repository, integrated.base, policyPath) };
    const check = checkRun(known.flow, entries, facts);
    // What a log says about the repository is compared with the repository, whichever flow recorded it and
    // whether or not the log replays. The policy a change was verified under is the one its run recorded last.
    let policy: unknown = null;
    let base: unknown = null;
    let verified: unknown = null;
    let plan: FlowEvent | null = null;
    // The candidate that was brought up to date and has not been verified yet.
    let updated: unknown = null;
    const reviewed = reviewedCandidates(repository);
    // The checks of the candidate that was verified last, and whether their evidence has been compared.
    let checks: FlowEvent | null = null;
    let compared = false;
    // The record of the controlled faults of that candidate, and whether it has been compared.
    let tried: FlowEvent | null = null;
    let held = false;
    const reviewsOn = (): string[] => {
      if (held) return [];
      held = true;
      return verifyFaults(repository, tried, { policy, base, verified, plan });
    };
    // A review or a carry-over is what a run goes on to from its checks, so their evidence is compared there.
    const wentOn = (): string[] => {
      if (compared) return [];
      compared = true;
      return verifyEvidence(repository, checks, { policy, verified, plan });
    };
    const verify = (event: FlowEvent): string[] => {
      if (event.type === 'plan.proposed') plan = event;
      if (event.type === 'plan.checked') return verifyNaming(repository, event, { policy, base, plan });
      if (event.type === 'work.returned') updated = null;
      if (event.type === 'checks.finished') [checks, compared] = [event, false];
      if (event.type === 'faults.finished') [tried, held] = [event, false];
      if (event.type === 'acceptance.carried') return wentOn();
      // A carry-over names the candidate each review was made on, so a review has to name the one that was verified.
      if (event.type === 'plan-review.returned' || event.type === 'code-review.returned') {
        return [...(event.candidate === verified ? [] : ['the review was not made on the candidate that was verified']), ...reviewed.returned(event, plan, policy), ...wentOn(), ...reviewsOn()];
      }
      if (event.type === 'candidate.recorded') return verifyCandidate(repository, policyPath, event);
      if (event.type === 'base.recorded') {
        policy = event.policy;
        base = event.base;
        return verifyBase(repository, policyPath, event);
      }
      if (event.type === 'base.moved') {
        const problems = verifyMoved(repository, event, verified);
        if (problems.length === 0) problems.push(...verifyIncoming(repository, event, { base, verified, plan }));
        base = event.base;
        updated = event.candidate;
        reviewed.moved();
        if (problems.length > 0) return problems;
      }
      if (event.type !== 'work.verified') return [];
      // What was brought up to date is what gets verified, so that no other commit takes its place.
      const replaced = updated !== null && event.candidate !== updated ? ['the candidate that was verified is not the one that was brought up to date'] : [];
      updated = null;
      verified = event.candidate;
      // The checks of an earlier candidate are no evidence for this one.
      [checks, compared] = [null, false];
      [tried, held] = [null, false];
      // A log that names another base than its run recorded could make every comparison below come out empty.
      return [
        ...replaced,
        ...(event.base === base ? [...verifyWork(repository, event, policy), ...verifyTests(repository, event, { policy, plan }), ...reviewed.verified(event, policy)] : ['the base is not the one the run recorded']),
      ];
    };
    // A log comes with the candidate and can say anything. A commit it names is given to Git, so one that is not
    // a full hash, and could be read as an option, ends the comparison before Git is asked.
    const unnamed = entries.flatMap((entry) =>
      ['base', 'candidate'].flatMap((key) => {
        const name = entry.event[key];
        // Only a field that is absent, or null as a moved base records for a candidate, names nothing.
        return name !== undefined && name !== null && !(typeof name === 'string' && COMMIT_HASH.test(name)) ? [`Entry ${entry.seq}: the log names the ${key} by something else than the full hash of a commit`] : [];
      }),
    );
    if (unnamed.length > 0) return { problems: [...check.problems, ...unnamed], binding: check.binding };
    const recorded = entries.flatMap((entry) => verify(entry.event).map((problem) => `Entry ${entry.seq}: ${problem}`));
    return { problems: [...check.problems, ...recorded], binding: check.binding };
  } catch (error) {
    return { problems: [messageOf(error)], binding: null };
  }
}

/**
 * Holds the evidence of a test report to the plan, the policy and the candidate, when the policy names a report.
 * No test is run, so a recorded outcome is taken as the log gives it.
 */
function verifyEvidence(repository: string, checks: FlowEvent | null, run: { policy: unknown; verified: unknown; plan: FlowEvent | null }): string[] {
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  const index = list((run.policy as { checks?: unknown } | null)?.checks).findIndex((each) => each?.report !== undefined);
  if (index === -1) return [];
  const evidence = checks?.evidence as { check?: unknown; problem?: unknown; criteria?: unknown } | undefined;
  if (evidence === undefined || evidence.check !== index || evidence.problem !== null) return ['the checks the run went on from lack the evidence of the test report'];
  const problems = checks?.candidate === run.verified ? [] : ['the evidence names another candidate than the one that was verified'];
  const criteria = list(evidence.criteria);
  const promised = [...list(run.plan?.criteria), ...list(run.plan?.rewords)].map((each) => String(each?.id));
  if (!isDeepStrictEqual(criteria.map((each) => String(each?.id)).sort(), promised.sort())) {
    problems.push('the criteria of the evidence are not the ones the plan adds and rewords');
  }
  let tested: Set<string>;
  try {
    tested = testedAt(repository, String(run.verified), patternsOf(run.policy, 'tests'));
  } catch {
    return [...problems, 'the test files of the candidate cannot be read from the repository'];
  }
  for (const criterion of criteria) {
    const id = String(criterion?.id);
    const tests = list(criterion?.tests);
    if (tests.length === 0) problems.push(`the evidence shows ${id} without a test`);
    if (tests.some((test) => !namedIds(String(test?.name)).has(id))) problems.push(`the evidence lists a test for ${id} whose names do not hold the ID`);
    if (tests.some((test) => test?.outcome !== 'passed')) problems.push(`the evidence shows ${id} with a test that did not pass`);
    if (!tested.has(id)) problems.push(`no test file of the candidate names ${id}, which the evidence shows`);
  }
  return problems;
}

/**
 * Holds the record of the controlled faults to the repository, when the policy turns them on: the created and altered
 * tests, the criteria they name, which of them stand for a test of the base and the possible faults follow from the
 * commits and the policy, and the plan says which criteria it adds or changes. No test is run, so how a run ended, and
 * which functions a test ran, are taken as the log gives them.
 */
function verifyFaults(repository: string, record: FlowEvent | null, run: { policy: unknown; base: unknown; verified: unknown; plan: FlowEvent | null }): string[] {
  const setting = (run.policy as { faults?: { files?: unknown; except?: unknown; faultsPerTest?: unknown } } | null)?.faults;
  if (setting === undefined) return [];
  if (record === null) return ['the record of the controlled faults the reviews went on from is missing'];
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  const problems = record.candidate === run.verified ? [] : ['the record of the controlled faults names another candidate than the one that was reviewed'];
  try {
    const [base, candidate] = [String(run.base), String(run.verified)];
    const patterns = { tests: patternsOf(run.policy, 'tests'), testBasis: patternsOf(run.policy, 'testBasis'), files: list(setting.files).map(String), except: list(setting.except).map(String) };
    const tests = list(record.tests);
    const key = (file: unknown, line: unknown, name: unknown) => JSON.stringify([file, line, name]);
    const created = createdTests(repository, base, candidate, patterns.tests);
    const expected = created.map(({ file, line, names }) => key(file, line, names.join(' > ')));
    const standing = new Set(created.filter(({ stands }) => stands).map(({ file, line, names }) => key(file, line, names.join(' > '))));
    const changed = changedCriteria(run.plan);
    if (!isDeepStrictEqual(tests.map((test) => key(test?.file, test?.line, test?.name)).sort(), expected.sort())) {
      problems.push('the tests of the record of the controlled faults are not the ones the change creates and alters');
    }
    const possible = new Set(possibleFaults(repository, base, candidate, patterns).map((fault) => JSON.stringify(recorded(fault))));
    const criteriaNamed = criteriaNamedIn(repository, candidate);
    const leftOut = new Set(leftOutFaults(repository, base, candidate, patterns).map((fault) => fault.file));
    // What says whom a line belongs to: the criteria come from the commits, how each run ended from the record.
    const judged = tests.map((test) => ({ test, criteria: criteriaNamed(String(test?.name)), faults: list(test?.faults).map((fault) => fault ?? {}) }));
    for (const each of judged) {
      const { test, faults } = each;
      const name = `"${String(test?.name)}"`;
      if (!isDeepStrictEqual(test?.criteria, each.criteria)) problems.push(`the record gives ${name} other criteria than its names hold`);
      if (test?.reason === 'files-left-out') {
        const files = list(test.leftOut);
        if (files.length === 0 || files.some((file) => !leftOut.has(file))) problems.push(`the record says ${name} exercises only files the policy leaves out, and does not name such files`);
      }
      const asserted = faults.some((fault) => fault?.ended === 'assertion');
      if (faults.some((fault) => !possible.has(JSON.stringify(recorded(fault ?? {}))))) problems.push(`the record holds a fault for ${name} that is not among the possible ones`);
      if (faults.length > Number(setting.faultsPerTest)) problems.push(`the record holds more faults for ${name} than the policy allows`);
      if (test?.outcome === 'shown' && !asserted) problems.push(`the record calls ${name} shown without a fault that made an assertion fail`);
      // A test recorded as survived is as it should be. Whether a failed round was still left for it is what the replay
      // of the log says: the flow does not go on to the reviews while one is.
      // Hidden: left passing with every fault tried and none that made an assertion fail, and recorded as not decided.
      // A limit, or a file that could not be given a fault, ends a test before every fault was tried.
      const cutShort = test?.reason === 'limit' || test?.reason === 'not-prepared';
      const leftPassing = test?.outcome === 'not decided' && !cutShort && !asserted && faults.some((fault) => fault?.ended === 'passed');
      if (test?.reason === 'other-criteria') {
        const passing = faults.filter((fault) => fault.ended === 'passed');
        if (asserted || passing.length === 0 || passing.some((fault) => lineBelongs(each, fault, judged))) {
          problems.push(`the record says ${name} survived only on lines of other criteria, which its results do not give`);
        }
      } else if (test?.reason === 'unchanged-criteria') {
        // The reason says of the runs that a fault left the test passing and none showed it.
        if (!leftPassing) problems.push(`the record says ${name} was left alone after a fault left it passing, which its results do not give`);
        const stands = standing.has(key(test.file, test.line, test.name));
        if (!leftAlone({ stands }, each.criteria, changed)) {
          problems.push(`the record says ${name} stands for a test of the base and names only criteria the plan leaves alone, which the commits and the plan do not give`);
        }
      } else if (leftPassing) problems.push(`the record holds ${name}, which no fault could make fail, and does not say that it survived`);
    }
  } catch {
    problems.push('the record of the controlled faults cannot be held to the repository');
  }
  return problems;
}

/** Compares the tests a checked plan lists for the criteria it rewords and retires with those of the base. */
function verifyNaming(repository: string, event: FlowEvent, run: { policy: unknown; base: unknown; plan: FlowEvent | null }): string[] {
  try {
    const expected = namingAt(repository, String(run.base), patternsOf(run.policy, 'tests'), changesOf(run.plan));
    return isDeepStrictEqual(event.tests, expected) ? [] : ['the tests of the base that name the reworded and retired criteria are not the ones recorded'];
  } catch {
    return ['the tests of the base cannot be read from the repository'];
  }
}

/**
 * Computes what became of the tests of the reworded and retired criteria, and what is wrong between the criteria and
 * the tests. A log that says nothing is wrong where something is would have gone on with work that goes back.
 */
function verifyTests(repository: string, event: FlowEvent, run: { policy: unknown; plan: FlowEvent | null }): string[] {
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  try {
    const { record, linkProblems } = judgeTests(repository, {
      base: String(event.base),
      candidate: String(event.candidate),
      needTest: [...list(run.plan?.criteria), ...list(run.plan?.rewords)].map((each) => String(each?.id)),
      changes: changesOf(run.plan),
      tests: patternsOf(run.policy, 'tests'),
    });
    return [
      ...(isDeepStrictEqual(event.tests, record) ? [] : ['what became of the tests of the reworded and retired criteria is not what is recorded']),
      ...(isDeepStrictEqual(event.linkProblems, linkProblems) ? [] : ['what is wrong between the criteria and the tests is not what is recorded']),
    ];
  } catch {
    return ['the tests of the recorded commits cannot be read from the repository'];
  }
}

/** Compares what a `candidate.recorded` event says about the repository with the repository. */
function verifyCandidate(repository: string, policyPath: string, event: FlowEvent): string[] {
  const { candidate, base, content, commits, files, policy, policyVersion } = event;
  try {
    const problems: string[] = [];
    if (contentOf(repository, String(candidate)) !== content) problems.push('the content is not that of the recorded candidate');
    if (!isDeepStrictEqual(commits, commitsOf(repository, String(base), String(candidate)))) problems.push('the commits are not the ones of the recorded candidate');
    if (!isDeepStrictEqual(files, changedFiles(repository, String(base), String(candidate)))) problems.push('the files are not the ones the candidate changes');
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

/** Compares what a `base.recorded` event of the change flow says about the policy with the base it names. */
function verifyBase(repository: string, policyPath: string, event: FlowEvent): string[] {
  const { base, policy, policyVersion } = event;
  try {
    if (blobAt(repository, String(base), policyPath) !== policyVersion) return ['the policy version is not the one the recorded base holds'];
    return isDeepStrictEqual(policy, JSON.parse(git(repository, ['cat-file', 'blob', String(policyVersion)]))) ? [] : ['the policy is not what the recorded base holds'];
  } catch {
    return ['the recorded base or its policy cannot be read from the repository'];
  }
}

/** Compares what a `work.verified` event of the change flow says about a candidate with the repository. */
function verifyWork(repository: string, event: FlowEvent, policy: unknown): string[] {
  const { base, candidate, content, commits, files } = event;
  try {
    const problems: string[] = [];
    // What made a judge be asked: the tests, the test basis, the setup and the frame the candidate changes.
    const changed = changedFiles(repository, String(base), String(candidate));
    const kinds = classify(repository, String(base), changed, {
      tests: patternsOf(policy, 'tests'),
      testBasis: patternsOf(policy, 'testBasis'),
      setup: [...SETUP, ...patternsOf(policy, 'setup')],
    });
    for (const [name, what] of [['weakened', 'tests of the base'], ['testBasis', 'files of the test basis'], ['setup', 'files of the setup'], ['frame', 'documents that frame the work']] as const) {
      if (!isDeepStrictEqual(event[name], kinds[name])) problems.push(`the ${what} that the candidate changes are not the ones recorded`);
    }
    if (contentOf(repository, String(candidate)) !== content) problems.push('the content is not that of the recorded candidate');
    if (!isDeepStrictEqual(commits, commitsOf(repository, String(base), String(candidate)))) problems.push('the commits are not the ones of the recorded candidate');
    if (!isDeepStrictEqual(files, changedFiles(repository, String(base), String(candidate)))) problems.push('the files are not the ones the candidate changes');
    if (!isDeepStrictEqual(event.removed, removedFiles(repository, String(base), String(candidate)))) problems.push('the removed files are not the ones the candidate removes');
    return problems;
  } catch {
    return ['the recorded commits cannot be read from the repository'];
  }
}

function patternsOf(policy: unknown, name: string): string[] {
  const value = (policy as Record<string, unknown> | null)?.[name];
  return Array.isArray(value) ? value.filter((pattern) => typeof pattern === 'string') : [];
}

type Verdict = { id: string; verdict: string; candidate: string; files: string[] };

/**
 * Follows a log of the change flow as far as a review of a correction rests on it: which candidate was reviewed
 * last, and with which verdicts. A candidate counts as reviewed when every review the policy names was returned
 * for it, and none counts from before a moved base. `verified` and `returned` compare what the log says about a
 * correction with what the repository gives.
 */
function reviewedCandidates(repository: string) {
  let last: { candidate: string; verdicts: Verdict[] } | null = null;
  // The candidate under review: what is kept for it, and what its reviews have returned.
  let current: { candidate: string; kept: Verdict[]; given: Verdict[]; kinds: Set<string> } = { candidate: '', kept: [], given: [], kinds: new Set() };
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  return {
    moved() {
      last = null;
    },
    verified(event: FlowEvent, policy: unknown): string[] {
      const candidate = String(event.candidate);
      current = { candidate, kept: [], given: [], kinds: new Set() };
      try {
        const before = last;
        const expected =
          before === null
            ? null
            : correctionOf(repository, {
                since: before.candidate,
                candidate,
                verdicts: before.verdicts.filter(({ verdict }) => verdict === 'shown').map(({ id, candidate, files }) => ({ id, candidate, files })),
                tests: patternsOf(policy, 'tests'),
              });
        current.kept = before === null ? [] : before.verdicts.filter(({ id }) => expected?.kept.includes(id));
        const recorded = (event.correction ?? null) as { since?: unknown; files?: unknown; removed?: unknown; kept?: unknown } | null;
        if (expected === null) return recorded === null ? [] : ['a correction is recorded, and no candidate was reviewed before'];
        if (recorded === null) return ['no correction is recorded, and a candidate was reviewed before'];
        return [
          ...(recorded.since === expected.since ? [] : ['the last reviewed candidate is not the one recorded']),
          ...(isDeepStrictEqual(recorded.files, expected.files) ? [] : ['the files that differ from the last reviewed candidate are not the ones recorded']),
          ...(isDeepStrictEqual(recorded.removed, expected.removed) ? [] : ['the files removed since the last reviewed candidate are not the ones recorded']),
          ...(isDeepStrictEqual(recorded.kept, expected.kept) ? [] : ['the earlier verdicts that are kept are not the ones recorded']),
        ];
      } catch {
        return ['the commits of the correction cannot be read from the repository'];
      }
    },
    returned(event: FlowEvent, plan: FlowEvent | null, policy: unknown): string[] {
      const problems: string[] = [];
      if (event.type === 'plan-review.returned') {
        const promised = [...list(plan?.criteria), ...list(plan?.rewords)].map((each) => String(each?.id));
        const asked = promised.filter((id) => !current.kept.some((kept) => kept.id === id));
        if (event.criteria !== asked.join(' ')) problems.push('the plan review was not asked about the criteria whose verdicts are not kept');
        current.given = list(event.verdicts).map((each) => ({ id: String(each?.id), verdict: String(each?.verdict), candidate: current.candidate, files: list(each?.files).map(String) }));
      }
      current.kinds.add(event.type === 'plan-review.returned' ? 'plan' : 'code');
      const named = list((policy as { reviews?: unknown } | null)?.reviews);
      if (named.every((each) => current.kinds.has(each?.kind))) last = { candidate: current.candidate, verdicts: [...current.kept, ...current.given] };
      return problems;
    },
  };
}

/**
 * A change that was brought up to date is a commit on top of the new base, and not the new base itself. It holds
 * what Git makes of the two and nothing else.
 */
function verifyMoved(repository: string, event: FlowEvent, verified: unknown): string[] {
  const { base, candidate } = event;
  if (candidate === null) return [];
  try {
    // The runtime makes that commit with the new base as its first parent and the candidate it had verified as
    // the second. A log that named the earlier candidate as the base would leave the change's own files out of
    // every comparison, and one that named another second parent would bring in work nobody verified.
    const [, first, second] = git(repository, ['rev-list', '--parents', '-n', '1', String(candidate)]).trim().split(' ');
    if (candidate === base || first !== String(base)) return ['the candidate that was brought up to date is not a commit on the base it names'];
    if (second !== verified) return ['the candidate that was brought up to date does not come from the candidate that was verified before'];
    // The parents do not say what the commit holds. A file that was added to the merge is in neither side, so no
    // comparison of the two would show it to a review.
    const merged = git(repository, ['merge-tree', '--write-tree', '--no-messages', String(base), String(verified)]).trim().split('\n')[0];
    const held = git(repository, ['rev-parse', '--verify', `${String(candidate)}^{tree}`]).trim();
    return held === merged ? [] : ['the candidate that was brought up to date is not what Git makes of the base and the candidate that was verified before'];
  } catch {
    return ['the commits of the base that moved cannot be read from the repository'];
  }
}

/**
 * Compares the files a `base.moved` event says came in, those it says the reviews rest on, and the texts it gives
 * the repeated reviews, with the repository. Whether the reviews were carried over follows from them, and the replay holds what was carried over against them.
 */
function verifyIncoming(repository: string, event: FlowEvent, before: { base: unknown; verified: unknown; plan: FlowEvent | null }): string[] {
  if (event.candidate === null) return [];
  try {
    const goal = typeof before.plan?.goal === 'string' ? before.plan.goal : null;
    const list = (value: unknown) => (Array.isArray(value) ? value : []);
    const refers = refersOf({ refers: list(before.plan?.refers).map(String), rewords: list(before.plan?.rewords), retires: list(before.plan?.retires) });
    const { incoming, affected } = movedFiles(repository, {
      previous: String(before.base),
      base: String(event.base),
      candidate: String(before.verified),
      updated: String(event.candidate),
      goal,
      refers,
    });
    // The repeated reviews are given these texts, so old ones would make them worthless.
    const texts = affected.length === 0 ? null : textsAt(repository, String(event.base), goal, refers);
    return [
      ...(isDeepStrictEqual(event.incoming, incoming) ? [] : ['the files that came in from the base are not the ones recorded']),
      ...(isDeepStrictEqual(event.affected, affected) ? [] : ['the files that came in from the base that the reviews rest on are not the ones recorded']),
      ...(isDeepStrictEqual(event.texts, texts) ? [] : ['the texts the reviews are made against are not the ones the new base has']),
    ];
  } catch {
    return ['the commits of the base that moved cannot be read from the repository'];
  }
}

function blobAt(repository: string, commit: string, path: string): string {
  try {
    return git(repository, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${commit}:${path}`]).trim();
  } catch {
    throw new Error(`The commit ${commit} holds no policy at ${path}`);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
