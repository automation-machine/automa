// Publishing to a host, such as a comment on a pull request: an approval, the
// question a run asks a judge, the answer to a proposal, a candidate and how a
// run ended. Publishing acts outside the repository, so it must not happen
// twice when a run is interrupted and taken up again. The runtime therefore
// gives every publication a key, and asks the host for that key before it
// publishes.
import { z } from 'zod';
import { readRequest } from '../kernel/decision.ts';
import type { DecisionRequest } from '../kernel/decision.ts';
import type { Performer } from '../kernel/runner.ts';

const Params = z.strictObject({
  /** The name of the host to publish to, as the runtime was given it. */
  host: z.string().min(1),
  candidate: z.string().min(1),
  outcome: z.string().min(1),
  title: z.string().min(1),
  text: z.string(),
});

const QuestionParams = z.strictObject({ host: z.string().min(1), request: z.unknown() });

const answered = {
  choice: z.string().min(1),
  reason: z.string().min(1),
  /** Who decided, as the answer records it. */
  by: z.record(z.string(), z.unknown()),
};

const AnswersParams = z.strictObject({
  host: z.string().min(1),
  ...answered,
  /** Each place the decided items came from, with the names of the items that came in with it. */
  places: z.array(z.strictObject({ reference: z.string().min(1), items: z.array(z.string()) })),
});

/** The flows that publish a candidate and how a run ended. */
const flow = z.enum(['change', 'pr-review']);

const named = z.strictObject({ name: z.string().min(1), commit: z.string().min(1) });

const CandidateParams = z.strictObject({
  host: z.string().min(1),
  flow,
  title: z.string().min(1),
  summary: z.string(),
  candidate: named,
  base: named,
  commits: z.array(z.strictObject({ commit: z.string(), title: z.string() })),
  files: z.array(z.string()),
});

const OutcomeParams = z.strictObject({
  host: z.string().min(1),
  flow,
  outcome: z.enum(['integrated', 'approved', 'rejected', 'stopped']),
  /** The name of the base. */
  base: z.string().min(1),
  reason: z.string(),
  /** Who decided, as the answer records it. Left out when nobody did. */
  by: z.record(z.string(), z.unknown()).optional(),
  /** What a judge rejected. */
  rejected: z.enum(['plan', 'result', 'review']).optional(),
  /** The check that failed, when that is why a review was rejected. */
  check: z.string().optional(),
  /** The commit that was integrated. */
  integrated: z.string().optional(),
  /** The candidate the run verified or tested last, with the commit of its base, or null when it had none. */
  candidate: z.strictObject({ commit: z.string(), base: z.string() }).nullable(),
  /** The candidate the run published last, or null when it published none. */
  published: z.strictObject({ commit: z.string(), key: z.string(), reference: z.string() }).nullable(),
});

/** An approval of a candidate. */
export type Approval = { kind: 'approval' } & Omit<z.infer<typeof Params>, 'host'>;

/** The question a run asks a judge: its decision request, unchanged, and the name of the run, so an answer can be brought back to it. */
export type Question = { kind: 'question'; run: string; request: DecisionRequest };

/** The answer to a proposal, for one place that items came from. It names those items and no others. */
export type ProposalAnswer = { kind: 'answer'; reference: string; items: string[]; choice: string; reason: string; by: Record<string, unknown> };

/** A candidate that goes on to be decided, with the name of the run. The commits identify its changes, so no diff is held. */
export type Candidate = { kind: 'candidate'; run: string; removed: string[] } & Omit<z.infer<typeof CandidateParams>, 'host'>;

/** How a run ended, with the name of the run. */
export type Outcome = { kind: 'outcome'; run: string } & Omit<z.infer<typeof OutcomeParams>, 'host'>;

/** What is published. */
export type Publication = Approval | Question | ProposalAnswer | Candidate | Outcome;

/** The host as the runtime uses it. `reference` is how the host names a publication, such as a URL. */
export type Host = {
  /** The publication with this key, or null when the host has none. `publication` says where it would be. */
  find(key: string, publication: Publication): Promise<{ reference: string } | null>;
  publish(key: string, publication: Publication): Promise<{ reference: string }>;
};

const published = {
  /** The key the publication has at the host, and how the host names it. */
  key: z.string(),
  reference: z.string(),
  /** Whether the host already held the publication, from an attempt that was interrupted before it was recorded. */
  found: z.boolean(),
};

/** The fields of the event that says an approval was published. */
export const decisionPublished = z.strictObject({ host: z.string(), ...published });

/** The fields of the event that says a question was published. */
export const questionPublished = z.strictObject({ host: z.string(), ...published });

/** The fields of the event that says the answers to proposals were published, each with the place it answers. */
export const answersPublished = z.strictObject({
  host: z.string(),
  answers: z.array(z.strictObject({ to: z.string(), ...published })),
});

/** The fields of the event that says a candidate was published. */
export const candidatePublished = z.strictObject({ host: z.string(), ...published });

/** The fields of the event that says how a run ended was published. */
export const outcomePublished = z.strictObject({ host: z.string(), ...published });

/** The effect by which a state asks for a candidate to be published. */
export const candidatePublicationEffect = {
  candidatePublication: (_: unknown, _params: z.infer<typeof CandidateParams>): void => {},
};

/** The effect by which a state asks for how the run ended to be published. */
export const outcomePublicationEffect = {
  outcomePublication: (_: unknown, _params: z.infer<typeof OutcomeParams>): void => {},
};

/** The effect by which a state asks for an approval to be published. */
export const publishEffect = {
  publish: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

/** The effect by which a state asks for a question to be published. */
export const questionEffect = {
  question: (_: unknown, _params: { host: string; request: DecisionRequest }): void => {},
};

/** The effect by which a state asks for the answers to proposals to be published. */
export const answersEffect = {
  answers: (_: unknown, _params: z.infer<typeof AnswersParams>): void => {},
};

function hostNamed(hosts: Record<string, Host>, name: string): Host {
  const host = Object.hasOwn(hosts, name) ? hosts[name] : undefined;
  if (host === undefined) throw new Error(`The policy publishes to the host "${name}", which this runtime does not have`);
  return host;
}

/** Publishes unless the host already holds the key. */
async function once(host: Host, key: string, publication: Publication): Promise<{ key: string; reference: string; found: boolean }> {
  const existing = await host.find(key, publication);
  if (existing !== null) return { key, reference: existing.reference, found: true };
  const { reference } = await host.publish(key, publication);
  return { key, reference, found: false };
}

/** `hosts` holds the hosts the runtime can publish to, by the name a policy uses for them. */
export function publishDecision(hosts: Record<string, Host>): Performer {
  return async (params, { key }) => {
    const { host: name, ...approval } = Params.parse(params);
    return { type: 'decision.published', host: name, ...(await once(hostNamed(hosts, name), key, { kind: 'approval', ...approval })) };
  };
}

export function publishQuestion(hosts: Record<string, Host>): Performer {
  return async (params, { key, run }) => {
    const { host: name, request } = QuestionParams.parse(params);
    const read = readRequest(request);
    if (!read.ok) throw new Error(`The question is not a valid decision request: ${read.issues.join('; ')}`);
    return { type: 'question.published', host: name, ...(await once(hostNamed(hosts, name), key, { kind: 'question', run, request: read.value })) };
  };
}

/** `removedBetween` says which files a candidate removes from its base. */
export function publishCandidate(hosts: Record<string, Host>, removedBetween: (base: string, candidate: string) => string[]): Performer {
  return async (params, { key, run }) => {
    const { host: name, ...candidate } = CandidateParams.parse(params);
    const removed = removedBetween(candidate.base.commit, candidate.candidate.commit);
    return { type: 'candidate.published', host: name, ...(await once(hostNamed(hosts, name), key, { kind: 'candidate', run, ...candidate, removed })) };
  };
}

export function publishOutcome(hosts: Record<string, Host>): Performer {
  return async (params, { key, run }) => {
    const { host: name, ...outcome } = OutcomeParams.parse(params);
    return { type: 'outcome.published', host: name, ...(await once(hostNamed(hosts, name), key, { kind: 'outcome', run, ...outcome })) };
  };
}

/** Publishes one answer for each place, each with a key of its own that is made from the key of the step. */
export function publishAnswers(hosts: Record<string, Host>): Performer {
  return async (params, { key }) => {
    const { host: name, places, ...answer } = AnswersParams.parse(params);
    const host = hostNamed(hosts, name);
    const answers = [];
    // One after the other, so that a fault leaves nothing under way.
    for (const [index, { reference, items }] of places.entries()) {
      answers.push({ to: reference, ...(await once(host, `${key}:${index + 1}`, { kind: 'answer', reference, items, ...answer })) });
    }
    return { type: 'answers.published', host: name, answers };
  };
}
