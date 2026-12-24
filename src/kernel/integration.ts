// The check of a run's log before work is integrated: the log replays against
// the flow, the run ended in the flow's accepted state, and it was accepted
// for exactly what is about to be integrated.
import type { StateValue } from 'xstate';
import type { Flow } from './flow.ts';
import type { LogEntry } from './log.ts';
import { replay } from './replay.ts';

export type RunCheck = {
  /** What stands in the way. The run may be relied on only when this is empty. */
  problems: string[];
  /** The state the run is in, or null when its log does not replay. */
  state: StateValue | null;
  /** What the run was accepted for, or null when it was not accepted. */
  binding: Record<string, string> | null;
};

/**
 * Checks a run against a flow and against what is being integrated.
 * `integrated` holds the facts of the repository under the names the flow
 * binds an accepted run to, such as the commit of the candidate.
 */
export function checkRun(flow: Flow, entries: readonly LogEntry[], integrated: Record<string, string>): RunCheck {
  let replayed;
  try {
    replayed = replay(flow, entries);
  } catch (error) {
    return { problems: [`The log does not replay. ${error instanceof Error ? error.message : String(error)}`], state: null, binding: null };
  }
  const { snapshot } = replayed;
  const state = JSON.stringify(snapshot.value);
  if (snapshot.status !== 'done') {
    return { problems: [`The run has not ended. It is in state ${state}`], state: snapshot.value, binding: null };
  }
  if (snapshot.value !== flow.accepted.state) {
    return { problems: [`The run ended as ${state}, not as "${flow.accepted.state}"`], state: snapshot.value, binding: null };
  }
  const binding = flow.accepted.binding(snapshot.context);
  const problems = Object.entries(binding).flatMap(([name, value]) => {
    const actual = integrated[name];
    if (actual === undefined) return [`${name}: the run was accepted for "${value}", and nothing says what is integrated`];
    return actual === value ? [] : [`${name}: the run was accepted for "${value}", and what is integrated is "${actual}"`];
  });
  return { problems, state: snapshot.value, binding };
}
