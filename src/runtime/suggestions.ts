// Suggestions: what a worker noticed about the process itself while it did a
// task, such as an input it missed or a step that was wasted. A flow asks for
// them in the result of a task, so every task answers, and they stay in the
// log of the run. This module finds them across the logs of a repository.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DECISION_ANSWERED } from '../kernel/decision.ts';
import { readLog } from '../kernel/log.ts';
import type { Performer } from '../kernel/runner.ts';
import { oneLine } from '../render.ts';
import { RUNS_DIRECTORY } from './runs.ts';

/** The field a flow puts in the result of a task to ask for suggestions. */
export const suggestions = z
  .array(
    z.strictObject({
      title: z.string().min(1).regex(/^[^\r\n]+$/, 'expected one line').describe('The suggestion in one line.'),
      text: z.string().min(1).describe('What was awkward, missing or wasted, and what would be better.'),
    }),
  )
  .describe(
    'What would make this kind of task go better next time: about the task as it was given, its inputs, the checks or the flow. Not about the candidate. Empty when there is nothing to suggest.',
  );

/** A suggestion as a log may hold it. An earlier version of a flow did not hold a title to one line, and it is listed all the same. */
const recorded = z.array(z.object({ title: z.string().min(1), text: z.string().min(1) }));

export type Suggestion = {
  /** Names the suggestion: the start of its run, the number of the event, and its place in the event. */
  id: string;
  run: string;
  flow: string;
  /** When the event that holds it was recorded. */
  at: string;
  /** The role of the worker that made it. Who the worker was is in the log. */
  role: string | null;
  title: string;
  text: string;
  /** What a judge decided, the run that waits for a judge, or null when nobody was asked. */
  decided: { option: string; by: string; reason: string; run: string; at: string } | { waiting: string; at: string } | null;
  /** The runs that answered otherwise than `decided`, when more than one run decided the suggestion. */
  otherwise: { option: string; by: string; run: string }[];
};

/** The flow in which a judge decides a suggestion. Its runs are read here to tell what was decided. */
const SUGGESTION_FLOW = 'suggestion';

/**
 * The suggestions in the logs of a repository, oldest run first. A log is
 * read as data, so a suggestion of a run that followed an earlier version of
 * its flow is found too. `unread` names the logs that could not be read.
 */
export function suggestionsIn(repository: string): { suggestions: Suggestion[]; unread: string[] } {
  const directory = join(repository, RUNS_DIRECTORY);
  const found: Suggestion[] = [];
  const decisions = new Map<string, NonNullable<Suggestion['decided']>[]>();
  const unread: string[] = [];
  const files = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.jsonl')) : [];
  for (const file of files) {
    const run = file.slice(0, -'.jsonl'.length);
    let entries: ReturnType<typeof readLog>['entries'];
    try {
      entries = readLog(join(directory, file)).entries;
    } catch {
      unread.push(run);
      continue;
    }
    const flow = String(entries[0]?.event.flow ?? '');
    if (flow === SUGGESTION_FLOW) {
      const about = entries.find((entry) => entry.event.type === 'suggestion.read')?.event.suggestion;
      const answer = entries.find((entry) => entry.event.type === DECISION_ANSWERED)?.event;
      if (typeof about === 'string') {
        const by = (answer?.by as { name?: unknown } | undefined)?.name;
        const at = entries.find((entry) => entry.event.type === DECISION_ANSWERED)?.at ?? entries[0]?.at ?? '';
        const one = answer === undefined ? { waiting: run, at } : { option: String(answer.option), by: String(by), reason: String(answer.reason), run, at };
        decisions.set(about, [...(decisions.get(about) ?? []), one]);
      }
      continue;
    }
    for (const entry of entries) {
      // Only the result of a task holds suggestions. A decision repeats them as evidence, and they are counted once.
      if (entry.event.worker === undefined) continue;
      const parsed = recorded.safeParse(entry.event.suggestions);
      if (!parsed.success) continue;
      parsed.data.forEach(({ title, text }, index) => {
        found.push({ id: `${run.slice(0, 8)}:${entry.seq}.${index + 1}`, run, flow, at: entry.at, role: roleOf(entry.event.type), title, text, decided: null, otherwise: [] });
      });
    }
  }
  for (const suggestion of found) {
    // Logs from two branches can hold more than one run for a suggestion. An answer counts before a run that
    // waits, and the earliest answer before a later one, whatever order the files are read in.
    const runs = [...(decisions.get(suggestion.id) ?? [])].sort((one, other) => Number('waiting' in one) - Number('waiting' in other) || one.at.localeCompare(other.at) || runOf(one).localeCompare(runOf(other)));
    const [first] = runs;
    suggestion.decided = first ?? null;
    if (first !== undefined && !('waiting' in first)) {
      suggestion.otherwise = runs.flatMap((each) => ('waiting' in each || each.option === first.option ? [] : [{ option: each.option, by: each.by, run: each.run }]));
    }
  }
  // Within a run, the order is that of the events and of the list in each.
  found.sort((one, other) => one.at.localeCompare(other.at) || one.run.localeCompare(other.run) || place(one) - place(other));
  return { suggestions: found, unread: unread.sort() };
}

function runOf(decision: NonNullable<Suggestion['decided']>): string {
  return 'waiting' in decision ? decision.waiting : decision.run;
}

/** Where a suggestion stands in its run: the number of its event, then its place in the event. */
function place({ id }: Suggestion): number {
  const [seq = '0', index = '0'] = id.slice(id.indexOf(':') + 1).split('.');
  return Number(seq) * 1000 + Number(index);
}

/** The role behind the result of a task, from the name of its event: `review.returned` comes from a reviewer. */
function roleOf(type: string): string | null {
  return type === 'review.returned' ? 'reviewer' : null;
}

/** The fields of the event that holds a suggestion a judge is asked about. */
export const suggestionRead = z.strictObject({
  /** The name of the suggestion. */
  suggestion: z.string(),
  /** The run and the flow it came from, and the role of the worker that made it. The worker is not named. */
  run: z.string(),
  flow: z.string(),
  role: z.string().nullable(),
  at: z.string(),
  title: z.string(),
  text: z.string(),
  /** The logs that could not be read when the suggestion was read. One of them may hold an earlier decision. */
  unread: z.array(z.string()),
});

/** The fields of the event that says why a suggestion cannot be decided. */
export const suggestionUnavailable = z.strictObject({ suggestion: z.string(), reason: z.string() });

const Params = z.strictObject({ suggestion: z.string().min(1) });

/** The effect by which a state asks for a suggestion to be read. */
export const suggestionEffect = {
  suggestion: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

/** Reads a suggestion from the logs of the repository, for a judge to decide. A suggestion is decided once. */
export function readSuggestion(repository: string): Performer {
  return (params) => {
    const { suggestion: name } = Params.parse(params);
    const unavailable = (reason: string) => ({ type: 'suggestion.unavailable', suggestion: name, reason });
    const { suggestions: all, unread } = suggestionsIn(repository);
    const found = all.find(({ id }) => id === name);
    if (found === undefined) return unavailable(`No run in ${RUNS_DIRECTORY}/ holds a suggestion with this name.`);
    if (found.decided !== null) {
      return unavailable(
        'waiting' in found.decided
          ? `The run ${found.decided.waiting} already waits for a judge to decide it.`
          : `It was decided in the run ${found.decided.run}: ${found.decided.option}.`,
      );
    }
    const { id, run, flow, role, at, text } = found;
    // A log of an earlier version may hold a title of several lines. The title goes into the title of the request.
    return { type: 'suggestion.read', suggestion: id, run, flow, role, at, title: oneLine(found.title), text, unread };
  };
}
