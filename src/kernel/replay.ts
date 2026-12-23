// Rebuilds the state and the decisions of a run from its log. A replay only
// computes: it calls no worker, runs no check and reads no clock.
import { initialTransition, transition } from 'xstate';
import type { AnyMachineSnapshot, AnyStateMachine, StateValue } from 'xstate';
import { LOG_FORMAT } from './log.ts';
import type { FlowEvent, LogEntry } from './log.ts';

/** The type of the first event of every run. It names the flow the run follows. */
export const RUN_STARTED = 'run.started';

/** One transition the runtime made: the event that caused it and what followed. */
export type Decision = {
  seq: number;
  event: string;
  from: StateValue | null;
  to: StateValue;
  /** The effects the new state asks for, by name. A replay performs none of them. */
  actions: string[];
};

export type Replay = { snapshot: AnyMachineSnapshot; decisions: Decision[] };

export class ReplayError extends Error {
  override name = 'ReplayError';
  seq: number;
  constructor(seq: number, message: string) {
    super(`Entry ${seq}: ${message}`);
    this.seq = seq;
  }
}

/** The first event of a run of this flow. `input` is what the run is about. */
export function runStarted(flow: AnyStateMachine, input?: unknown): FlowEvent {
  return { type: RUN_STARTED, format: LOG_FORMAT, flow: flow.id, version: flow.version ?? null, input: input ?? null };
}

/**
 * Replays the entries of a log against a flow. The log must start the run on
 * this version of this flow, exactly once, and every later event must be one
 * that the state it arrives in allows.
 */
export function replay(flow: AnyStateMachine, entries: readonly LogEntry[]): Replay {
  const [first, ...rest] = entries;
  if (first === undefined) throw new ReplayError(0, 'the log is empty');
  const start = first.event;
  if (start.type !== RUN_STARTED) {
    throw new ReplayError(first.seq, `a run starts with "${RUN_STARTED}", found "${start.type}"`);
  }
  if (start.format !== LOG_FORMAT) {
    throw new ReplayError(first.seq, `the log has format ${String(start.format)}, and this runtime reads format ${LOG_FORMAT}`);
  }
  if (start.flow !== flow.id || start.version !== (flow.version ?? null)) {
    throw new ReplayError(
      first.seq,
      `the run follows ${describe(start.flow, start.version)}, not ${describe(flow.id, flow.version)}`,
    );
  }

  let [snapshot, actions] = initialTransition(flow, start.input);
  const decisions: Decision[] = [
    { seq: first.seq, event: start.type, from: null, to: snapshot.value, actions: actions.map((action) => action.type) },
  ];

  for (const entry of rest) {
    if (entry.event.type === RUN_STARTED) throw new ReplayError(entry.seq, 'the run was already started');
    if (!snapshot.can(entry.event)) {
      const state = JSON.stringify(snapshot.value);
      throw new ReplayError(entry.seq, `the flow does not allow "${entry.event.type}" in state ${state}`);
    }
    const from = snapshot.value;
    [snapshot, actions] = transition(flow, snapshot, entry.event);
    decisions.push({
      seq: entry.seq,
      event: entry.event.type,
      from,
      to: snapshot.value,
      actions: actions.map((action) => action.type),
    });
  }
  return { snapshot, decisions };
}

function describe(flow: unknown, version: unknown): string {
  return `flow "${String(flow)}" version ${version == null ? '(none)' : String(version)}`;
}
