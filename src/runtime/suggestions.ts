// Suggestions: what a worker noticed about the process itself while it did a
// task, such as an input it missed or a step that was wasted. A flow asks for
// them in the result of a task, so every task answers, and they stay in the
// log of the run. This module finds them in a log. Each is an item of the inbox.
import { z } from 'zod';
import type { LogEntry } from '../kernel/log.ts';
import type { Item } from './inbox.ts';

/** The field a flow puts in the result of a task to ask for suggestions. */
export const suggestions = z
  .array(
    z.strictObject({
      title: z.string().min(1).regex(/^[^\r\n]+$/, 'expected one line').describe('The suggestion in one line.'),
      text: z.string().min(1).describe('What was awkward, missing or wasted, and what would be better.'),
      repeats: z
        .array(z.string())
        .describe('The names of the earlier suggestions, from the list the task gives, that say the same as this one. Empty when none does.'),
    }),
  )
  .describe(
    'What would make this kind of task go better next time: about the task as it was given, its inputs, the checks or the flow. Not about the candidate. Empty when there is nothing to suggest.',
  );

/** A suggestion as a log may hold it. An earlier version of a flow did not hold a title to one line or say what a suggestion repeats, and it is listed all the same. */
const recorded = z.array(z.object({ title: z.string().min(1), text: z.string().min(1), repeats: z.array(z.string()).optional() }));

/**
 * The suggestions in the log of a run. A log is read as data, so a suggestion
 * of a run that followed an earlier version of its flow is found too.
 */
export function suggestionsOf(run: string, entries: readonly LogEntry[]): Item[] {
  const flow = String(entries[0]?.event.flow ?? '');
  const reviewers = reviewRoles(entries);
  return entries.flatMap((entry) => {
    // Only the result of a task holds suggestions. A decision repeats them as evidence, and they are counted once.
    if (entry.event.worker === undefined) return [];
    const parsed = recorded.safeParse(entry.event.suggestions);
    if (!parsed.success) return [];
    return parsed.data.map(({ title, text, repeats }, index): Item => ({
      id: `${run.slice(0, 8)}:${entry.seq}.${index + 1}`,
      run,
      kind: 'suggestion',
      flow,
      at: entry.at,
      role: roleOf(entry.event.type, reviewers),
      title,
      text,
      repeats: repeats ?? [],
    }));
  });
}

/** The role behind the result of a task, from the name of its event: `review.returned` comes from a reviewer. */
const ROLES: Record<string, string> = { 'review.returned': 'reviewer', 'plan.proposed': 'planner', 'work.returned': 'implementer' };

/** The kind of review behind the result of a review in the change flow. Its policy names the role of each kind. */
const REVIEW_KINDS: Record<string, string> = { 'plan-review.returned': 'plan', 'code-review.returned': 'code' };

const reviewing = z.object({ reviews: z.array(z.object({ kind: z.string(), role: z.string() })) });

/** The role of each kind of review, from the policy a log recorded with its base. Empty for a flow that names none. */
function reviewRoles(entries: readonly LogEntry[]): Map<string, string> {
  const parsed = reviewing.safeParse(entries.find((entry) => entry.event.type === 'base.recorded')?.event.policy);
  return new Map(parsed.success ? parsed.data.reviews.map(({ kind, role }) => [kind, role]) : []);
}

function roleOf(type: string, reviewers: Map<string, string>): string | null {
  if (Object.hasOwn(REVIEW_KINDS, type)) return reviewers.get(REVIEW_KINDS[type] ?? '') ?? null;
  return Object.hasOwn(ROLES, type) ? (ROLES[type] ?? null) : null;
}
