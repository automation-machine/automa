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
  /** The earlier suggestions its worker said it repeats. */
  repeats: string[];
};

type Decision = { option: string; by: string; reason: string; run: string; at: string } | { waiting: string; at: string };

/** The suggestions that say the same, as their workers saw it. A judge decides a group as one. */
export type Group = {
  /** The name of the group: that of its earliest suggestion. */
  id: string;
  /** Oldest first. */
  members: Suggestion[];
  /** What a judge decided, the run that waits for a judge, or null when nobody was asked. */
  decided: Decision | null;
  /** The runs that answered otherwise than `decided`, when more than one run decided the group. */
  otherwise: { option: string; by: string; run: string }[];
  /** How many of the members were made after the decision. */
  since: number;
};

/** The flow in which a judge decides a suggestion. Its runs are read here to tell what was decided. */
const SUGGESTION_FLOW = 'suggestion';

/**
 * The suggestions in the logs of a repository, oldest run first. A log is
 * read as data, so a suggestion of a run that followed an earlier version of
 * its flow is found too. `unread` names the logs that could not be read.
 * The log of the run named by `without` is passed over, as if it did not exist.
 */
export function suggestionsIn(repository: string, without?: string): { suggestions: Suggestion[]; groups: Group[]; unread: string[] } {
  const directory = join(repository, RUNS_DIRECTORY);
  const found: Suggestion[] = [];
  const decisions = new Map<string, Decision[]>();
  const unread: string[] = [];
  const files = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.jsonl')) : [];
  for (const file of files) {
    const run = file.slice(0, -'.jsonl'.length);
    if (run === without) continue;
    let entries: ReturnType<typeof readLog>['entries'];
    try {
      entries = readLog(join(directory, file)).entries;
    } catch {
      unread.push(run);
      continue;
    }
    // A log is that of the run its first event names, also when its file has another name.
    if (without !== undefined && entries[0]?.event.run === without) continue;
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
    const reviewers = reviewRoles(entries);
    for (const entry of entries) {
      // Only the result of a task holds suggestions. A decision repeats them as evidence, and they are counted once.
      if (entry.event.worker === undefined) continue;
      const parsed = recorded.safeParse(entry.event.suggestions);
      if (!parsed.success) continue;
      parsed.data.forEach(({ title, text, repeats }, index) => {
        found.push({ id: `${run.slice(0, 8)}:${entry.seq}.${index + 1}`, run, flow, at: entry.at, role: roleOf(entry.event.type, reviewers), title, text, repeats: repeats ?? [] });
      });
    }
  }
  // Within a run, the order is that of the events and of the list in each.
  found.sort((one, other) => one.at.localeCompare(other.at) || one.run.localeCompare(other.run) || place(one) - place(other));
  return { suggestions: found, groups: groupsOf(found, decisions), unread: unread.sort() };
}

/**
 * Puts the suggestions that repeat each other in one group. A suggestion that
 * repeats two earlier ones joins their groups, so what was recorded apart can
 * still be decided as one.
 */
function groupsOf(found: Suggestion[], decisions: Map<string, Decision[]>): Group[] {
  const groupOf = new Map(found.map((suggestion) => [suggestion.id, suggestion.id]));
  const top = (id: string): string => {
    let at = id;
    while (groupOf.get(at) !== at) at = groupOf.get(at) ?? at;
    return at;
  };
  for (const suggestion of found) {
    // A name that no log holds is passed over: its log may not be on this branch.
    for (const earlier of suggestion.repeats) if (groupOf.has(earlier)) groupOf.set(top(suggestion.id), top(earlier));
  }
  const members = new Map<string, Suggestion[]>();
  for (const suggestion of found) members.set(top(suggestion.id), [...(members.get(top(suggestion.id)) ?? []), suggestion]);

  return [...members.values()].map((group) => {
    // Logs from two branches can hold more than one run for a group, and a group can be joined from two that
    // were decided apart. An answer counts before a run that waits, and the earliest answer before a later
    // one, whatever order the files are read in.
    const runs = group
      .flatMap(({ id }) => decisions.get(id) ?? [])
      .sort((one, other) => Number('waiting' in one) - Number('waiting' in other) || one.at.localeCompare(other.at) || runOf(one).localeCompare(runOf(other)));
    const [first] = runs;
    const answered = first !== undefined && !('waiting' in first) ? first : null;
    return {
      id: group[0]?.id ?? '',
      members: group,
      decided: first ?? null,
      otherwise: answered === null ? [] : runs.flatMap((each) => ('waiting' in each || each.option === answered.option ? [] : [{ option: each.option, by: each.by, run: each.run }])),
      since: answered === null ? 0 : group.filter(({ at }) => at > answered.at).length,
    };
  });
}

function runOf(decision: Decision): string {
  return 'waiting' in decision ? decision.waiting : decision.run;
}

/** Where a suggestion stands in its run: the number of its event, then its place in the event. */
function place({ id }: Suggestion): number {
  const [seq = '0', index = '0'] = id.slice(id.indexOf(':') + 1).split('.');
  return Number(seq) * 1000 + Number(index);
}

/** The role behind the result of a task, from the name of its event: `review.returned` comes from a reviewer. */
const ROLES: Record<string, string> = { 'review.returned': 'reviewer', 'plan.proposed': 'planner', 'work.returned': 'implementer' };

/** The kind of review behind the result of a review in the change flow. Its policy names the role of each kind. */
const REVIEW_KINDS: Record<string, string> = { 'plan-review.returned': 'plan', 'code-review.returned': 'code' };

const reviewing = z.object({ reviews: z.array(z.object({ kind: z.string(), role: z.string() })) });

/** The role of each kind of review, from the policy a log recorded with its base. Empty for a flow that names none. */
function reviewRoles(entries: ReturnType<typeof readLog>['entries']): Map<string, string> {
  const parsed = reviewing.safeParse(entries.find((entry) => entry.event.type === 'base.recorded')?.event.policy);
  return new Map(parsed.success ? parsed.data.reviews.map(({ kind, role }) => [kind, role]) : []);
}

function roleOf(type: string, reviewers: Map<string, string>): string | null {
  if (Object.hasOwn(REVIEW_KINDS, type)) return reviewers.get(REVIEW_KINDS[type] ?? '') ?? null;
  return Object.hasOwn(ROLES, type) ? (ROLES[type] ?? null) : null;
}

/** The fields of the event that holds what a judge is asked about: a suggestion, with those that say the same. */
export const suggestionRead = z.strictObject({
  /** The name of the group: that of its earliest suggestion. */
  suggestion: z.string(),
  title: z.string(),
  /** Each suggestion of the group, oldest first, with the run, the flow and the role it came from. The worker is not named. */
  members: z.array(
    z.strictObject({ suggestion: z.string(), run: z.string(), flow: z.string(), role: z.string().nullable(), at: z.string(), title: z.string(), text: z.string() }),
  ),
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

/** Reads a suggestion and those that say the same from the logs of the repository, for a judge to decide. A group is decided once. */
export function readSuggestion(repository: string): Performer {
  return (params) => {
    const { suggestion: name } = Params.parse(params);
    const unavailable = (reason: string) => ({ type: 'suggestion.unavailable', suggestion: name, reason });
    const { groups, unread } = suggestionsIn(repository);
    const found = groups.find(({ members }) => members.some(({ id }) => id === name));
    if (found === undefined) return unavailable(`No run in ${RUNS_DIRECTORY}/ holds a suggestion with this name.`);
    if (found.decided !== null) {
      return unavailable(
        'waiting' in found.decided
          ? `The run ${found.decided.waiting} already waits for a judge to decide it.`
          : `It was decided in the run ${found.decided.run}: ${found.decided.option}.`,
      );
    }
    // A log of an earlier version may hold a title of several lines. A title goes into lines the runtime writes.
    const members = found.members.map(({ id, run, flow, role, at, title, text }) => ({ suggestion: id, run, flow, role, at, title: oneLine(title), text }));
    return { type: 'suggestion.read', suggestion: found.id, title: members[0]?.title ?? '', members, unread };
  };
}

/** What a worker is told of the suggestions made before, so it can say which of them a new one repeats. */
export function knownSuggestions(repository: string, without?: string): { ids: Set<string>; groups: { name: string; title: string; text: string; made: number; decided: string }[] } {
  const { suggestions: all, groups } = suggestionsIn(repository, without);
  return {
    ids: new Set(all.map(({ id }) => id)),
    groups: groups.map(({ id, members, decided }) => ({
      name: id,
      title: oneLine(members[0]?.title ?? ''),
      text: members[0]?.text ?? '',
      made: members.length,
      decided: decided === null || 'waiting' in decided ? 'not decided' : decided.option,
    })),
  };
}
