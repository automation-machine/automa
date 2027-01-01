// The change flow: a change goes from a request to an integrated result. It can
// be started for an item of the inbox that was taken up. A
// planner proposes a plan with acceptance criteria and a judge approves it.
// The runtime writes the criteria into the specs, an implementer does the
// work in a directory of its own, the runtime commits and checks it, the
// reviews the policy names are made of it, and a judge accepts the result
// before the runtime integrates it. docs/change-flow.md gives the design.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { asksJudge, personRequired } from '../kernel/decision.ts';
import type { DecisionRequest } from '../kernel/decision.ts';
import { defineFlow, effects, ownFields } from '../kernel/flow.ts';
import type { EventOf, Task, WorkerIdentity } from '../kernel/flow.ts';
import {
  acceptanceCarried, baseEffect, baseMoved, baseRecorded, carryEffect, changeIntegrated, discardEffect, integrateEffect, planChecked, planEffect,
  plannedCriterion, refersOf, retirement, rewording, rolesEffect, SETUP, specEffect, specWritten, verifyEffect, workDiscarded, workersFound, workVerified,
} from '../runtime/change.ts';
import type { ListedSpec } from '../runtime/change.ts';
import { changesOf, droppedRisks } from '../runtime/changed-tests.ts';
import type { NamingTests, TestRecord } from '../runtime/changed-tests.ts';
import { environment } from '../runtime/environment.ts';
import { candidatePublicationEffect, candidatePublished, outcomePublicationEffect, outcomePublished, questionEffect, questionPublished } from '../runtime/host.ts';
import { CHANGE_VERSION, itemsRead, itemsUnavailable, takenEffect } from '../runtime/inbox.ts';
import { checksEffect, checksFinished, fullOutputs, hasFailed, reportingCheck, withoutOutputs } from '../runtime/checks.ts';
import { changedCriteria, faultsEffect, faultsFinished, faultsSetting, lineBelongs, REASONS } from '../runtime/mutation.ts';
import type { TriedTest } from '../runtime/mutation.ts';
import { notShown } from '../runtime/report.ts';
import { suggestions } from '../runtime/suggestions.ts';
import { faultName, faultsOf, fileOf, sameFault, writtenFault } from './faults.ts';
import type { Fault, Finding } from './faults.ts';
import { review } from './pr-review.ts';

/** Where a project keeps the policy of this flow. */
export const POLICY_PATH = '.automa/policies/change.json';

const controlPoint = z.strictObject({
  mode: z.enum(['ask', 'auto']).describe('"ask" waits for a judge. "auto" takes the recommendation when no risk is listed, and asks otherwise.'),
  judges: z.array(z.enum(['person', 'agent'])).describe('Who may answer when a judge is asked.'),
  // No default: the integration check compares the recorded policy with the file as it is.
  person: z.enum(['declared', 'verified']).describe('How a person who answers has to be recognized. Left out, it is "declared". With "verified", `automa answer` cannot answer.').optional(),
});

/** The kinds of review the flow has, each with the event its result becomes and what it is called. */
const REVIEWS = {
  plan: { result: 'plan-review.returned', name: 'plan review' },
  code: { result: 'code-review.returned', name: 'code review' },
} as const;

type Kind = keyof typeof REVIEWS;

const reviews = z
  .array(
    z.strictObject({
      kind: z.enum(['plan', 'code']).describe('"plan" holds the result against the approved plan. "code" looks for what is wrong in the code itself.'),
      role: z.string().min(1).describe('The role that makes this review. The file of the workers says which worker takes it.'),
    }),
  )
  .min(1)
  .refine((named) => new Set(named.map(({ kind }) => kind)).size === named.length, 'a kind of review is named at most once')
  .describe('The reviews of a result, in the order they are made. Each kind is named at most once.');

/** What a project chooses for this flow. */
export const policy = z.strictObject({
  format: z.literal(1).describe('The version of this policy format.'),
  attempts: z.int().min(1).describe('How many times a plan may be asked for before the run stops.'),
  checkRounds: z
    .int()
    .min(1)
    .describe('How many rounds may fail: work that is refused or not valid, a verification that does not hold, a failing check, a test that survived the controlled faults, or a review without a valid result. At the limit the run stops, except for a surviving test, which is then a risk a judge is asked about.'),
  reviewRounds: z.int().min(1).describe('How many rounds the reviews may report a fault in before a judge is asked.'),
  planTimeoutMs: z.int().positive().describe('How long the planner may take, in milliseconds.'),
  workTimeoutMs: z.int().positive().describe('How long one round of work may take, in milliseconds.'),
  reviewTimeoutMs: z.int().positive().describe('How long one review may take, in milliseconds.'),
  reviews,
  checks: z
    .array(reportingCheck)
    .refine((checks) => checks.filter(({ report }) => report !== undefined).length <= 1, 'at most one check names a test report')
    .describe('The checks that must pass on the result, in the order they are run.'),
  environment,
  faults: faultsSetting
    .describe('Turns controlled faults on: each test the change creates or alters is run against small faults in the code the change touched. A check has to name a test report.')
    .optional(),
  tests: z
    .array(z.string())
    .describe('The files of tests, as glob patterns. A new acceptance criterion needs a test among them that names its ID. A change that alters or removes a test the base already had is a risk a judge sees; a test it adds is not.'),
  testBasis: z
    .array(z.string())
    .describe('The files that decide what the checks prove, such as the configuration of the test runner, as glob patterns. A change to one is a risk a judge sees.'),
  setup: z
    .array(z.string())
    .describe('The files of the setup beside the policies and the workers, such as the flows of the project, as glob patterns. A worker may change them only when the approved plan says so, and a person then accepts the result.'),
  planApproval: controlPoint.describe('The control point where the plan is approved.'),
  acceptance: controlPoint.describe('The control point where the result is accepted.'),
  // No default: a run that follows a policy without it takes the steps it took before the setting.
  host: z
    .enum(['local'])
    .describe('Where the question about the plan and about the result is published. "local" keeps them on the computer that ran the flow. Left out, nothing is published.')
    .optional(),
  candidateHost: z
    .enum(['local'])
    .describe('Where a candidate is published when it goes on to be accepted. "local" keeps it on the computer that ran the flow. Left out, no candidate is published.')
    .optional(),
  outcomeHost: z
    .enum(['local'])
    .describe('Where how a run ended is published. "local" keeps it on the computer that ran the flow. Left out, it is not published.')
    .optional(),
}).refine((chosen) => chosen.faults === undefined || chosen.checks.some(({ report }) => report !== undefined), {
  path: ['faults'],
  error: 'controlled faults need a check that names a test report',
});

const input = z
  .strictObject({
    /** What is wanted, in the words of whoever asks. With an item it may be left out, and the text of the item is the request. */
    request: z.string().min(1).optional(),
    /** The name of an item of the inbox that was taken up, which the change is started for. */
    item: z.string().min(1).optional(),
    /** The branch the change is integrated into. */
    base: z.string().min(1),
  })
  .refine(({ request, item }) => request !== undefined || item !== undefined, { path: ['request'], error: 'expected a request, or the name of an item with --item' });

const plan = z.strictObject({
  /** The commit the plan was made for. */
  base: z.string(),
  title: z.string().min(1).regex(/^[^\r\n]+$/, 'expected one line').describe('The change in one line. It becomes the title of its commits.'),
  summary: z.string().min(1).describe('What will be done and why, for a person who approves it.'),
  goal: z.string().nullable().describe('The goal the change serves, by the name of its file without .md, or null when it serves none.'),
  criteria: z.array(plannedCriterion).describe('The acceptance criteria the change adds. A change that alters no accepted behavior does not take this flow.'),
  rewords: z.array(rewording).describe('The existing acceptance criteria the change gives a new title or text. Empty when there is none.'),
  retires: z.array(retirement).describe('The existing acceptance criteria the change ends. Empty when there is none.'),
  refers: z.array(z.string()).describe('The acceptance criteria and decision records the plan builds on, by identifier, such as EXPORT-003 or DR-0007.'),
  setup: z.boolean().describe('Whether the change alters the setup: a flow, a policy or the workers.'),
  alternatives: z
    .array(z.strictObject({ title: z.string().min(1), for: z.array(z.string().min(1)).min(1), against: z.array(z.string().min(1)).min(1) }))
    .describe('The other ways the change could be made, each with what speaks for it and against it. Empty when there was no real choice.'),
  suggestions,
});

const work = z.strictObject({
  /** The commit the work started from, and the commit the runtime made of it. */
  from: z.string(),
  commit: z.string(),
  files: z.array(z.string()),
  summary: z.string().min(1).describe('What was done.'),
  suggestions,
});

const verdict = z.strictObject({
  id: z.string().describe('The acceptance ID of a criterion you are asked about.'),
  verdict: z.enum(['shown', 'not shown', 'not verified']).describe('"shown" when the result and its tests show the criterion. "not shown" when they do not, or show something else. "not verified" when you could not establish either.'),
  reason: z.string().min(1).describe('Why this is the verdict.'),
  files: z
    .array(z.string().min(1))
    .optional()
    .describe('The files the verdict was made on, from the root of the repository: the code and the tests it rests on. A verdict of "shown" needs at least one.'),
});

const answered = z.strictObject({
  fault: z.string().describe('The name of an earlier fault, as the inputs give it, such as F1.'),
  answer: z.enum(['corrected', 'not corrected']).describe('"not corrected" also when you cannot tell.'),
  reason: z.string().min(1).describe('Why this is the answer.'),
});

/** A finding of the change flow can name the items of the inbox it repeats. */
const finding = review.shape.findings.element.extend({
  repeats: z
    .array(z.string())
    .optional()
    .describe('The names of the items, from the list the task gives, that say the same as this finding. Left out or empty when none does.'),
});

/** What every review of the change flow returns. */
const reviewed = review.extend({
  findings: z.array(finding).describe('What the reviewer found. Empty when there is nothing to say.'),
  /** The names of the earlier faults the review is asked about, with a space between them. The runtime writes them. */
  faults: z.string(),
  earlier: z.array(answered).optional().describe('Only in a review of a correction: one answer for each fault under earlier in the inputs.'),
  /**
   * The name, kind and text of each item of the inbox the findings name, from the list the review was given. The
   * runtime writes it. It is left out when the findings name none.
   */
  repeated: z.array(z.strictObject({ name: z.string(), kind: z.string(), text: z.string() })).optional(),
});

/** Says what is wrong when not exactly one answer is given for each name that was asked about, and for no other. */
function exactlyOne(asked: string, given: string[], wrong: (message: string) => void, words: { one: string; answer: string; other: string }) {
  const names = asked.split(' ').filter(Boolean);
  for (const name of names) {
    const count = given.filter((each) => each === name).length;
    if (count === 0) wrong(`the ${words.one} ${name} has no ${words.answer}`);
    if (count > 1) wrong(`the ${words.one} ${name} has more than one ${words.answer}`);
  }
  for (const name of given) if (!names.includes(name)) wrong(`"${name}" is not ${words.other} the review was asked about`);
}

function checkEarlier(answer: z.infer<typeof reviewed>, context: z.RefinementCtx) {
  const wrong = (message: string) => context.addIssue({ code: 'custom', path: ['earlier'], message });
  exactlyOne(answer.faults, (answer.earlier ?? []).map(({ fault }) => fault), wrong, { one: 'earlier fault', answer: 'answer', other: 'an earlier fault' });
}

const codeReview = reviewed.superRefine(checkEarlier);

/** What a plan review returns: a review, with a verdict for each criterion it is asked about. */
const planReview = reviewed
  .extend({
    /** The acceptance IDs the verdicts are asked for, with a space between them. The runtime writes them. */
    criteria: z.string(),
    verdicts: z.array(verdict).describe('One verdict for each acceptance criterion you are asked about. A retired one gets none.'),
  })
  .superRefine((answer, context) => {
    checkEarlier(answer, context);
    const wrong = (message: string) => context.addIssue({ code: 'custom', path: ['verdicts'], message });
    exactlyOne(answer.criteria, answer.verdicts.map(({ id }) => id), wrong, { one: 'criterion', answer: 'verdict', other: 'a criterion' });
    for (const each of answer.verdicts) {
      if (each.verdict === 'shown' && (each.files?.length ?? 0) === 0) wrong(`the verdict of shown for ${each.id} names no file it was made on`);
    }
  });

const events = {
  'base.recorded': baseRecorded(policy),
  'items.read': itemsRead,
  'items.unavailable': itemsUnavailable,
  'workers.found': workersFound,
  'plan.proposed': plan,
  'plan.checked': planChecked,
  'spec.written': specWritten,
  'work.returned': work,
  'work.verified': workVerified,
  'checks.finished': checksFinished,
  'faults.finished': faultsFinished,
  'plan-review.returned': planReview,
  'code-review.returned': codeReview,
  'acceptance.carried': acceptanceCarried,
  'change.integrated': changeIntegrated,
  'base.moved': baseMoved,
  'work.discarded': workDiscarded,
  'question.published': questionPublished,
  'candidate.published': candidatePublished,
  'outcome.published': outcomePublished,
};

type Policy = z.infer<typeof policy>;
type Plan = Omit<z.infer<typeof plan>, 'suggestions'>;
/** A review as it was returned, and who made it, as the runtime recorded that. */
type Returned = {
  answer: Omit<z.infer<typeof review>, 'findings'> & {
    findings: z.infer<typeof finding>[];
    verdicts?: z.infer<typeof verdict>[] | undefined;
    earlier?: z.infer<typeof answered>[] | undefined;
  };
  by: WorkerIdentity | null;
};
type Reviews = Partial<Record<Kind, Returned>>;
/**
 * The last candidate that was reviewed and went back, as the next review of its correction needs it. Each verdict
 * and remark names the candidate it was made on, which is an earlier one for those that were kept.
 */
type Reviewed = {
  candidate: string;
  /** The faults in files that each kind of review reported, the ones it answered as not corrected among them. */
  faults: Partial<Record<Kind, Finding[]>>;
  verdicts: (z.infer<typeof verdict> & { candidate: string })[];
  remarks: (Finding & { kind: Kind; candidate: string })[];
};
/** What counts for a candidate that was brought up to date, when the base touched nothing the reviews rest on. */
type Carry = {
  /** Each review, with the candidate it was made on. */
  reviews: { kind: string; candidate: string }[];
  /** The candidate the judge's acceptance was given for. */
  accepted: string;
  /** The files that came in from the base since the reviews were made. */
  incoming: string[];
};
type Context = {
  input: z.infer<typeof input>;
  /** What is wanted: the request of the input, or the text of the item it names. */
  request: string;
  /** The items the change was started for, with why their group was taken up, or null when it was started for none. */
  items: Pick<z.infer<typeof itemsRead>, 'reason' | 'members'> | null;
  /** The kind and the text of each item that a finding of a review has named, by the name of the item. */
  named: Record<string, { kind: string; text: string }>;
  base: string;
  branch: string;
  policy: Policy;
  policyVersion: string;
  goals: { id: string; title: string; text: string }[];
  vision: string | null;
  strategy: string | null;
  specs: ListedSpec[];
  plan: Plan | null;
  /** What the plan names, written out. A base that moved can replace a text, or say that it is missing. */
  checked: Pick<z.infer<typeof planChecked>, 'goal' | 'referred'> | NonNullable<z.infer<typeof baseMoved>['texts']> | null;
  /** The tests of the base that name the criteria the plan rewords and retires, as they were when it was checked. */
  baseTests: NamingTests;
  /** What became of those tests in the candidate that was verified last, whether or not it held. */
  record: TestRecord | null;
  /** The earlier reviews and acceptance, while they count for a candidate that was brought up to date. */
  carry: Carry | null;
  /** What the next attempt at a plan or at the work has to correct. */
  feedback: string[];
  /** Why judges asked for another plan, oldest first. They are kept apart from what was wrong with an attempt. */
  reasons: string[];
  /** The commit the next round of work starts from. */
  from: string;
  verified: z.infer<typeof workVerified> | null;
  checks: z.infer<typeof checksFinished> | null;
  /** The record of the controlled faults that were tried last, on the candidate it names. */
  tried: z.infer<typeof faultsFinished> | null;
  /** The reviews of the candidate that were returned. */
  reviews: Reviews;
  /** What was wrong with the last answer of the review that is asked for again. */
  reviewFeedback: string[];
  /** Who did the last round of work, as the runtime recorded it. */
  implementedBy: WorkerIdentity | null;
  /** How many attempts at a plan did not hold, how many rounds failed, and in how many the reviews reported a fault. */
  plans: number;
  failedRounds: number;
  faultRounds: number;
  /** The faults of the last candidate that was reviewed that the implementer has been given, then or earlier. */
  given: Fault[];
  /** The files that rounds of work have changed since that candidate. */
  changed: string[];
  /** What a review of a correction starts from. Null when the reviews are of the whole change. */
  previous: Reviewed | null;
  /** Why a judge asked for a change, until the reviews of the next candidate are done. */
  judgeReason: string | null;
  /** The faults of the candidate the judge is asked about that are repeated. */
  repeated: Fault[];
  /** How the run ends, and why the runtime ends it. */
  outcome: 'integrated' | 'rejected' | 'stopped';
  reason: string;
  /** The last answer that accepted or rejected something, which how the run ended is published with. */
  judged: { by: Record<string, unknown>; reason: string } | null;
  /** What a judge rejected. */
  rejected: 'plan' | 'result' | null;
  /** The commit that was integrated. */
  integrated: string | null;
  /** The candidate that was verified last, with its base. Unlike `verified`, a moved base does not clear it. */
  lastVerified: { commit: string; base: string } | null;
  /** The candidate that was published last, and how the host names it. */
  shown: { commit: string; key: string; reference: string } | null;
};

type Event = EventOf<typeof events>;

const unread: Policy = {
  format: 1, attempts: 1, checkRounds: 1, reviewRounds: 1, planTimeoutMs: 1, workTimeoutMs: 1, reviewTimeoutMs: 1, reviews: [], checks: [], tests: [], testBasis: [], setup: [],
  planApproval: { mode: 'ask', judges: [] }, acceptance: { mode: 'ask', judges: [] },
};

const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** The reviews of the candidate, with the one an event returns. */
function returnedWith(context: Context, event: Event): Reviews {
  if (event.type === 'plan-review.returned') {
    const { criteria: _, faults: __, repeated: ___, ...answer } = ownFields(event);
    return { ...context.reviews, plan: { answer, by: event.worker ?? null } };
  }
  if (event.type === 'code-review.returned') {
    const { faults: _, repeated: __, ...answer } = ownFields(event);
    return { ...context.reviews, code: { answer, by: event.worker ?? null } };
  }
  return context.reviews;
}

/** What the reviews of this candidate are of: its correction, or null for the whole change. */
const correctionIn = (context: Context) => context.verified?.correction ?? null;

/** The earlier faults that a review of a kind is asked about. */
const earlierFor = (context: Context, kind: Kind): Finding[] => (correctionIn(context) === null ? [] : (context.previous?.faults[kind] ?? []));

/** The earlier verdicts and remarks that still count for the candidate, when its reviews are of a correction. */
function heldFor(context: Context): Pick<Reviewed, 'verdicts' | 'remarks'> {
  const correction = correctionIn(context);
  if (correction === null || context.previous === null) return { verdicts: [], remarks: [] };
  return {
    verdicts: context.previous.verdicts.filter(({ id }) => correction.kept.includes(id)),
    remarks: context.previous.remarks.filter(({ file }) => !correction.files.includes(fileOf(file))),
  };
}

/** The candidate that was reviewed, with everything that counts for it, as the review of its correction starts from it. */
function reviewedNow(context: Context, returned: Reviews): Reviewed {
  const candidate = context.verified?.candidate ?? '';
  const held = heldFor(context);
  const found = inOrder(context, returned);
  return {
    candidate,
    faults: Object.fromEntries(found.map(({ kind, answer }) => [kind, faultsOf(answer, earlierFor(context, kind)).filter((fault) => !('criterion' in fault))])),
    verdicts: [...held.verdicts, ...found.flatMap(({ answer }) => (answer.verdicts ?? []).map((each) => ({ ...each, candidate })))],
    remarks: [
      ...held.remarks,
      ...found.flatMap(({ kind, answer }) =>
        answer.findings
          .filter(({ severity }) => severity === 'remark')
          .map(({ file, line, text, repeats }) => ({ kind, candidate, file, ...(line === undefined ? {} : { line }), text, ...(repeats === undefined ? {} : { repeats }) })),
      ),
    ],
  };
}

/** The reviews that were returned, in the order the policy names them. */
const inOrder = (context: Context, returned: Reviews) =>
  context.policy.reviews.flatMap(({ kind }) => {
    const found = returned[kind];
    return found === undefined ? [] : [{ kind, ...found }];
  });

/** What the reviews say must be corrected: each fault they report, and each criterion that is not shown. */
const faultsIn = (context: Context, returned: Reviews = context.reviews): Fault[] =>
  inOrder(context, returned).flatMap(({ kind, answer }) => faultsOf(answer, earlierFor(context, kind)));

/** The faults of the reviews, with the one an event returns, parted into those that are repeated and those that are not. */
function parted(context: Context, event: Event) {
  const reported = faultsIn(context, returnedWith(context, event));
  const isRepeated = (fault: Fault) => context.given.some((earlier) => sameFault(earlier, fault, context.changed));
  return { reported, repeated: reported.filter(isRepeated), fresh: reported.filter((fault) => !isRepeated(fault)) };
}

/** The review to ask for next: the first the policy names that was not returned. */
const nextReview = (context: Context) => context.policy.reviews.find(({ kind }) => context.reviews[kind] === undefined);

/**
 * Under `changed`, each criterion the plan rewords or retires, with its old and its new text side by side. The old
 * one is that of the base the run goes by, which after a moved base can be another text, or none. A plan that
 * only adds criteria gives no such key.
 */
function changedOf(context: Context) {
  const referred: readonly { id: string; title?: string; text?: string }[] = context.checked?.referred ?? [];
  const old = (id: string) => {
    const found = referred.find((each) => each.id === id);
    return found?.title === undefined ? { missing: true as const } : { title: found.title, text: found.text };
  };
  const changed = [
    ...(context.plan?.rewords ?? []).map(({ id, title, text, behavior, reason }) => ({ id, old: old(id), new: { title, text }, behavior, reason })),
    ...(context.plan?.retires ?? []).map(({ id, reason }) => ({ id, old: old(id), retired: true as const, reason })),
  ];
  return changed.length > 0 ? { changed } : {};
}

/** Under `testsOfChanged`, the tests of the criteria the plan rewords and retires. A plan that only adds gives no such key. */
const testsOfChanged = (tests: NamingTests | TestRecord) => (tests.length > 0 ? { testsOfChanged: tests } : {});

/** Why a run stops on tests that still do not follow the criteria. */
function linkStop({ plan }: Context, event: Event): string {
  const problems = event.type === 'work.verified' ? event.linkProblems : [];
  const untestedNew = new Set((plan?.criteria ?? []).map(({ id }) => `${id}: no test names this criterion`));
  return problems.every((problem) => untestedNew.has(problem))
    ? 'A new criterion still has no test that names it, and the rounds the policy allows are used.'
    : ['The tests still do not follow the criteria, and the rounds the policy allows are used.', ...problems].join('\n');
}

/** The criteria that need a test and a verdict: those the plan adds and those it rewords. */
const promisedBy = (plan: Plan | null) => [...(plan?.criteria ?? []), ...(plan?.rewords ?? [])].map(({ id }) => id);

/** What the test report shows about each criterion, with the candidate the tests ran on, or null without a report. */
function testsOf({ checks }: Context) {
  return checks?.evidence === undefined ? null : { candidate: checks.candidate, criteria: checks.evidence.criteria };
}

/** The tests that survived the faults in code they are about. */
const survivedIn = (tests: TriedTest[]) => tests.filter(({ outcome }) => outcome === 'survived');

/** The faults that left a survivor passing, on the lines that belong to it, each in words. */
const passedFaults = (test: TriedTest, tests: TriedTest[]) =>
  test.faults
    .filter((fault) => fault.ended === 'passed' && lineBelongs(test, fault, tests))
    .map((fault) => `${fault.file}, line ${fault.line}: \`${fault.before}\` became \`${fault.after}\``);

/** What the implementer is told about those tests. */
function survivors(tests: TriedTest[]): string {
  return [
    'These tests could not be made to fail: every fault in the code they run was tried, and none made an assertion of theirs fail. Each fault below is on a line that belongs to what its test is about, and left the test passing:',
    ...survivedIn(tests).flatMap((test) => [`- "${test.name}" in ${test.file}:`, ...passedFaults(test, tests).map((fault) => `  - ${fault}`)]),
  ].join('\n');
}

/**
 * The risks of the tests that survived at the limit of failed rounds: one for each. While a failed round is left they
 * send the work back, so a result that reaches a judge holds them only at the limit.
 */
const survivorRisks = (tests: TriedTest[]) =>
  survivedIn(tests).map((test) => `No fault could make the test "${test.name}" in ${test.file} fail, and no failed round is left. These left it passing: ${passedFaults(test, tests).join('; ')}.`);

/** The risks of the tests that were not decided: one for each reason, however many tests have it. */
function undecided(tests: TriedTest[]): string[] {
  const byReason = new Map<keyof typeof REASONS, TriedTest[]>();
  for (const test of tests) {
    if (test.outcome === 'not decided' && test.reason !== undefined) byReason.set(test.reason, [...(byReason.get(test.reason) ?? []), test]);
  }
  return [...byReason].map(([reason, found]) => {
    const noun = found.length === 1 ? 'test' : 'tests';
    const files = [...new Set(found.flatMap(({ leftOut }) => leftOut ?? []))].sort();
    const named = found.map(({ file, name }) => `"${name}" in ${file}`).join('; ');
    return `It is not shown that ${found.length} ${noun} can fail. For each, ${REASONS[reason]}${files.length === 0 ? '' : `: ${files.join(', ')}`}. The ${noun}: ${named}.`;
  });
}

/** The record of the faults that the reviews and the judge of this candidate are given, or null without the setting. */
const triedFor = (context: Context) => (context.policy.faults === undefined ? null : context.tried);

/** What goes along, beside what the work goes back for, about the tests that survived at the limit. */
function survivorsAlong(context: Context): string[] {
  const tests = triedFor(context)?.tests ?? [];
  return survivedIn(tests).length === 0 ? [] : [survivors(tests)];
}

/** What the judge is told about the faults. */
function faultsEvidence(context: Context) {
  if (context.policy.faults === undefined) return 'It was not tried whether the created and altered tests can fail, because the policy does not turn controlled faults on.';
  const tried = triedFor(context);
  return tried === null || tried.tests.length === 0 ? 'The change creates and alters no test, so no fault was made.' : tried;
}

/** The task of the review that is next. It holds nothing of what another review said (CHANGE-029). */
function reviewTask(context: Context): Task {
  const next = nextReview(context);
  const kind: Kind = next?.kind ?? 'plan';
  const suggest = 'The required checks have already passed on this candidate. Under suggestions, say what would have made this review go better; a suggestion is about the process and not about the candidate.';
  const report = 'Report a fault only for something that is wrong and should be corrected before the candidate is integrated. Report anything else worth saying as a remark.';
  const correction = correctionIn(context);
  const verdictRule =
    'with its reason: "shown" when the result and the tests that name the criterion show it, "not shown" when they do not, and "not verified" when you could not establish either. With a verdict of "shown", name under files every file the verdict rests on, the code as well as the tests.';
  const corrects =
    'The candidate under since was reviewed and sent back, and this one is to correct it. Review the changes between the two, which are given to you, and not the rest of the change. You may read every file of the candidate for context.';
  const earlierRule = `Under earlier in the inputs is each fault a ${REVIEWS[kind].name} reported on the candidate under since. Under earlier in your answer, say exactly once for each whether it is "corrected" or "not corrected", with a reason; answer "not corrected" also when you cannot tell. Do not report such a fault again under findings.`;
  const asksFor = context.judgeReason === null ? [] : ['A judge asked for a change, and under judge is the reason. Report a fault when the correction does not do what the reason asks for.'];
  const whole =
    kind === 'plan'
      ? [
          'Review the changes of the candidate against the approved plan and report what you find. Hold the result against the goal and the acceptance criteria of the plan. Under changed is each existing criterion the plan rewords or retires, with its old text, its new one and the reason.',
          `Under verdicts, give exactly one verdict for each acceptance criterion the plan added or reworded, a reworded one held against its new text, and none for a retired one, ${verdictRule}`,
        ]
      : ['Review the code of the candidate for what is wrong in the code itself: faults in correctness, faults in security, and faults in how the changes fit the code around them.'];
  const part =
    kind === 'plan'
      ? [
          `Review a correction of the candidate against the approved plan and report what you find. ${corrects} Hold those changes against the goal and the acceptance criteria of the plan. Under changed is each existing criterion the plan rewords or retires, with its old text, its new one and the reason.`,
          earlierRule,
          `Under verdicts, give exactly one verdict for each acceptance criterion under verdictsFor in the inputs, a reworded one held against its new text, and none for any other, ${verdictRule}`,
        ]
      : [
          `Review a correction of the code of the candidate for what is wrong in the code itself: faults in correctness, faults in security, and faults in how the changes fit the code around them. ${corrects}`,
          earlierRule,
        ];
  const tests = testsOf(context);
  const shownBy = tests === null ? [] : ['Under tests in the inputs is each acceptance criterion the plan added or reworded, with every test that names it and its outcome, as the runtime read them from the report of the tests.'];
  const tried = triedFor(context);
  const faulted =
    tried === null
      ? []
      : [
          'Under controlledFaults in the inputs is each test the change creates or alters, with whether a fault in the code made it fail on an assertion, whether it survived, or why that was not decided, and each fault that was tried on it. A test that survived could not be made to fail by a fault in code it is about, and no failed round is left to correct it.',
        ];
  const record = context.verified?.tests ?? [];
  const followed =
    record.length === 0
      ? []
      : [
          'Under testsOfChanged in the inputs is, for each criterion the plan rewords or retires, every test of the base that names it with what became of it in the candidate, and the tests that name it and stand for none of the base.',
          ...(kind === 'plan'
            ? [
                'Hold each kept or moved test of a reworded criterion against its new text, and do not give a verdict of shown because such a test passes when the test does not show the new text.',
                'Report a fault when a test that was removed or no longer names its criterion showed behavior that an accepted criterion still promises and no remaining test shows.',
              ]
            : []),
        ];
  const objective = [...(correction === null ? whole : part), ...asksFor, ...shownBy, ...followed, ...faulted, report, suggest].join(' ');
  const candidate = context.verified?.candidate ?? '';
  const earlier = earlierFor(context, kind).map(({ file, line, text, answered: notCorrected }, index) => ({
    fault: faultName(index),
    file,
    ...(line === undefined ? {} : { line }),
    text,
    ...(notCorrected === undefined ? {} : { notCorrected }),
  }));
  const asked = promisedBy(context.plan).filter((id) => correction === null || !correction.kept.includes(id));
  // The answer is checked against the earlier faults and the criteria its task asked for.
  const binding: Record<string, string> = { candidate, faults: earlier.map(({ fault }) => fault).join(' ') };
  if (kind === 'plan') binding['criteria'] = asked.join(' ');
  const commits = context.verified?.commits ?? [];
  return {
    role: next?.role ?? '',
    objective,
    inputs: {
      candidate,
      base: context.base,
      ...(correction === null
        ? {}
        : {
            since: correction.since,
            earlier,
            ...(kind === 'plan' ? { verdictsFor: asked } : {}),
            ...(context.judgeReason === null ? {} : { judge: context.judgeReason }),
          }),
      plan: context.plan,
      ...changedOf(context),
      ...testsOfChanged(record),
      goal: context.checked?.goal ?? null,
      referred: context.checked?.referred ?? [],
      // A review of a correction is given the commits and the files since the candidate that was reviewed.
      commits: correction === null ? commits : commits.slice(commits.findIndex(({ commit }) => commit === correction.since) + 1),
      files: correction?.files ?? context.verified?.files ?? [],
      removed: correction?.removed ?? context.verified?.removed ?? [],
      checks: context.checks?.results ?? [],
      // Every criterion, also one whose earlier verdict is kept.
      ...(tests === null ? {} : { tests }),
      ...(tried === null ? {} : { controlledFaults: tried }),
      // A review has nothing of the candidate to correct, but it is told what was wrong with its last answer.
      ...(context.reviewFeedback.length > 0 ? { correct: context.reviewFeedback } : {}),
    },
    checkOutputs: fullOutputs(context.checks),
    permissions: ['read'],
    binding,
    timeoutMs: context.policy.reviewTimeoutMs,
    result: REVIEWS[kind].result,
    // A count that another review of this run raised would show that it spoke.
    withoutOwnSuggestions: true,
    // This run is not integrated yet, so none of its own findings is among them.
    openItems: true,
    runtimeFields: ['repeated'],
  };
}

/** Under `items`, what the change was started for. A change that was started without an item gives no such key. */
const itemsOf = ({ items }: Context) => (items === null ? {} : { items });

/**
 * The name, kind and text of each item that the findings of the reviews name, as a judge is shown them: those of
 * the current candidate, the remarks that are kept and the earlier faults.
 */
function repeatedIn(context: Context, shown: object[]): { name: string; kind: string; text: string }[] {
  const names = new Set(
    shown.flatMap((review) => {
      const { findings = [], earlier = [] } = review as { findings?: { repeats?: string[] }[]; earlier?: { repeats?: string[] }[] };
      return [...findings, ...earlier].flatMap(({ repeats }) => repeats ?? []);
    }),
  );
  return [...names].flatMap((name) => {
    const item = Object.hasOwn(context.named, name) ? context.named[name] : undefined;
    return item === undefined ? [] : [{ name, ...item }];
  });
}

/** Whether every check of the event passed on the candidate that was verified. */
const passedOn = (context: Context, event: Event) =>
  event.type === 'checks.finished' && event.candidate === context.verified?.candidate && event.results.every((_, index) => !hasFailed(event, index));

function planRequest(context: Context): DecisionRequest {
  const { plan, checked } = context;
  const hasGoals = context.goals.length > 0;
  const reserved = plan?.setup === true ? ['The plan alters the setup, which is what later changes are judged by.'] : [];
  const risks = [...(hasGoals && plan?.goal === null ? ['The plan names no goal that the change serves.'] : []), ...reserved];
  return {
    point: 'plan',
    title: `Approve the plan: ${plan?.title ?? ''}`,
    question: 'Is this the right change to make, and do the acceptance criteria say what it shall do?',
    options: [
      {
        id: 'approve',
        label: 'Approve',
        effect: 'The runtime writes the new criteria, the rewordings and the retirements into the specs, and a worker implements the plan.',
        for: [
          checked?.goal != null && 'title' in checked.goal ? `The plan serves a goal of the project: ${checked.goal.title}.` : 'The criteria and what the plan refers to exist and follow the rules for acceptance IDs.',
        ],
        against: [...risks, 'The result is accepted against these criteria, so a weak plan gives a weak result.'],
      },
      {
        id: 'revise',
        label: 'Revise',
        effect: 'The planner makes a new plan from your reason, and you are asked again.',
        for: ['A wrong direction is cheapest to correct before the work is done.'],
        against: ['It takes another round with the planner.'],
      },
      { id: 'reject', label: 'Reject', effect: 'The run ends as rejected, and nothing is changed.', for: ['The change should not be made.'], against: ['The request stays unmet.'] },
    ],
    evidence: {
      request: context.request,
      ...itemsOf(context),
      plan,
      ...changedOf(context),
      ...testsOfChanged(context.baseTests),
      goal: checked?.goal ?? (hasGoals ? 'The plan names none.' : 'The project has no goals, so there was nothing to hold the plan against.'),
      // A judge knows only what the request says, so the texts the plan is held against are written out.
      vision: context.vision ?? 'The project has no vision.',
      strategy: context.strategy ?? 'The project has no strategy.',
      referred: checked?.referred ?? [],
    },
    risks,
    recommendation: { option: 'approve', reason: 'The plan is complete: its goal, its criteria and what it refers to were checked against the project.' },
    binding: { plan: hashOf(plan), base: context.base },
    mode: context.policy.planApproval.mode,
    judges: judgesOf(context.policy.planApproval.judges, reserved),
    ...personRequired(context.policy.planApproval.person),
  };
}

function acceptanceRequest(context: Context): DecisionRequest {
  const faults = faultsIn(context);
  const returned = inOrder(context, context.reviews);
  const several = context.policy.reviews.length > 1;
  const verified = context.verified;
  // What the work is measured by stays with a person: the setup, the checks, and the documents that frame the work.
  const reserved = [
    ...(context.plan?.setup === true || (verified?.setup.length ?? 0) > 0 ? [`The change alters or removes the setup, so a person accepts it: ${verified?.setup.join(', ') || 'the plan says so'}.`] : []),
    ...((verified?.weakened.length ?? 0) > 0 ? [`The change alters or removes tests the base already had, so the checks may prove less than before: ${verified?.weakened.join(', ')}.`] : []),
    ...((verified?.testBasis.length ?? 0) > 0 ? [`The change alters or removes the test basis, so the checks may prove less than before: ${verified?.testBasis.join(', ')}.`] : []),
    ...((verified?.frame.length ?? 0) > 0 ? [`The change edits the vision, a goal, the milestones, the strategy or a decision record, which a person approves: ${verified?.frame.join(', ')}.`] : []),
  ];
  // A worker that reviews its own work is no second pair of eyes. The request says so without naming the worker.
  const implementer = context.implementedBy;
  const own = returned.filter(({ by }) => implementer !== null && by !== null && sameWorker(implementer, by));
  // What a plan review could not establish is not sent back, and nobody accepts it unseen.
  const unverified = (context.reviews.plan?.answer.verdicts ?? []).filter((each) => each.verdict === 'not verified');
  const risks = [
    ...(context.policy.reviews.some(({ kind }) => kind === 'plan') ? [] : ['No review held the result against the approved plan, because the policy names no plan review.']),
    ...own.map(({ kind }) => `The ${REVIEWS[kind].name} was made by the same worker as the implementer, so it is no second pair of eyes.`),
    ...(faults.length > 0 ? [`${several ? 'The reviews report' : 'The review reports'} ${faults.length} ${faults.length === 1 ? 'fault' : 'faults'} that the rounds of work did not correct.`] : []),
    ...context.repeated.map((fault) => `The worker could not correct this fault: ${writtenFault(fault)}`),
    ...unverified.map(({ id }) => `The plan review could not verify ${id}, so it is not shown that the criterion holds.`),
    ...droppedRisks(verified?.tests ?? []),
    ...survivorRisks(triedFor(context)?.tests ?? []),
    ...undecided(triedFor(context)?.tests ?? []),
    ...reserved,
  ];
  const checks = context.checks?.results.map((result) => result.name) ?? [];
  const tests = testsOf(context);
  const correction = correctionIn(context);
  const held = heldFor(context);
  // After a correction, each finding and verdict says which candidate it was made on, the kept ones among them.
  const shownAs = (kind: Kind, { earlier: answers, ...answer }: Returned['answer']) => {
    if (correction === null) return answer;
    const candidate = verified?.candidate ?? '';
    return {
      ...answer,
      findings: [
        ...answer.findings.map((finding) => ({ ...finding, candidate })),
        ...held.remarks.filter((remark) => remark.kind === kind).map(({ kind: _, ...remark }) => ({ severity: 'remark' as const, ...remark })),
      ],
      ...(answer.verdicts === undefined ? {} : { verdicts: [...answer.verdicts.map((each) => ({ ...each, candidate })), ...held.verdicts] }),
      earlier: earlierFor(context, kind).map(({ file, line, text, repeats }, index) => {
        const given = answers?.find(({ fault }) => fault === faultName(index));
        return { file, ...(line === undefined ? {} : { line }), text, ...(repeats === undefined ? {} : { repeats }), candidate: correction.since, answer: given?.answer ?? '', reason: given?.reason ?? '' };
      }),
    };
  };
  // Each review under its kind, without who made it.
  const reviewsShown = Object.fromEntries(returned.map(({ kind, answer }) => [kind, shownAs(kind, answer)]));
  const repeatedItems = repeatedIn(context, Object.values(reviewsShown));
  return {
    point: 'acceptance',
    title: `Accept the change: ${context.plan?.title ?? ''}`,
    question: `Does the result do what the approved plan says, so that it can be integrated into ${context.input.base}?`,
    options: [
      {
        id: 'accept',
        label: 'Accept',
        effect: `The runtime integrates the change into ${context.input.base} and removes its branch. It does not push.`,
        for: [
          checks.length > 0 ? `Every required check passed: ${checks.join(', ')}.` : 'No check failed, because the policy requires none.',
          'Every new and every reworded acceptance criterion has a test that names it.',
          ...(tests === null ? [] : ['The report of the tests shows that every test that names one of these criteria ran and passed on this candidate.']),
          ...(faults.length === 0 ? [`${several ? 'The reviewers' : 'The reviewer'} found nothing that must be corrected.`] : []),
        ],
        against: [...risks, `A test that names a criterion need not show it, and ${several ? 'a review' : 'one reviewer'} can be wrong.`],
      },
      {
        id: 'change',
        label: 'Change',
        effect: `The implementer does another round from your reason, and the checks and the ${several ? 'reviews' : 'review'} run again.`,
        for: [
          faults.length === 0
            ? `You may see something that the checks and ${several ? 'the reviewers' : 'the reviewer'} did not.`
            : context.repeated.length > 0
              ? 'Your reason may show the implementer how to correct what it could not.'
              : 'The faults can still be corrected.',
        ],
        against: ['It takes another round of work.'],
      },
      { id: 'reject', label: 'Reject', effect: 'The run ends as rejected, and the branch of the change is removed.', for: ['The change should not be integrated.'], against: ['The work that was done is given up.'] },
    ],
    evidence: {
      ...itemsOf(context),
      plan: context.plan,
      ...changedOf(context),
      ...testsOfChanged(verified?.tests ?? []),
      // What the plan names is written out, as it was for the judge of the plan.
      goal: context.checked?.goal ?? (context.goals.length > 0 ? 'The plan names none.' : 'The project has no goals, so there was nothing to hold the plan against.'),
      referred: context.checked?.referred ?? [],
      vision: context.vision ?? 'The project has no vision.',
      strategy: context.strategy ?? 'The project has no strategy.',
      candidate: verified?.candidate ?? '',
      base: context.base,
      commits: verified?.commits ?? [],
      files: verified?.files ?? [],
      removed: verified?.removed ?? [],
      ...(correction === null ? {} : { compared: { candidate: correction.since, files: correction.files } }),
      reviews: reviewsShown,
      // What the findings above name under repeats, as the reviewer was given it.
      ...(repeatedItems.length > 0 ? { repeatedItems } : {}),
      checks: withoutOutputs(context.checks),
      // Said also when there is nothing to show, and not as a risk: a project without a report goes on as before.
      tests: tests ?? 'No check of the policy names a test report, so no report shows that the tests of the criteria ran.',
      controlledFaults: faultsEvidence(context),
      policy: context.policy,
    },
    risks,
    recommendation:
      faults.length > 0
        ? { option: 'change', reason: `${several ? 'The reviews report' : 'The review reports'} faults that are not corrected.` }
        : { option: 'accept', reason: `Every check passed, every new and reworded criterion has a test, and ${several ? 'the reviews report' : 'the review reports'} no fault.` },
    binding: { content: verified?.content ?? '', policyVersion: context.policyVersion, plan: hashOf(context.plan) },
    mode: context.policy.acceptance.mode,
    judges: judgesOf(context.policy.acceptance.judges, reserved),
    ...personRequired(context.policy.acceptance.person),
  };
}

function sameWorker(one: WorkerIdentity, other: WorkerIdentity): boolean {
  // The effort a model reasons with is written after its name. It changes how long the model thinks and not who
  // reviews, so the same model at another effort is the same worker.
  const model = (identity: WorkerIdentity) => identity.model?.split('#')[0] ?? null;
  return one.name === other.name && one.harness === other.harness && model(one) === model(other);
}

/**
 * Who may answer. The project chooses its judges, with one limit: a change to the setup, to the checks or to the
 * documents that frame the work is for a person. Any other risk, such as a fault the workers did not correct,
 * is for the judges the policy names.
 */
function judgesOf(judges: ('person' | 'agent')[], reserved: string[]): ('person' | 'agent')[] {
  return reserved.length > 0 ? ['person'] : judges;
}

/** What the next round of work has to correct, from the event that sent the work back. */
function feedbackOf(context: Context, event: Event): string[] {
  if (event.type === 'task.failed') return event.issues;
  if (event.type === 'work.verified') return event.linkProblems;
  if (event.type === 'checks.finished') {
    return event.results.flatMap((result, index) => {
      if (!hasFailed(event, index)) return [];
      const missing = event.evidence?.check === index ? notShown(event.evidence, result.exitCode) : [];
      return [[`The check "${result.name}" (${result.run}) failed:\n${result.output}`, ...missing].join('\n')];
    });
  }
  if (event.type === 'faults.finished') return [survivors(event.tests)];
  return [];
}

/** Why a run stops on a check that still fails, with what the test report did not show when that is what failed. */
function checkStop(event: Event): string {
  const reason = 'A required check still fails, and the rounds the policy allows are used.';
  if (event.type !== 'checks.finished' || event.evidence === undefined) return reason;
  const told = notShown(event.evidence, event.results[event.evidence.check]?.exitCode ?? null);
  return [reason, ...told].join('\n');
}

/** Another round of work after one that failed, when there is one left. */
const again = { guard: 'failedRoundsLeft', target: 'implementing', reenter: true, actions: 'nextFailedRound' } as const;
const stop = (reason: string) => ({ target: 'discarding', actions: { type: 'stopWith', params: reason } }) as const;

/**
 * What a run goes on with after its base moved. The acceptance does not apply to the updated candidate when the
 * base touched something the reviews rest on; otherwise the reviews and the acceptance are kept to be carried over.
 */
function afterMove(context: Context, event: Event): Partial<Context> {
  if (event.type !== 'base.moved' || event.candidate === null) return {};
  const carry: Carry | null =
    event.affected.length > 0
      ? null
      : {
          // A base that moved before has left the reviews of the candidate they were made on.
          reviews: context.carry?.reviews ?? inOrder(context, context.reviews).map(({ kind, answer }) => ({ kind, candidate: answer.candidate })),
          accepted: context.carry?.accepted ?? context.verified?.candidate ?? '',
          incoming: [...new Set([...(context.carry?.incoming ?? []), ...event.incoming])].sort(),
        };
  // The work was accepted, so the workers have their rounds again for what the new base brings.
  return {
    base: event.base, from: event.candidate, verified: null, checks: null, reviews: {}, reviewFeedback: [], failedRounds: 0, faultRounds: 0,
    repeated: [], carry, checked: event.texts ?? context.checked,
    // The difference would mix the work of others with a correction, so the next reviews are of the whole change.
    // Nothing earlier counts for them, so a fault the implementer was given before is new when they report it.
    previous: null, judgeReason: null, given: [], changed: [],
  };
}

/** What an event that holds a plan that was checked leaves in the context. */
const checkedBy = (event: Event): Partial<Context> =>
  event.type === 'plan.checked' ? { checked: { goal: event.goal, referred: event.referred }, baseTests: event.tests, feedback: [] } : {};

/** What a review that is returned leaves in the context: the names of the items its findings repeat, and the review. */
function namedBy(context: Context, event: Event): Partial<Context> {
  if (event.type !== 'plan-review.returned' && event.type !== 'code-review.returned') return {};
  return { named: { ...context.named, ...Object.fromEntries((event.repeated ?? []).map(({ name, kind, text }) => [name, { kind, text }])) } };
}

const reviewBy = (context: Context, event: Event): Partial<Context> => ({ reviews: returnedWith(context, event), reviewFeedback: [] });

/** What changes when the reviews go to a judge. What they report for the first time was not given to the implementer. */
function judgedBy(context: Context, event: Event): Partial<Context> {
  // The last review was kept before this, and is counted once.
  const { repeated } = parted(context, event);
  return { given: repeated, changed: [], repeated, judgeReason: null };
}

/** Whether the reviews, with the one an event returns, send the work back and not on to be decided. */
const sentBack = (context: Context, event: Event) => parted(context, event).fresh.length > 0 && context.faultRounds + 1 < context.policy.reviewRounds;

/** The candidate that goes on to be decided, as it is published. */
function candidatePublication(context: Context) {
  return {
    host: context.policy.candidateHost ?? '',
    flow: 'change' as const,
    title: context.plan?.title ?? '',
    summary: context.plan?.summary ?? '',
    candidate: { name: context.branch, commit: context.verified?.candidate ?? '' },
    base: { name: context.input.base, commit: context.base },
    commits: context.verified?.commits ?? [],
    files: context.verified?.files ?? [],
  };
}

/** How the run ends, as it is published. A run that stopped names nobody who decided. */
function outcomePublication(context: Context) {
  const { outcome, judged, rejected, integrated } = context;
  return {
    host: context.policy.outcomeHost ?? '',
    flow: 'change' as const,
    outcome,
    base: context.input.base,
    ...(outcome === 'stopped' || judged === null ? { reason: context.reason } : { reason: judged.reason, by: judged.by }),
    ...(outcome === 'rejected' && rejected !== null ? { rejected } : {}),
    ...(outcome === 'integrated' && integrated !== null ? { integrated } : {}),
    candidate: context.lastVerified,
    published: context.shown,
  };
}

/** What a judge's answer leaves for the publication of how the run ended. */
const judgedAs = (event: Event): Partial<Context> => (event.type === 'decision.answered' ? { judged: { by: { ...event.by }, reason: event.reason } } : {});

/**
 * Whether the reviews, with the one an event returns, go to a judge who is to be asked, under a policy that names a
 * host for the question. The request is computed from the context as the transition will leave it.
 */
function publishesAcceptance(context: Context, event: Event): boolean {
  if (context.policy.host === undefined) return false;
  if (sentBack(context, event)) return false;
  const kept = { ...context, ...namedBy(context, event), ...reviewBy(context, event) };
  return asksJudge(acceptanceRequest({ ...kept, ...judgedBy(kept, event) }));
}

/** What follows when a review is returned. Every review is made before anything goes back. */
const afterReview = (name: string) => [
  { guard: 'moreReviews', target: 'reviewing', reenter: true, description: `${name}: another review follows`, meta: { label: 'next review' }, actions: ['keepNamed', 'keepReview'] } as const,
  // Before the ways to a judge below, which are taken when nothing is to be published. A candidate comes first.
  { guard: 'publishesCandidate', target: 'publishingCandidate', description: `${name}, the last: the result is to be decided, and the policy names a host for candidates`, meta: { label: 'show candidate' }, actions: ['keepNamed', 'keepReview', 'judgeReviews'] } as const,
  { guard: 'publishesAcceptance', target: 'publishingAcceptance', description: `${name}, the last: a judge is to be asked, and the policy names a host`, meta: { label: 'to publish' }, actions: ['keepNamed', 'keepReview', 'judgeReviews'] } as const,
  { guard: 'noFaults', target: 'accepting', description: `${name}, the last: no faults`, meta: { label: 'no faults' }, actions: ['keepNamed', 'keepReview', 'judgeReviews'] } as const,
  { guard: 'allRepeated', target: 'accepting', description: `${name}, the last: only repeated faults`, meta: { label: 'repeated faults' }, actions: ['keepNamed', 'keepReview', 'judgeReviews'] } as const,
  { guard: 'faultRoundsLeft', target: 'implementing', description: `${name}, the last: new faults, rounds with faults left`, meta: { label: 'new faults, again' }, actions: ['keepNamed', 'sendFaults'] } as const,
  // The workers did not agree within the limit, so a judge sees the result with its faults.
  { target: 'accepting', description: `${name}, the last: new faults, limit of rounds with faults reached`, meta: { label: 'new faults, limit' }, actions: ['keepNamed', 'keepReview', 'judgeReviews'] } as const,
];

const machine = setup({
  types: {} as { context: Context; input: z.infer<typeof input>; events: Event },
  actions: {
    ...effects, ...baseEffect, ...takenEffect, ...rolesEffect, ...planEffect, ...specEffect, ...verifyEffect, ...checksEffect, ...faultsEffect, ...carryEffect, ...integrateEffect, ...discardEffect, ...questionEffect, ...candidatePublicationEffect, ...outcomePublicationEffect,
    // A worker that failed its task still has to correct what it was asked to, so that is kept.
    nextFailedRound: assign(({ context, event }) => ({ failedRounds: context.failedRounds + 1, feedback: event.type === 'task.failed' ? [...context.feedback, ...feedbackOf(context, event)] : feedbackOf(context, event) })),
    // The last review sends the work back, with the faults of all of them that are not repeated. Every fault it
    // reports has then been given to the implementer, now or earlier.
    sendFaults: assign(({ context, event }) => {
      const { reported, fresh } = parted(context, event);
      return {
        faultRounds: context.faultRounds + 1, feedback: [...fresh.map(writtenFault), ...survivorsAlong(context)], given: reported, changed: [], repeated: [],
        previous: reviewedNow(context, returnedWith(context, event)), judgeReason: null,
      };
    }),
    judgeReviews: assign(({ context, event }) => judgedBy(context, event)),
    // Work that goes back keeps what became of the tests, for the implementer.
    keepRecord: assign(({ event }) => (event.type === 'work.verified' ? { record: event.tests } : {})),
    keepReview: assign(({ context, event }) => reviewBy(context, event)),
    // What a finding names is kept while the run lasts, for a remark or a fault that counts for a later candidate.
    keepNamed: assign(({ context, event }) => namedBy(context, event)),
    keepBase: assign(({ event }) => {
      if (event.type !== 'base.recorded') return {};
      const { base, branch, policy, policyVersion, goals, vision, strategy, specs } = event;
      return { base, branch, policy, policyVersion, goals, vision, strategy, specs };
    }),
    stopWith: assign((_, reason: string) => ({ outcome: 'stopped' as const, reason })),
    keepVerified: assign(({ event }) => (event.type === 'work.verified' ? { lastVerified: { commit: event.candidate, base: event.base } } : {})),
    keepShown: assign(({ context, event }) =>
      event.type === 'candidate.published' ? { shown: { commit: context.verified?.candidate ?? '', key: event.key, reference: event.reference } } : {},
    ),
  },
  guards: {
    forItem: ({ context }) => context.input.item !== undefined,
    plansLeft: ({ context }) => context.plans + 1 < context.policy.attempts,
    failedRoundsLeft: ({ context }) => context.failedRounds + 1 < context.policy.checkRounds,
    faultRoundsLeft: ({ context }) => context.faultRounds + 1 < context.policy.reviewRounds,
    allRepeated: ({ context, event }) => parted(context, event).fresh.length === 0,
    planHolds: ({ event }) => event.type === 'plan.checked' && event.problems.length === 0,
    publishesPlan: ({ context, event }) =>
      context.policy.host !== undefined &&
      event.type === 'plan.checked' &&
      event.problems.length === 0 &&
      asksJudge(planRequest({ ...context, ...checkedBy(event) })),
    publishesAcceptance: ({ context, event }) => publishesAcceptance(context, event),
    publishesCandidate: ({ context, event }) => context.policy.candidateHost !== undefined && !sentBack(context, event),
    // Once the candidate is published the context holds the reviews, as the step that asks will see them.
    asksAboutResult: ({ context }) => context.policy.host !== undefined && asksJudge(acceptanceRequest(context)),
    publishesOutcome: ({ context }) => context.policy.outcomeHost !== undefined,
    wasIntegrated: ({ context }) => context.outcome === 'integrated',
    workHolds: ({ event }) => event.type === 'work.verified' && event.specProblems.length === 0 && event.linkProblems.length === 0,
    specsBroken: ({ event }) => event.type === 'work.verified' && event.specProblems.length > 0,
    rejectedByJudge: ({ context }) => context.outcome === 'rejected',
    checksPassed: ({ context, event }) => passedOn(context, event),
    carries: ({ context, event }) => context.carry !== null && passedOn(context, event),
    checksPassedWithFaults: ({ context, event }) => context.policy.faults !== undefined && passedOn(context, event),
    faultsOfCandidate: ({ context, event }) => event.type === 'faults.finished' && event.candidate === context.verified?.candidate && survivedIn(event.tests).length === 0,
    survivedOnCandidate: ({ context, event }) =>
      event.type === 'faults.finished' && event.candidate === context.verified?.candidate && context.failedRounds + 1 < context.policy.checkRounds,
    survivedAtLimit: ({ context, event }) => event.type === 'faults.finished' && event.candidate === context.verified?.candidate,
    // A log that says something else was carried over than the run had is refused when it is replayed.
    carriedAsRecorded: ({ context, event }) =>
      event.type === 'acceptance.carried' &&
      event.candidate === context.verified?.candidate &&
      event.acceptance.candidate === context.carry?.accepted &&
      isDeepStrictEqual(event.reviews, context.carry.reviews) &&
      isDeepStrictEqual(event.incoming, context.carry.incoming),
    moreReviews: ({ context, event }) => {
      const returned = returnedWith(context, event);
      return context.policy.reviews.some(({ kind }) => returned[kind] === undefined);
    },
    noFaults: ({ context, event }) => faultsIn(context, returnedWith(context, event)).length === 0,
    upToDate: ({ event }) => event.type === 'base.moved' && event.candidate !== null,
    policyChanged: ({ context, event }) => event.type === 'base.moved' && event.policyVersion !== context.policyVersion,
    chose: ({ event }, option: string) => event.type === 'decision.answered' && event.option === option,
  },
}).createMachine({
  id: 'change',
  version: CHANGE_VERSION,
  description: 'Takes a change from a request to an integrated result.',
  context: ({ input }) => ({
    input, request: input.request ?? '', items: null, named: {}, base: '', branch: '', policy: unread, policyVersion: '', goals: [], vision: null, strategy: null, specs: [], plan: null, checked: null, baseTests: [], record: null,
    carry: null, feedback: [], reasons: [], from: '', verified: null, checks: null, tried: null, reviews: {}, reviewFeedback: [], implementedBy: null, plans: 0, failedRounds: 0, faultRounds: 0, given: [], changed: [], previous: null, judgeReason: null, repeated: [], outcome: 'stopped', reason: '',
    judged: null, rejected: null, integrated: null, lastVerified: null, shown: null,
  }),
  initial: 'recording',
  states: {
    recording: {
      description: 'records the base, the policy of the base, the goals, the vision and the strategy the project has, and a list of its specs',
      meta: { label: 'records the base and the project' },
      entry: { type: 'base', params: ({ context }) => ({ base: context.input.base, policy: POLICY_PATH }) },
      on: {
        'base.recorded': [
          { guard: 'forItem', target: 'taking', description: 'recorded, and the change is for an item', meta: { label: 'for an item' }, actions: 'keepBase' },
          { target: 'staffing', description: 'recorded', actions: 'keepBase' },
        ],
      },
    },
    taking: {
      description: 'reads the item the change is for and those that say the same from the logs, and finds out whether they were taken up',
      meta: { label: 'reads the item the change is for' },
      entry: { type: 'taken', params: ({ context }) => ({ item: context.input.item ?? '' }) },
      on: {
        'items.read': {
          target: 'staffing',
          description: 'taken up',
          actions: assign(({ context, event }) => {
            if (event.type !== 'items.read') return {};
            const { named, members, reason } = event;
            return { items: { reason, members }, request: context.input.request ?? members.find(({ item }) => item === named)?.text ?? '' };
          }),
        },
        'items.unavailable': [
          {
            guard: 'publishesOutcome',
            target: 'publishingOutcome',
            description: 'not found, or not taken up, and the policy names a host for how a run ended', meta: { label: 'not taken up' },
            actions: assign(({ event }) => (event.type === 'items.unavailable' ? { reason: event.reason } : {})),
          },
          { target: 'stopped', description: 'not found, or not taken up', meta: { label: 'not taken up' } },
        ],
      },
    },
    staffing: {
      description: 'checks that the planner, the implementer and each review have a worker',
      meta: { label: 'checks that every role has a worker' },
      entry: { type: 'roles', params: ({ context }) => ({ roles: [...new Set(['planner', 'implementer', ...context.policy.reviews.map(({ role }) => role)])] }) },
      on: {
        'workers.found': { target: 'planning', description: 'every role has a worker', meta: { label: 'workers found' } },
      },
    },
    planning: {
      description: 'reads the request and the documentation, and proposes a plan with acceptance criteria',
      meta: { label: 'proposes a plan with acceptance criteria' },
      entry: {
        type: 'task',
        params: ({ context }): Task => ({
          role: 'planner',
          objective: [
            'Propose a plan for the change that is requested. Read the vision, the goals, the strategy and the decisions of the project first. Under specs is a list of the existing specs, each with its file, title, purpose, prefix and highest acceptance ID, and what is wrong with it when it cannot be read in full. Choose the spec, the prefix and the number of each criterion from that list, and read a spec whose behavior the change touches. Name the goal the change serves, or say that it serves none. State what the change shall do as acceptance criteria, each one behavior that can hold or fail on its own. Every criterion must be unique among the new and the accepted ones: two cases with the same outcome are one criterion, what follows from other criteria gets none, and a criterion that speaks of the same situation as an existing one rewords or retires that one. Put new criteria under criteria, an existing one with its new title and text and the reason under rewords, saying under behavior whether the behavior changes or only the text is corrected, and one that no longer holds with the reason under retires. Each of the three may be empty, but not all of them. Name the criteria and decision records you build on. When there was a real choice, give the alternatives with what speaks for and against each.',
            ...(context.reasons.length > 0 ? ['A judge asked for another plan. Under previous is the plan you proposed last, and under reasons is why judges asked for another, oldest first. Change what the reasons ask for and keep the rest.'] : []),
            ...(context.items === null
              ? []
              : ['The change was started for items of the inbox that were taken up. Under items is each of them, all saying the same, and the reason the judge gave for taking them up, which can say how far the work should go.']),
            'Under suggestions, say what would have made this planning go better; a suggestion is about the process and not about the change.',
          ].join(' '),
          inputs: {
            request: context.request,
            ...itemsOf(context),
            candidate: context.base,
            base: context.base,
            goals: context.goals,
            // The runtime hands over the texts a plan is held against, so the planner does not have to look them up.
            vision: context.vision,
            strategy: context.strategy,
            specs: context.specs,
            ...(context.reasons.length > 0 ? { previous: context.plan, reasons: context.reasons } : {}),
            correct: context.feedback,
          },
          permissions: ['read'],
          binding: { base: context.base },
          timeoutMs: context.policy.planTimeoutMs,
          result: 'plan.proposed',
        }),
      },
      on: {
        'plan.proposed': {
          target: 'checkingPlan',
          description: 'a plan in the form that was asked for', meta: { label: 'a plan' },
          actions: assign(({ event }) => {
            if (event.type !== 'plan.proposed') return {};
            const { suggestions: _, ...proposed } = ownFields(event);
            return { plan: proposed, checked: null };
          }),
        },
        'task.failed': [
          {
            guard: 'plansLeft',
            target: 'planning',
            reenter: true,
            description: 'no valid plan, attempts left', meta: { label: 'no plan, again' },
            // The planner is told why the attempt failed, with what it was already asked to correct.
            actions: assign(({ context, event }) => ({ plans: context.plans + 1, feedback: [...context.feedback, ...(event.type === 'task.failed' ? event.issues : [])] })),
          },
          { ...stop('The planner gave no valid plan within the attempts the policy allows.'), description: 'no valid plan, attempt limit reached', meta: { label: 'no plan, limit' } },
        ],
      },
    },
    checkingPlan: {
      description: 'checks the goal, the criteria and what the plan refers to against the project, and writes out what a judge needs',
      meta: { label: 'checks the plan against the project' },
      entry: {
        type: 'plan',
        params: ({ context }) => ({
          base: context.base,
          goal: context.plan?.goal ?? null,
          refers: context.plan?.refers ?? [],
          criteria: context.plan?.criteria ?? [],
          rewords: context.plan?.rewords ?? [],
          retires: context.plan?.retires ?? [],
          tests: context.policy.tests,
        }),
      },
      on: {
        'plan.checked': [
          {
            guard: 'publishesPlan',
            target: 'publishingPlan',
            description: 'in order, a judge is to be asked, and the policy names a host', meta: { label: 'to publish' },
            actions: assign(({ event }) => checkedBy(event)),
          },
          {
            guard: 'planHolds',
            target: 'approving',
            description: 'in order',
            actions: assign(({ event }) => checkedBy(event)),
          },
          {
            guard: 'plansLeft',
            target: 'planning',
            description: 'not in order, attempts left', meta: { label: 'not in order, again' },
            actions: assign(({ context, event }) => ({ plans: context.plans + 1, feedback: event.type === 'plan.checked' ? event.problems : [] })),
          },
          { ...stop('The plan did not hold against the project within the attempts the policy allows.'), description: 'not in order, attempt limit reached', meta: { label: 'not in order, limit' } },
        ],
      },
    },
    publishingPlan: {
      description: 'publishes the question about the plan to the host, once',
      meta: { label: 'publishes the question about the plan' },
      entry: { type: 'question', params: ({ context }) => ({ host: context.policy.host ?? '', request: planRequest(context) }) },
      on: {
        'question.published': { target: 'approving', description: 'published' },
      },
    },
    approving: {
      description: 'approves the plan, asks for another, or rejects the change',
      meta: { label: 'approves the plan' },
      entry: { type: 'decision', params: ({ context }) => planRequest(context) },
      on: {
        'decision.answered': [
          { guard: { type: 'chose', params: 'approve' }, target: 'specifying', description: 'approve' },
          {
            guard: { type: 'chose', params: 'revise' },
            target: 'planning',
            description: 'revise',
            // A judge who asks for another plan is not an attempt that failed, and the planner gets its attempts again.
            actions: assign(({ context, event }) => ({ plans: 0, feedback: [], reasons: event.type === 'decision.answered' ? [...context.reasons, event.reason] : context.reasons })),
          },
          { target: 'discarding', description: 'reject', actions: assign(({ event }) => ({ ...judgedAs(event), outcome: 'rejected' as const, rejected: 'plan' as const, reason: 'A judge rejected the plan.' })) },
        ],
      },
    },
    specifying: {
      description: 'writes the approved new, reworded and retired criteria into the specs, on the branch of the change',
      meta: { label: 'writes the criteria into the specs' },
      entry: {
        type: 'spec',
        params: ({ context }) => ({
          base: context.base,
          branch: context.branch,
          title: context.plan?.title ?? '',
          criteria: context.plan?.criteria ?? [],
          rewords: context.plan?.rewords ?? [],
          retires: context.plan?.retires ?? [],
        }),
      },
      on: {
        'spec.written': { target: 'implementing', description: 'written', actions: assign(({ event }) => (event.type === 'spec.written' ? { from: event.commit } : {})) },
      },
    },
    implementing: {
      description: 'implements the plan with its tests, in a directory of its own',
      meta: { label: 'implements the plan with its tests' },
      entry: {
        type: 'task',
        params: ({ context }): Task => ({
          role: 'implementer',
          objective: [
            'Implement the approved plan. The specs already hold its acceptance criteria, and under changed is each one it rewords or retires, with its old text. Write the code and a test for each new and each reworded criterion; the name of the test contains the acceptance ID. No test may name a retired criterion.',
            ...(changesOf(context.plan).length === 0
              ? []
              : [
                  'Under testsOfChanged are the tests that name a criterion the plan rewords or retires, or, after a verification, what became of each of them. A reworded criterion whose behavior changes needs a test that names it and whose text, apart from its name, no test of the base has; a new name alone is not enough.',
                ]),
            'Update the documentation the change affects. Under suggestions, say what would have made this work go better; a suggestion is about the process and not about the change.',
          ].join(' '),
          inputs: {
            from: context.from,
            branch: context.branch,
            title: context.plan?.title ?? '',
            protected: ['docs/specs/**', ...(context.plan?.setup === true ? [] : [...SETUP, ...context.policy.setup])],
            plan: context.plan,
            ...changedOf(context),
            ...testsOfChanged(context.record ?? context.baseTests),
            goal: context.checked?.goal ?? null,
            referred: context.checked?.referred ?? [],
            correct: context.feedback,
          },
          permissions: ['read', 'write'],
          binding: { from: context.from },
          timeoutMs: context.policy.workTimeoutMs,
          result: 'work.returned',
        }),
      },
      on: {
        'work.returned': {
          target: 'verifying',
          description: 'the runtime committed the changes', meta: { label: 'committed' },
          // A new candidate of a worker was neither reviewed nor accepted, whatever was carried over before it.
          actions: assign(({ context, event }) =>
            event.type === 'work.returned' ? { from: event.commit, implementedBy: event.worker ?? null, carry: null, changed: [...context.changed, ...event.files] } : {},
          ),
        },
        'task.failed': [
          { ...again, description: 'no valid result, failed rounds left', meta: { label: 'no result, again' } },
          { ...stop('The implementer gave no valid result within the rounds the policy allows.'), description: 'no valid result, limit of failed rounds reached', meta: { label: 'no result, limit' } },
        ],
      },
    },
    verifying: {
      description: 'verifies the specs of the candidate, that every new and reworded criterion has a test that names it, that changed behavior has a test the base did not have, and that no test names a retired one, records what became of the tests of the reworded and retired ones, and finds what a correction changed',
      meta: { label: 'verifies the specs and the tests' },
      entry: {
        type: 'verify',
        params: ({ context }) => ({
          base: context.base,
          candidate: context.from,
          needTest: promisedBy(context.plan),
          changes: changesOf(context.plan),
          tests: context.policy.tests,
          testBasis: context.policy.testBasis,
          setup: [...SETUP, ...context.policy.setup],
          previous:
            context.previous === null
              ? null
              : {
                  candidate: context.previous.candidate,
                  verdicts: context.previous.verdicts.flatMap(({ id, verdict, candidate, files = [] }) => (verdict === 'shown' ? [{ id, candidate, files }] : [])),
                },
        }),
      },
      on: {
        'work.verified': [
          {
            guard: 'workHolds',
            target: 'testing',
            description: 'in order',
            actions: assign(({ event }) => {
              if (event.type !== 'work.verified') return {};
              return { verified: ownFields(event), lastVerified: { commit: event.candidate, base: event.base }, record: event.tests, checks: null, reviews: {}, reviewFeedback: [] };
            }),
          },
          {
            guard: 'specsBroken',
            target: 'discarding',
            actions: ['keepVerified', { type: 'stopWith', params: 'The specs of the candidate do not hold, and a worker may not change a spec.' }],
            description: 'the specs do not hold', meta: { label: 'specs do not hold' },
          },
          {
            guard: 'failedRoundsLeft',
            target: 'implementing',
            actions: ['nextFailedRound', 'keepRecord', 'keepVerified'],
            description: 'a criterion without a test, failed rounds left', meta: { label: 'no test, again' },
          },
          { target: 'discarding', actions: ['keepVerified', { type: 'stopWith', params: ({ context, event }) => linkStop(context, event) }], description: 'a criterion without a test, limit of failed rounds reached', meta: { label: 'no test, limit' } },
        ],
      },
    },
    testing: {
      description: 'runs the required checks on the candidate and records the evidence',
      meta: { label: 'runs the required checks' },
      entry: { type: 'checks', params: ({ context }) => ({ candidate: context.verified?.candidate ?? '', checks: context.policy.checks, criteria: promisedBy(context.plan), environment: context.policy.environment }) },
      on: {
        'checks.finished': [
          {
            guard: 'carries',
            target: 'carrying',
            description: 'every check passed, and the reviews are carried over', meta: { label: 'passed, carried over' },
            actions: assign(({ event }) => {
              if (event.type !== 'checks.finished') return {};
              return { checks: ownFields(event) };
            }),
          },
          {
            guard: 'checksPassedWithFaults',
            target: 'probing',
            description: 'every check passed, and controlled faults are on', meta: { label: 'passed, faults on' },
            actions: assign(({ event }) => {
              if (event.type !== 'checks.finished') return {};
              return { checks: ownFields(event) };
            }),
          },
          {
            guard: 'checksPassed',
            target: 'reviewing',
            description: 'every check passed',
            actions: assign(({ event }) => {
              if (event.type !== 'checks.finished') return {};
              return { checks: ownFields(event) };
            }),
          },
          { ...again, description: 'a check failed, failed rounds left', meta: { label: 'failed, again' } },
          { target: 'discarding', actions: { type: 'stopWith', params: ({ event }) => checkStop(event) }, description: 'a check failed, limit of failed rounds reached', meta: { label: 'failed, limit' } },
        ],
      },
    },
    probing: {
      description: 'tries small faults in the changed code on each test the change creates or alters, and records which of them can fail',
      meta: { label: 'tries small faults on the new tests' },
      entry: {
        type: 'faults',
        params: ({ context }) => ({
          base: context.base,
          candidate: context.verified?.candidate ?? '',
          tests: context.policy.tests,
          testBasis: context.policy.testBasis,
          changed: changedCriteria(context.plan),
          setting: context.policy.faults!,
          report: context.policy.checks.find(({ report }) => report !== undefined)!.report!,
          environment: context.policy.environment,
        }),
      },
      on: {
        'faults.finished': [
          {
            guard: 'faultsOfCandidate',
            target: 'reviewing',
            description: 'no test survived',
            actions: assign(({ event }) => (event.type === 'faults.finished' ? { tried: ownFields(event) } : {})),
          },
          // A test that survived a fault in the code it is about sends the work back, while a failed round is left.
          { guard: 'survivedOnCandidate', target: 'implementing', actions: 'nextFailedRound', description: 'a test survived a fault in the code it is about, failed rounds left', meta: { label: 'survived, again' } },
          // At the limit it is a doubt about a test and no broken build: the reviews follow, and a judge is asked.
          {
            guard: 'survivedAtLimit',
            target: 'reviewing',
            actions: assign(({ event }) => (event.type === 'faults.finished' ? { tried: ownFields(event) } : {})),
            description: 'a test survived a fault in the code it is about, limit of failed rounds reached', meta: { label: 'survived, limit' },
          },
        ],
      },
    },
    carrying: {
      description: 'carries the earlier reviews and acceptance over to the updated candidate, and records why',
      meta: { label: 'carries the reviews over' },
      entry: {
        type: 'carry',
        params: ({ context }) => ({
          candidate: context.verified?.candidate ?? '',
          reviews: context.carry?.reviews ?? [],
          accepted: context.carry?.accepted ?? '',
          incoming: context.carry?.incoming ?? [],
        }),
      },
      on: {
        'acceptance.carried': { guard: 'carriedAsRecorded', target: 'integrating', description: 'carried over' },
      },
    },
    reviewing: {
      description: 'makes the reviews the policy names of the result or of its correction, one after the other, read-only',
      meta: { label: 'makes the reviews the policy names' },
      entry: { type: 'task', params: ({ context }) => reviewTask(context) },
      on: {
        'plan-review.returned': afterReview('the plan review'),
        'code-review.returned': afterReview('the code review'),
        'task.failed': [
          {
            guard: 'failedRoundsLeft',
            target: 'reviewing',
            reenter: true,
            description: 'no valid review, failed rounds left: it is asked for again', meta: { label: 'no review, again' },
            // Only the review that failed is asked for again: those that were returned are kept.
            actions: assign(({ context, event }) => ({
              failedRounds: context.failedRounds + 1,
              reviewFeedback: event.type === 'task.failed' && event.reason !== 'worker-failed' ? event.issues : context.reviewFeedback,
            })),
          },
          {
            target: 'discarding',
            description: 'no valid review, limit of failed rounds reached', meta: { label: 'no review, limit' },
            actions: {
              type: 'stopWith',
              params: ({ context }) => `The ${REVIEWS[nextReview(context)?.kind ?? 'plan'].name} gave no valid result within the rounds the policy allows.`,
            },
          },
        ],
      },
    },
    publishingCandidate: {
      description: 'publishes the candidate to the host, once',
      meta: { label: 'publishes the candidate' },
      entry: { type: 'candidatePublication', params: ({ context }) => candidatePublication(context) },
      on: {
        'candidate.published': [
          { guard: 'asksAboutResult', target: 'publishingAcceptance', description: 'published, a judge is to be asked, and the policy names a host', meta: { label: 'to publish' }, actions: 'keepShown' },
          { target: 'accepting', description: 'published', actions: 'keepShown' },
        ],
      },
    },
    publishingAcceptance: {
      description: 'publishes the question about the result to the host, once',
      meta: { label: 'publishes the question' },
      entry: { type: 'question', params: ({ context }) => ({ host: context.policy.host ?? '', request: acceptanceRequest(context) }) },
      on: {
        'question.published': { target: 'accepting', description: 'published' },
      },
    },
    accepting: {
      description: 'accepts the result, asks for a change, or rejects it',
      meta: { label: 'accepts the result' },
      entry: { type: 'decision', params: ({ context }) => acceptanceRequest(context) },
      on: {
        'decision.answered': [
          { guard: { type: 'chose', params: 'accept' }, target: 'integrating', description: 'accept', actions: assign(({ event }) => judgedAs(event)) },
          {
            guard: { type: 'chose', params: 'change' },
            target: 'implementing',
            description: 'change',
            // A judge who asks for a change gives the workers their rounds again.
            // The faults the reviews still reported go along, so the implementer knows what the judge read.
            actions: assign(({ context, event }) => ({
              failedRounds: 0,
              faultRounds: 0,
              given: faultsIn(context),
              repeated: [],
              previous: reviewedNow(context, context.reviews),
              judgeReason: event.type === 'decision.answered' ? event.reason : null,
              feedback: event.type === 'decision.answered' ? [`The judge asked for a change: ${event.reason}`, ...faultsIn(context).map(writtenFault), ...survivorsAlong(context)] : [],
            })),
          },
          { target: 'discarding', description: 'reject', actions: assign(({ event }) => ({ ...judgedAs(event), outcome: 'rejected' as const, rejected: 'result' as const, reason: 'A judge rejected the result.' })) },
        ],
      },
    },
    integrating: {
      description: 'integrates the candidate that was accepted into the base, and removes the branch of the change',
      meta: { label: 'integrates the accepted candidate' },
      entry: {
        type: 'integrate',
        params: ({ context }) => ({
          baseName: context.input.base,
          base: context.base,
          candidate: context.verified?.candidate ?? '',
          branch: context.branch,
          policy: POLICY_PATH,
          goal: context.plan?.goal ?? null,
          refers: context.plan === null ? [] : refersOf(context.plan),
        }),
      },
      on: {
        'change.integrated': [
          {
            guard: 'publishesOutcome',
            target: 'publishingOutcome',
            description: 'integrated, and the policy names a host for how a run ended', meta: { label: 'to publish' },
            actions: assign(({ event }) => (event.type === 'change.integrated' ? { outcome: 'integrated' as const, integrated: event.commit } : {})),
          },
          { target: 'integrated', description: 'integrated' },
        ],
        'base.moved': [
          // The run follows the policy of the base it recorded. It does not go on, or integrate, under a policy the base no longer has.
          { guard: 'policyChanged', ...stop('The policy of this flow changed on the base while the change was under way, so the run cannot go on under the policy it recorded.'), description: 'the base moved, and its policy changed', meta: { label: 'policy changed' } },
          {
            guard: 'upToDate',
            target: 'verifying',
            description: 'the base moved: the change is brought up to date, and is verified and checked again', meta: { label: 'base moved' },
            actions: assign(({ context, event }) => afterMove(context, event)),
          },
          { ...stop('The base moved, and the change could not be brought up to date with it.'), description: 'the base moved, and the two cannot be brought together', meta: { label: 'cannot be joined' } },
        ],
      },
    },
    discarding: {
      description: 'removes the branch of the change',
      entry: { type: 'discard', params: ({ context }) => ({ branch: context.branch, reason: context.reason }) },
      on: {
        'work.discarded': [
          { guard: 'publishesOutcome', target: 'publishingOutcome', description: 'the branch is removed, and the policy names a host for how a run ended', meta: { label: 'to publish' } },
          { guard: 'rejectedByJudge', target: 'rejected', description: 'a judge rejected it' },
          { target: 'stopped', description: 'the run could not go on', meta: { label: 'could not go on' } },
        ],
      },
    },
    publishingOutcome: {
      description: 'publishes how the run ended to the host, once',
      meta: { label: 'publishes how the run ended' },
      entry: { type: 'outcomePublication', params: ({ context }) => outcomePublication(context) },
      on: {
        'outcome.published': [
          { guard: 'wasIntegrated', target: 'integrated', description: 'published, integrated', meta: { label: 'integrated' } },
          { guard: 'rejectedByJudge', target: 'rejected', description: 'published, rejected', meta: { label: 'rejected' } },
          { target: 'stopped', description: 'published, stopped', meta: { label: 'stopped' } },
        ],
      },
    },
    integrated: { type: 'final' },
    rejected: { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const change = defineFlow({
  machine,
  input,
  events,
  accepted: {
    state: 'integrated',
    binding: (context: Context) => ({ content: context.verified?.content ?? '', policyVersion: context.policyVersion }),
  },
  parts: [
    { title: 'Start', label: 'finds the item and the workers', description: 'The runtime finds out what the change is about and who does the work.', steps: ['recording', 'taking', 'staffing'] },
    { title: 'Plan', label: 'a plan is made and approved', description: 'A worker proposes a plan, the runtime checks it against the project, and a judge approves it.', steps: ['planning', 'checkingPlan', 'publishingPlan', 'approving'] },
    { title: 'Build', label: 'the plan is implemented and checked', description: 'The runtime writes the plan into the specs, a worker implements it, and the runtime verifies and checks the result.', steps: ['specifying', 'implementing', 'verifying', 'testing', 'probing'] },
    { title: 'Review', label: 'the result is reviewed and accepted', description: 'Workers review the result, and a judge accepts it.', steps: ['reviewing', 'publishingCandidate', 'publishingAcceptance', 'accepting'] },
    { title: 'Integrate', label: 'integrates the result, or ends the run', description: 'The runtime integrates the accepted result into the base, or removes the branch of a change that ended.', steps: ['carrying', 'integrating', 'discarding', 'publishingOutcome'] },
  ],
});
