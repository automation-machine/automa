// A control point: a state in which the flow waits for a judge. The state asks
// for a decision with a decision request, and the answer is an event that
// holds the request it answers, so the record shows what the judge saw.
import { isDeepStrictEqual } from 'node:util';
import type { FlowEvent } from './log.ts';

/** The name of the effect by which a step asks for a decision. */
export const DECISION = 'decision';

/** The type of the event that records a judge's answer. */
export const DECISION_ANSWERED = 'decision.answered';

/** The kinds of judge. A policy decides only where the request allows it. */
export type JudgeKind = 'person' | 'agent' | 'policy';

/** One choice: what follows from it, and what speaks for it and against it. */
export type Option = { id: string; label: string; effect: string; for: string[]; against: string[] };

/**
 * What a judge decides from. A judge knows only what the request says, so it
 * carries the whole basis and not references that the judge must look up.
 */
export type DecisionRequest = {
  /** The control point of the flow, such as `approval`. */
  point: string;
  /** A title a reader understands without knowing an identifier. */
  title: string;
  question: string;
  options: Option[];
  /** What the run established, for the judge to read. */
  evidence: Record<string, unknown>;
  /** What the judge should know could be wrong. A policy does not decide a request that lists a risk. */
  risks: string[];
  /** What the runtime recommends, or null when it has nothing to recommend from. A policy does not decide a request without one. */
  recommendation: { option: string; reason: string } | null;
  /** What the answer is bound to, such as the candidate. */
  binding: Record<string, string>;
  /** `ask` waits for a judge. `auto` lets the policy take the recommendation when no risk is listed. */
  mode: 'ask' | 'auto';
  /** Who may answer when a judge is asked. */
  judges: ('person' | 'agent')[];
  /** Present when a person who answers has to be verified. Left out, a declared name is enough. */
  person?: 'verified';
};

/** What a policy chooses for a control point about how a person has to be recognized. Left out, it is `declared`. */
export type PersonSetting = 'declared' | 'verified';

/**
 * How the person who answered was recognized. `declared`: nobody checked the name, and `from` says where it came
 * from. `verified`: code around the runtime checked it, and says who verified the person, the right they had
 * there and where the answer is.
 */
export type Recognized =
  | { how: 'declared'; from: 'git' | 'by' | 'nowhere' }
  | { how: 'verified'; verifier: string; right: string; where: string };

/** The field of a request that its policy setting gives. It is left out unless the setting asks for more than a name. */
export function personRequired(setting: PersonSetting | undefined): { person?: 'verified' } {
  return setting === 'verified' ? { person: 'verified' } : {};
}

/**
 * Whether a run waits for a judge, or the policy takes the recommendation itself. The runner answers by this rule,
 * and a flow asks it before it publishes a question, so the two cannot disagree.
 */
export function asksJudge({ mode, risks, recommendation }: DecisionRequest): boolean {
  return mode !== 'auto' || risks.length > 0 || recommendation === null;
}

/** A judge's answer. */
export type Answer = {
  option: string;
  /** `recognized` is for a person only. A person without it is declared. */
  by: { kind: JudgeKind; name: string; recognized?: Recognized };
  /** How the answer arrived, such as a command or a policy. */
  through: string;
  reason: string;
};

export type DecisionAnswered = { type: typeof DECISION_ANSWERED; request: DecisionRequest } & Answer;

type Read<Value> = { ok: true; value: Value } | { ok: false; issues: string[] };

/** Reads the decision request an effect asks with, or says what is wrong with it. */
export function readRequest(params: unknown): Read<DecisionRequest> {
  const issues: string[] = [];
  const request = isRecord(params) ? params : {};
  const known = ['point', 'title', 'question', 'options', 'evidence', 'risks', 'recommendation', 'binding', 'mode', 'judges', 'person'];
  for (const key of Object.keys(request)) if (!known.includes(key)) issues.push(`${key}: not a field of a decision request`);
  for (const key of ['point', 'title', 'question']) if (!isText(request[key])) issues.push(`${key}: expected text`);

  const options = Array.isArray(request.options) ? request.options : [];
  const wellFormed = options.every(
    (option) =>
      isRecord(option) && isText(option.id) && isText(option.label) && isText(option.effect) &&
      isArguments(option.for) && isArguments(option.against) && Object.keys(option).length === 5,
  );
  if (options.length < 2 || !wellFormed) {
    issues.push('options: expected at least two, each with an id, a label, an effect, and at least one argument for it and one against it');
  }
  const ids = options.map((option) => (isRecord(option) ? option.id : undefined));
  if (new Set(ids).size !== ids.length) issues.push('options: two options have the same id');

  if (!isRecord(request.evidence)) issues.push('evidence: expected an object');
  if (!isTextList(request.risks)) issues.push('risks: expected a list of texts');
  const recommendation = request.recommendation;
  if (recommendation !== null && (!isRecord(recommendation) || !isText(recommendation.reason) || !ids.includes(recommendation.option) || Object.keys(recommendation).length !== 2)) {
    issues.push('recommendation: expected one of the options and a reason, or null');
  }
  if (!isRecord(request.binding) || !Object.values(request.binding).every((value) => typeof value === 'string')) {
    issues.push('binding: expected an object of texts');
  }
  if (request.mode !== 'ask' && request.mode !== 'auto') issues.push('mode: expected "ask" or "auto"');
  if (!Array.isArray(request.judges) || !request.judges.every((kind) => kind === 'person' || kind === 'agent')) {
    issues.push('judges: expected a list of "person" and "agent"');
  }
  if (Object.hasOwn(request, 'person') && request.person !== 'verified') issues.push('person: expected "verified", or no such field');
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: request as DecisionRequest };
}

/** Checks the fields of an answer event on their own: its form, and that the judge may give it. */
export function checkAnswered(fields: Record<string, unknown>): { ok: true; event: FlowEvent } | { ok: false; issues: string[] } {
  const { request, option, by, through, reason, ...rest } = fields;
  const read = readRequest(request);
  if (!read.ok) return { ok: false, issues: read.issues.map((issue) => `request.${issue}`) };

  const issues = Object.keys(rest).map((key) => `${key}: not a field of "${DECISION_ANSWERED}"`);
  if (!read.value.options.some((each) => each.id === option)) issues.push('option: expected one of the options of the request');
  if (!isText(through)) issues.push('through: expected text');
  if (!isText(reason)) issues.push('reason: expected text');
  const recognized = isRecord(by) ? by.recognized : undefined;
  const says = isRecord(by) && Object.hasOwn(by, 'recognized');
  if (!isRecord(by) || !isText(by.name) || Object.keys(by).length !== (says ? 3 : 2)) {
    issues.push('by: expected a kind and a name, and for a person how they were recognized');
  } else if (says && by.kind !== 'person') {
    issues.push('by: only the answer of a person says how they were recognized');
  } else if (says && !isRecognized(recognized)) {
    issues.push('by.recognized: expected "declared" with where the name is from, or "verified" with the verifier, the right and where the answer is');
  } else if (by.kind === 'policy') {
    if (read.value.mode !== 'auto') issues.push('by: a policy does not decide a request that asks a judge');
    if (read.value.risks.length > 0) issues.push('by: a policy does not decide a request that lists a risk');
    if (read.value.recommendation === null) issues.push('by: a policy does not decide a request without a recommendation');
    else if (option !== read.value.recommendation.option) issues.push('option: a policy takes the recommendation');
  } else if (by.kind !== 'person' && by.kind !== 'agent') {
    issues.push('by: expected the kind "person", "agent" or "policy"');
  } else if (!read.value.judges.includes(by.kind)) {
    issues.push(`by: the control point does not let ${by.kind === 'agent' ? 'an agent' : 'a person'} answer`);
  } else if (by.kind === 'person' && read.value.person === 'verified' && (recognized as Recognized | undefined)?.how !== 'verified') {
    // A replay holds a recorded answer to this too, so a log cannot get past what the command refuses.
    issues.push('by: the control point requires a verified person, and this name is declared');
  }
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, event: { type: DECISION_ANSWERED, request, option, by, through, reason } };
}

/**
 * Says whether an answer is for the request the current state asks with. An
 * answer to another request, such as one for an earlier candidate, does not apply.
 */
export function answersPending(event: FlowEvent, pending: readonly { type: string; params: unknown }[]): boolean {
  return pending.some((effect) => effect.type === DECISION && isDeepStrictEqual(effect.params, event.request));
}

function isRecognized(value: unknown): value is Recognized {
  if (!isRecord(value)) return false;
  if (value.how === 'declared') return (value.from === 'git' || value.from === 'by' || value.from === 'nowhere') && Object.keys(value).length === 2;
  return value.how === 'verified' && isText(value.verifier) && isText(value.right) && isText(value.where) && Object.keys(value).length === 4;
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isArguments(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(isText);
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
