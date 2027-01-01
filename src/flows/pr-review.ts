// The PR review flow: a candidate is reviewed against its base without being
// changed. The runtime records the candidate and the policy of the base and
// runs the required checks, a reviewer reviews with their results at hand, and
// a judge decides.
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { asksJudge, personRequired } from '../kernel/decision.ts';
import type { DecisionRequest } from '../kernel/decision.ts';
import { defineFlow, effects, ownFields } from '../kernel/flow.ts';
import type { EventOf, Task } from '../kernel/flow.ts';
import { candidateEffect, candidateRecorded } from '../runtime/candidate.ts';
import { check, checksEffect, checksFinished, fullOutputs, withoutOutputs } from '../runtime/checks.ts';
import { environment } from '../runtime/environment.ts';
import {
  candidatePublicationEffect, candidatePublished, decisionPublished, outcomePublicationEffect, outcomePublished, publishEffect, questionEffect, questionPublished,
} from '../runtime/host.ts';
import { matchesPath } from '../runtime/runs.ts';
import { suggestions } from '../runtime/suggestions.ts';

/** Where a project keeps the policy of this flow. */
export const POLICY_PATH = '.automa/policies/pr-review.json';

/** What a project chooses for this flow. */
export const policy = z.strictObject({
  format: z.literal(1).describe('The version of this policy format.'),
  attempts: z.int().min(1).describe('How many times the review may be asked for before the run stops.'),
  reviewTimeoutMs: z.int().positive().describe('How long one review may take, in milliseconds.'),
  checks: z
    .array(check)
    .describe('The checks that must pass, in the order they are run. Each is a command line and the time it may run. A check after one that failed is not run.'),
  environment,
  testBasis: z
    .array(z.string())
    .describe('The files that decide what the checks prove, as glob patterns. A candidate that changes one is a risk the judge sees.'),
  host: z
    .enum(['github', 'local'])
    .describe('Where an approval is published. "github" writes a comment on the pull request of the candidate. "local" keeps it on the computer that ran the flow.'),
  // Apart from `host`, which is required and says where an approval goes. No default: a run that follows a policy
  // without it takes the steps it took before the setting.
  questionHost: z
    .enum(['local'])
    .describe('Where the question to the judge is published. "local" keeps it on the computer that ran the flow. Left out, no question is published.')
    .optional(),
  candidateHost: z
    .enum(['local'])
    .describe('Where a candidate is published when its review goes on to be approved. "local" keeps it on the computer that ran the flow. Left out, no candidate is published.')
    .optional(),
  outcomeHost: z
    .enum(['local'])
    .describe('Where how a run ended is published. "local" keeps it on the computer that ran the flow. Left out, it is not published.')
    .optional(),
  approval: z
    .strictObject({
      mode: z.enum(['ask', 'auto']).describe('"ask" waits for a judge. "auto" takes the recommendation when no risk is listed, and asks otherwise.'),
      judges: z.array(z.enum(['person', 'agent'])).describe('Who may answer when a judge is asked.'),
      // No default: the integration check compares the recorded policy with the file as it is.
      person: z.enum(['declared', 'verified']).describe('How a person who answers has to be recognized. Left out, it is "declared". With "verified", `automa answer` cannot answer.').optional(),
    })
    .describe('The control point where the review is approved or rejected.'),
});

const input = z.strictObject({
  /** The name of what is reviewed, such as a branch, and of what it is compared with. */
  candidate: z.string().min(1),
  base: z.string().min(1),
});

/** What a reviewer returns. The change flow asks for the same. */
export const review = z.strictObject({
  /** The commit the reviewer read. */
  candidate: z.string(),
  summary: z.string(),
  findings: z
    .array(
      z.strictObject({
        severity: z
          .enum(['fault', 'remark'])
          .describe('"fault" when something is wrong and should be corrected before the candidate is integrated. "remark" for anything else worth saying.'),
        file: z.string(),
        line: z.int().positive().optional(),
        text: z.string(),
      }),
    )
    .describe('What the reviewer found. Empty when there is nothing to say.'),
  suggestions,
});

const events = {
  'candidate.recorded': candidateRecorded(policy),
  'review.returned': review,
  'checks.finished': checksFinished,
  'decision.published': decisionPublished,
  'question.published': questionPublished,
  'candidate.published': candidatePublished,
  'outcome.published': outcomePublished,
};

type Input = z.infer<typeof input>;
type Policy = z.infer<typeof policy>;
type Recorded = Omit<z.infer<(typeof events)['candidate.recorded']>, 'candidateName' | 'baseName'>;
type Context = Recorded & {
  input: Input;
  review: z.infer<typeof review> | null;
  checks: z.infer<typeof checksFinished> | null;
  /** Who approved, and why. */
  approval: { by: string; reason: string } | null;
  failed: number;
  /** How the run ends, as it is published. */
  ending: Ending | null;
  /** The candidate that was tested last, with its base. */
  tested: { commit: string; base: string } | null;
  /** The candidate that was published last, and how the host names it. */
  shown: { commit: string; key: string; reference: string } | null;
};
type Ending = { outcome: 'approved' | 'rejected' | 'stopped'; reason: string; by?: Record<string, unknown>; rejected?: 'review'; check?: string };

const unread: Policy = { format: 1, attempts: 1, reviewTimeoutMs: 1, checks: [], testBasis: [], host: 'local', approval: { mode: 'ask', judges: [] } };

const recordCandidate = {
  type: 'candidate' as const,
  params: ({ context }: { context: Context }) => ({ ...context.input, policy: POLICY_PATH }),
};

function takeCandidate(event: EventOf<typeof events>): Partial<Context> {
  if (event.type !== 'candidate.recorded') return {};
  const { candidate, base, content, commits, files, policy, policyVersion } = event;
  return { candidate, base, content, commits, files, policy, policyVersion, review: null, checks: null, approval: null, failed: 0 };
}

/** How many of the reviewer's findings say that something is wrong. A remark is not counted. */
function faultsIn(context: Context): number {
  return context.review?.findings.filter((finding) => finding.severity === 'fault').length ?? 0;
}

/** What the judge should know could be wrong with trusting the review and the checks. */
function risks(context: Context): string[] {
  const found: string[] = [];
  const faults = faultsIn(context);
  if (faults > 0) found.push(`The review reports ${faults} ${faults === 1 ? 'fault' : 'faults'}.`);
  const basis = context.files.filter((file) => context.policy.testBasis.some((pattern) => matchesPath(file, pattern)));
  if (basis.length > 0) found.push(`The candidate changes the test basis, so the checks may prove less than before: ${basis.join(', ')}.`);
  if (context.files.includes(POLICY_PATH)) {
    found.push('The candidate changes the policy of this flow. This run follows the policy of the base.');
  }
  return found;
}

/** What speaks for and against approving and rejecting, from what the run established. */
function approvalArguments(context: Context, listed: string[], faults: number, remarks: number): Record<'approve' | 'reject', { for: string[]; against: string[] }> {
  const checks = context.checks?.results.map((result) => result.name) ?? [];
  return {
    approve: {
      for: [
        checks.length > 0 ? `Every required check passed: ${checks.join(', ')}.` : 'No check failed, because the policy requires none.',
        ...(faults === 0 ? ['The reviewer found nothing that must be corrected.'] : []),
      ],
      against: [...listed, 'One reviewer has read the changes, and that judgment can be wrong.'],
    },
    reject: {
      for: [
        faults > 0 ? 'The faults are corrected before the candidate is integrated.'
        : listed.length > 0 ? 'What is listed as a risk can be settled before the candidate is integrated.'
        : remarks > 0 ? 'The remarks can be followed before the candidate is integrated.'
        : 'You may know a reason that neither the checks nor the reviewer could see.',
      ],
      against: ['The work waits for a new candidate, which needs a run of its own.'],
    },
  };
}

function approvalRequest(context: Context): DecisionRequest {
  const listed = risks(context);
  const faults = faultsIn(context);
  const remarks = (context.review?.findings.length ?? 0) - faults;
  const reasons = approvalArguments(context, listed, faults, remarks);
  return {
    point: 'approval',
    title: `Approve the review of ${context.input.candidate}`,
    question: `Do the review and the checks show that ${context.input.candidate} is acceptable against ${context.input.base}?`,
    options: [
      { id: 'approve', label: 'Approve', effect: 'The run ends as approved for this candidate. A later change to the candidate needs a new review.', ...reasons.approve },
      { id: 'reject', label: 'Reject', effect: 'The run ends as rejected.', ...reasons.reject },
    ],
    evidence: {
      candidate: context.candidate,
      base: context.base,
      commits: context.commits,
      files: context.files,
      review: context.review,
      checks: withoutOutputs(context.checks),
      policy: context.policy,
    },
    risks: listed,
    recommendation:
      faults > 0
        ? { option: 'reject', reason: 'The review reports faults that are not corrected.' }
        : {
            option: 'approve',
            reason: `The review reports no faults${remarks === 0 ? '' : ` and ${remarks} ${remarks === 1 ? 'remark' : 'remarks'}`}, and every required check passed.`,
          },
    binding: { content: context.content, policyVersion: context.policyVersion },
    mode: context.policy.approval.mode,
    judges: context.policy.approval.judges,
    ...personRequired(context.policy.approval.person),
  };
}

/** The candidate that goes on to be approved, as it is published. */
function candidatePublication(context: Context) {
  return {
    host: context.policy.candidateHost ?? '',
    flow: 'pr-review' as const,
    title: `Review of ${context.input.candidate}`,
    summary: context.review?.summary ?? '',
    candidate: { name: context.input.candidate, commit: context.candidate },
    base: { name: context.input.base, commit: context.base },
    commits: context.commits,
    files: context.files,
  };
}

/** How the run ends, as it is published. */
function outcomePublication(context: Context) {
  return {
    host: context.policy.outcomeHost ?? '',
    flow: 'pr-review' as const,
    ...(context.ending ?? { outcome: 'stopped' as const, reason: '' }),
    base: context.input.base,
    candidate: context.tested,
    published: context.shown,
  };
}

/** What a run that ends on a failed check is published with. */
function checkFailed(event: EventOf<typeof events>): Ending {
  const check = event.type === 'checks.finished' ? event.results.find((result) => result.exitCode !== 0)?.name : undefined;
  return check === undefined
    ? { outcome: 'rejected', reason: 'A required check failed.' }
    : { outcome: 'rejected', reason: `The required check "${check}" failed.`, check };
}

const machine = setup({
  types: {} as { context: Context; input: Input; events: EventOf<typeof events> },
  actions: {
    ...effects, ...candidateEffect, ...checksEffect, ...publishEffect, ...questionEffect, ...candidatePublicationEffect, ...outcomePublicationEffect,
    keepTested: assign(({ context }) => ({ tested: { commit: context.candidate, base: context.base } })),
    keepShown: assign(({ context, event }) =>
      event.type === 'candidate.published' ? { shown: { commit: context.candidate, key: event.key, reference: event.reference } } : {},
    ),
  },
  guards: {
    // The request is computed from the review that leads there, as the step that asks will compute it.
    publishesQuestion: ({ context, event }) =>
      event.type === 'review.returned' &&
      context.policy.questionHost !== undefined &&
      asksJudge(approvalRequest({ ...context, review: ownFields(event) })),
    publishesCandidate: ({ context }) => context.policy.candidateHost !== undefined,
    // Once the candidate is published the context holds the review.
    asksAboutReview: ({ context }) => context.policy.questionHost !== undefined && asksJudge(approvalRequest(context)),
    publishesOutcome: ({ context }) => context.policy.outcomeHost !== undefined,
    endedApproved: ({ context }) => context.ending?.outcome === 'approved',
    endedRejected: ({ context }) => context.ending?.outcome === 'rejected',
    attemptsLeft: ({ context }) => context.failed + 1 < context.policy.attempts,
    checksPassed: ({ context, event }) =>
      event.type === 'checks.finished' &&
      event.candidate === context.candidate &&
      event.results.every((result) => result.exitCode === 0),
    approved: ({ event }) => event.type === 'decision.answered' && event.option === 'approve',
    unchanged: ({ context, event }) =>
      event.type === 'candidate.recorded' && event.content === context.content && event.policyVersion === context.policyVersion,
  },
}).createMachine({
  id: 'pr-review',
  version: '12',
  description: 'Reviews a candidate against its base without changing it.',
  context: ({ input }) => ({
    input,
    candidate: '',
    base: '',
    content: '',
    commits: [],
    files: [],
    policy: unread,
    policyVersion: '',
    review: null,
    checks: null,
    approval: null,
    failed: 0,
    ending: null,
    tested: null,
    shown: null,
  }),
  initial: 'recording',
  states: {
    recording: {
      description: 'records the commits of the candidate and the base, and reads the policy from the base',
      meta: { label: 'records the candidate and the base' },
      entry: recordCandidate,
      on: {
        'candidate.recorded': { target: 'testing', description: 'recorded', actions: assign(({ event }) => takeCandidate(event)) },
      },
    },
    testing: {
      description: 'runs the required checks on the candidate and records the evidence',
      meta: { label: 'runs the required checks' },
      entry: {
        type: 'checks',
        params: ({ context }) => ({ candidate: context.candidate, checks: context.policy.checks, environment: context.policy.environment }),
      },
      on: {
        'checks.finished': [
          {
            guard: 'checksPassed',
            target: 'reviewing',
            description: 'every check passed',
            actions: [
              assign(({ event }) => {
                return { checks: ownFields(event) };
              }),
              'keepTested',
            ],
          },
          {
            guard: 'publishesOutcome',
            target: 'publishingOutcome',
            description: 'a required check failed, and the policy names a host for how a run ended', meta: { label: 'check failed' },
            actions: ['keepTested', assign(({ event }) => ({ ending: checkFailed(event) }))],
          },
          { target: 'rejected', description: 'a required check failed', meta: { label: 'check failed' } },
        ],
      },
    },
    reviewing: {
      description: 'reviews the changes of the candidate, read-only',
      meta: { label: 'reviews the changes, read-only' },
      entry: {
        type: 'task',
        params: ({ context }): Task => ({
          role: 'reviewer',
          objective:
            'Review the changes of the candidate against the base and report what you find. Report a fault only for something that is wrong and should be corrected before the candidate is integrated. Report anything else worth saying as a remark. The required checks have already passed on this candidate; their results are among the inputs. Under suggestions, say what would have made this review go better: something you missed in the task or its inputs, or work that was wasted. A suggestion is about the process and not about the candidate, and it does not count against the candidate. When it says the same as a suggestion made before, name that one under repeats.',
          inputs: { candidate: context.candidate, base: context.base, commits: context.commits, files: context.files, checks: context.checks?.results ?? [] },
          checkOutputs: fullOutputs(context.checks),
          permissions: ['read'],
          binding: { candidate: context.candidate },
          timeoutMs: context.policy.reviewTimeoutMs,
          result: 'review.returned',
        }),
      },
      on: {
        'review.returned': [
          // The candidate is published before the question about it.
          {
            guard: 'publishesCandidate',
            target: 'publishingCandidate',
            description: 'a valid review, and the policy names a host for candidates', meta: { label: 'show candidate' },
            actions: assign(({ event }) => {
              return { review: ownFields(event) };
            }),
          },
          {
            guard: 'publishesQuestion',
            target: 'publishingQuestion',
            description: 'a valid review, a judge is to be asked, and the policy names a host for the question', meta: { label: 'to publish' },
            actions: assign(({ event }) => {
              return { review: ownFields(event) };
            }),
          },
          {
            target: 'deciding',
            description: 'a valid review of the candidate', meta: { label: 'a valid review' },
            actions: assign(({ event }) => {
              return { review: ownFields(event) };
            }),
          },
        ],
        'task.failed': [
          {
            guard: 'attemptsLeft',
            target: 'reviewing',
            reenter: true,
            description: 'no valid review, attempts left', meta: { label: 'no review, again' },
            actions: assign({ failed: ({ context }) => context.failed + 1 }),
          },
          {
            guard: 'publishesOutcome',
            target: 'publishingOutcome',
            description: 'no valid review, attempt limit reached, and the policy names a host for how a run ended', meta: { label: 'no review, limit' },
            actions: assign({ ending: { outcome: 'stopped', reason: 'The review gave no valid result within the attempts the policy allows.' } }),
          },
          { target: 'stopped', description: 'no valid review, attempt limit reached', meta: { label: 'no review, limit' } },
        ],
      },
    },
    publishingCandidate: {
      description: 'publishes the candidate to the host, once',
      meta: { label: 'publishes the candidate' },
      entry: { type: 'candidatePublication', params: ({ context }) => candidatePublication(context) },
      on: {
        'candidate.published': [
          { guard: 'asksAboutReview', target: 'publishingQuestion', description: 'published, a judge is to be asked, and the policy names a host for the question', meta: { label: 'to publish' }, actions: 'keepShown' },
          { target: 'deciding', description: 'published', actions: 'keepShown' },
        ],
      },
    },
    publishingQuestion: {
      description: 'publishes the question to the host, once',
      meta: { label: 'publishes the question' },
      entry: { type: 'question', params: ({ context }) => ({ host: context.policy.questionHost ?? '', request: approvalRequest(context) }) },
      on: {
        'question.published': { target: 'deciding', description: 'published' },
      },
    },
    deciding: {
      description: 'approves or rejects from a decision request',
      meta: { label: 'approves or rejects' },
      entry: { type: 'decision', params: ({ context }) => approvalRequest(context) },
      on: {
        'decision.answered': [
          {
            guard: 'approved',
            target: 'confirming',
            description: 'approve',
            // The ending is used only once the approval was published.
            actions: assign(({ event }) =>
              event.type === 'decision.answered'
                ? { approval: { by: `${event.by.name} (${event.by.kind})`, reason: event.reason }, ending: { outcome: 'approved' as const, reason: event.reason, by: { ...event.by } } }
                : {},
            ),
          },
          {
            guard: 'publishesOutcome',
            target: 'publishingOutcome',
            description: 'reject, and the policy names a host for how a run ended', meta: { label: 'reject' },
            actions: assign(({ event }) =>
              event.type === 'decision.answered' ? { ending: { outcome: 'rejected' as const, reason: event.reason, by: { ...event.by }, rejected: 'review' as const } } : {},
            ),
          },
          { target: 'rejected', description: 'reject' },
        ],
      },
    },
    confirming: {
      description: 'confirms that the content of the candidate and the policy are what was approved',
      meta: { label: 'confirms what was approved' },
      entry: recordCandidate,
      on: {
        'candidate.recorded': [
          { guard: 'unchanged', target: 'publishing', description: 'unchanged' },
          {
            target: 'testing',
            description: 'changed: the approval does not apply', meta: { label: 'changed' },
            actions: assign(({ event }) => takeCandidate(event)),
          },
        ],
      },
    },
    publishing: {
      description: 'publishes the approval to the host, once',
      entry: {
        type: 'publish',
        params: ({ context }) => ({
          host: context.policy.host,
          candidate: context.candidate,
          outcome: 'approved',
          title: `Review of ${context.input.candidate} approved`,
          text: [
            `Approved by ${context.approval?.by ?? 'nobody'}: ${context.approval?.reason ?? ''}`,
            `Candidate ${context.candidate} against base ${context.base}.`,
            `Review: ${context.review?.summary ?? ''}`,
          ].join('\n'),
        }),
      },
      on: {
        'decision.published': [
          { guard: 'publishesOutcome', target: 'publishingOutcome', description: 'published, and the policy names a host for how a run ended', meta: { label: 'published' } },
          { target: 'approved', description: 'published' },
        ],
      },
    },
    publishingOutcome: {
      description: 'publishes how the run ended to the host, once',
      meta: { label: 'publishes how the run ended' },
      entry: { type: 'outcomePublication', params: ({ context }) => outcomePublication(context) },
      on: {
        'outcome.published': [
          { guard: 'endedApproved', target: 'approved', description: 'published, approved', meta: { label: 'approved' } },
          { guard: 'endedRejected', target: 'rejected', description: 'published, rejected', meta: { label: 'rejected' } },
          { target: 'stopped', description: 'published, stopped', meta: { label: 'stopped' } },
        ],
      },
    },
    approved: { type: 'final' },
    rejected: { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const prReview = defineFlow({
  machine,
  input,
  events,
  accepted: {
    state: 'approved',
    binding: (context: Context) => ({ content: context.content, policyVersion: context.policyVersion }),
  },
});
