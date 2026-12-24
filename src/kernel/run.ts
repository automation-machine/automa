// A run: one piece of work going through one version of one flow. Its state
// is whatever its log replays to, and the only way to change it is to record
// an event that is valid and that the flow allows.
import type { AnyMachineSnapshot } from 'xstate';
import { checkEvent, checkInput } from './flow.ts';
import type { Flow } from './flow.ts';
import type { FlowEvent, Log } from './log.ts';
import { advance, begin, replay, runStarted } from './replay.ts';
import type { Decision, Effect } from './replay.ts';

export type Run = {
  flow: Flow;
  snapshot(): AnyMachineSnapshot;
  /** The transitions made so far. */
  decisions(): readonly Decision[];
  /** What the current state asks the runtime to do. */
  effects(): readonly Effect[];
  /** Records an event and takes the transition it causes, or refuses it and records nothing. */
  record(event: FlowEvent): Decision;
};

/** An event that was refused. Nothing was recorded. */
export class EventRefused extends Error {
  override name = 'EventRefused';
}

/** Starts a run in an empty log. */
export function startRun(flow: Flow, log: Log, input?: unknown): Run {
  if (log.entries().length > 0) throw new Error('The log already holds a run');
  const checked = checkInput(flow, input ?? null);
  if (!checked.ok) throw new EventRefused(`The input is not valid: ${checked.issues.join('; ')}`);
  const { snapshot, decision } = begin(flow, log.append(runStarted(flow, input)));
  return open(flow, log, snapshot, [decision]);
}

/** Takes up a run from its log. */
export function resumeRun(flow: Flow, log: Log): Run {
  const { snapshot, decisions } = replay(flow, log.entries());
  return open(flow, log, snapshot, decisions);
}

function open(flow: Flow, log: Log, start: AnyMachineSnapshot, decisions: Decision[]): Run {
  let snapshot = start;
  return {
    flow,
    snapshot: () => snapshot,
    decisions: () => decisions,
    effects: () => (snapshot.status === 'active' ? (decisions.at(-1)?.effects ?? []) : []),
    record(event) {
      const checked = checkEvent(flow, event);
      if (!checked.ok) throw new EventRefused(`"${event.type}" is not valid: ${checked.issues.join('; ')}`);
      if (!snapshot.can(checked.event)) {
        throw new EventRefused(`The flow does not allow "${event.type}" in state ${JSON.stringify(snapshot.value)}`);
      }
      // Compute the transition before the event is recorded, so an event that
      // cannot be taken leaves no line behind.
      const seq = log.entries().length;
      const next = advance(flow, snapshot, { seq, at: '', event: checked.event });
      log.append(checked.event);
      snapshot = next.snapshot;
      decisions.push(next.decision);
      return next.decision;
    },
  };
}
