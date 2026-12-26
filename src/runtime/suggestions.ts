// Suggestions: what a worker noticed about the process itself while it did a
// task, such as an input it missed or a step that was wasted. A flow asks for
// them in the result of a task, so every task answers, and they stay in the
// log of the run. This module finds them across the logs of a repository.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { readLog } from '../kernel/log.ts';
import { RUNS_DIRECTORY } from './runs.ts';

/** The field a flow puts in the result of a task to ask for suggestions. */
export const suggestions = z
  .array(
    z.strictObject({
      title: z.string().min(1).describe('The suggestion in one line.'),
      text: z.string().min(1).describe('What was awkward, missing or wasted, and what would be better.'),
    }),
  )
  .describe(
    'What would make this kind of task go better next time: about the task as it was given, its inputs, the checks or the flow. Not about the candidate. Empty when there is nothing to suggest.',
  );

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
};

/**
 * The suggestions in the logs of a repository, oldest run first. A log is
 * read as data, so a suggestion of a run that followed an earlier version of
 * its flow is found too. `unread` names the logs that could not be read.
 */
export function suggestionsIn(repository: string): { suggestions: Suggestion[]; unread: string[] } {
  const directory = join(repository, RUNS_DIRECTORY);
  const found: Suggestion[] = [];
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
    for (const entry of entries) {
      // Only the result of a task holds suggestions. A decision repeats them as evidence, and they are counted once.
      if (entry.event.worker === undefined) continue;
      const parsed = suggestions.safeParse(entry.event.suggestions);
      if (!parsed.success) continue;
      parsed.data.forEach(({ title, text }, index) => {
        found.push({ id: `${run.slice(0, 8)}:${entry.seq}.${index + 1}`, run, flow, at: entry.at, role: roleOf(entry.event.type), title, text });
      });
    }
  }
  found.sort((one, other) => one.at.localeCompare(other.at) || one.id.localeCompare(other.id));
  return { suggestions: found, unread: unread.sort() };
}

/** The role behind the result of a task, from the name of its event: `review.returned` comes from a reviewer. */
function roleOf(type: string): string | null {
  return type === 'review.returned' ? 'reviewer' : null;
}
