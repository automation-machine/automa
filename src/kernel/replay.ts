// Rebuilds the state and the decisions of a run from its log. A replay only
// computes: it calls no worker, runs no check and reads no clock.
import { randomUUID } from 'node:crypto';
import { initialTransition, transition } from 'xstate';
import type { AnyMachineSnapshot, StateValue } from 'xstate';
import { answersPending, DECISION_ANSWERED } from './decision.ts';
import { checkEvent, checkInput, RUN_STARTED } from './flow.ts';
import type { Flow } from './flow.ts';
import { LOG_FORMAT } from './log.ts';
import type { FlowEvent, LogEntry } from './log.ts';

/** Something a state asks the runtime to do, such as handing a task to a worker. */
export type Effect = { type: string; params: unknown };

/** One transition the runtime made: the event that caused it and what followed. */
export type Decision = {
  seq: number;
  event: string;
  from: StateValue | null;
  to: StateValue;
  /** The effects the new state asks for. A replay performs none of them. */
  effects: Effect[];
};

export type Replay = { id: string; snapshot: AnyMachineSnapshot; decisions: Decision[] };

export class ReplayError extends Error {
  override name = 'ReplayError';
  seq: number;
  constructor(seq: number, message: string) {
    super(`Entry ${seq}: ${message}`);
    this.seq = seq;
  }
}

/** The first event of a run of this flow. `input` is what the run is about, and `run` identifies the run. */
export function runStarted(flow: Flow, input?: unknown, run: string = randomUUID()): FlowEvent {
  const { id, version } = flow.machine;
  return { type: RUN_STARTED, format: LOG_FORMAT, run, flow: id, version: version ?? null, input: input ?? null };
}

/**
 * Replays the entries of a log against a flow. The log must start the run on
 * this version of this flow, exactly once, and every later event must be valid
 * by its definition and allowed by the state it arrives in.
 */
export function replay(flow: Flow, entries: readonly LogEntry[]): Replay {
  const [first, ...rest] = entries;
  if (first === undefined) throw new ReplayError(0, 'the log is empty');

  let { snapshot, decision } = begin(flow, first);
  const decisions = [decision];
  for (const entry of rest) {
    ({ snapshot, decision } = advance(flow, snapshot, decision.effects, entry));
    decisions.push(decision);
  }
  return { id: String(first.event.run), snapshot, decisions };
}

/** Starts a run from the first entry of its log. */
export function begin(flow: Flow, entry: LogEntry): { snapshot: AnyMachineSnapshot; decision: Decision } {
  const start = entry.event;
  const { id, version } = flow.machine;
  if (start.type !== RUN_STARTED) {
    throw new ReplayError(entry.seq, `a run starts with "${RUN_STARTED}", found "${start.type}"`);
  }
  if (start.format !== LOG_FORMAT) {
    throw new ReplayError(entry.seq, `the log has format ${String(start.format)}, and this runtime reads format ${LOG_FORMAT}`);
  }
  if (typeof start.run !== 'string' || start.run === '') {
    throw new ReplayError(entry.seq, 'the run has no identifier');
  }
  if (start.flow !== id || start.version !== (version ?? null)) {
    throw new ReplayError(entry.seq, `the run follows ${describe(start.flow, start.version)}, not ${describe(id, version)}`);
  }
  const input = checkInput(flow, start.input);
  if (!input.ok) throw new ReplayError(entry.seq, `the input is not valid: ${input.issues.join('; ')}`);
  const [snapshot, actions] = initialTransition(flow.machine, input.value);
  return { snapshot, decision: { seq: entry.seq, event: start.type, from: null, to: snapshot.value, effects: actions.map(toEffect) } };
}

/** Takes one recorded event from a state to the next. `pending` is what that state asked for. */
export function advance(flow: Flow, from: AnyMachineSnapshot, pending: readonly Effect[], entry: LogEntry): { snapshot: AnyMachineSnapshot; decision: Decision } {
  const checked = checkEvent(flow, entry.event);
  if (!checked.ok) {
    throw new ReplayError(entry.seq, `"${entry.event.type}" is not valid: ${checked.issues.join('; ')}`);
  }
  if (entry.event.type === DECISION_ANSWERED && !answersPending(checked.event, pending)) {
    throw new ReplayError(entry.seq, 'the answer is not for the decision request of the current state');
  }
  if (!from.can(checked.event)) {
    const state = JSON.stringify(from.value);
    throw new ReplayError(entry.seq, `the flow does not allow "${entry.event.type}" in state ${state}`);
  }
  const [snapshot, actions] = transition(flow.machine, from, checked.event);
  return {
    snapshot,
    decision: { seq: entry.seq, event: entry.event.type, from: from.value, to: snapshot.value, effects: actions.map(toEffect) },
  };
}

function toEffect(action: { type: string; params?: unknown }): Effect {
  // An actor, a delay or a message that XState would run itself is outside the
  // runtime's control and is not data that a replay can compare.
  if (action.type.startsWith('xstate.')) {
    throw new Error(`The flow uses "${action.type}". A flow asks the runtime for work through an effect and starts nothing itself`);
  }
  return { type: action.type, params: action.params ?? null };
}

function describe(flow: unknown, version: unknown): string {
  return `flow "${String(flow)}" version ${version == null ? '(none)' : String(version)}`;
}
