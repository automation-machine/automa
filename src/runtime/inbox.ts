// The inbox: everything that waits for a decision on whether it becomes work.
// It is computed from the logs of the runs and records nothing. An item was
// put in through the intake flow, is a remark or a fault of a change that was
// integrated, or is a suggestion a worker made.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DECISION_ANSWERED } from '../kernel/decision.ts';
import { readLog } from '../kernel/log.ts';
import type { LogEntry } from '../kernel/log.ts';
import type { Performer } from '../kernel/runner.ts';
import { RUNS_DIRECTORY } from './runs.ts';
import { suggestionsIn } from './suggestions.ts';
import type { Group } from './suggestions.ts';

/** The kinds of item a person or a program can put in. */
export const PUT_IN_KINDS = ['idea', 'task', 'issue', 'learning'] as const;

export type ItemKind = (typeof PUT_IN_KINDS)[number] | 'remark' | 'fault' | 'suggestion';

/** The flow that records one item. */
const INTAKE_FLOW = 'intake';
const CHANGE_FLOW = 'change';
/** The reviews of the change flow come in from this version on. Older runs are not brought in. */
const FIRST_VERSION = 17;

/** An item other than a suggestion, as a log holds it. */
export type Item = {
  /** Names the item: the start of its run, the number of the event, and its place in the event. */
  id: string;
  run: string;
  kind: Exclude<ItemKind, 'suggestion'>;
  /** When it came in. */
  at: string;
  text: string;
  /** Who put it in, as declared. Only an item that was put in has it. */
  by?: string;
  /** The kind of review that made a remark or reported a fault. */
  review?: string;
  /** The file of a remark or a fault, or the acceptance ID of a criterion that is not shown. */
  file?: string;
  line?: number;
  /** The reason of the answer that an earlier fault is not corrected. */
  notCorrected?: string;
  /** The earlier items whoever made it said it repeats. */
  repeats: string[];
};

/** The items that say the same, oldest first. The group has the name of the earliest. */
export type ItemGroup = { id: string; members: Item[] };

/** One thing that waits for a decision: a group of items, or a group of suggestions. */
export type Open =
  | { id: string; kind: Exclude<ItemKind, 'suggestion'>; at: string; group: ItemGroup }
  | { id: string; kind: 'suggestion'; at: string; group: Group };

type Read = { run: string; entries: readonly LogEntry[] };

const putIn = z.object({ kind: z.enum(PUT_IN_KINDS), text: z.string().min(1), by: z.string(), repeats: z.array(z.string()).optional() });

const finding = z.object({
  severity: z.string(),
  file: z.string(),
  line: z.number().optional(),
  text: z.string(),
  repeats: z.array(z.string()).optional(),
});

const acceptance = z.object({
  point: z.literal('acceptance'),
  evidence: z.object({
    reviews: z.record(
      z.string(),
      z.object({
        findings: z.array(finding),
        verdicts: z.array(z.object({ id: z.string(), verdict: z.string(), reason: z.string() })).optional(),
        earlier: z
          .array(z.object({ file: z.string(), line: z.number().optional(), text: z.string(), answer: z.string(), reason: z.string(), repeats: z.array(z.string()).optional() }))
          .optional(),
      }),
    ),
  }),
});

/** The item of a run that put one in. */
function putInBy({ run, entries }: Read): Item[] {
  return entries.flatMap((entry) => {
    if (entry.event.type !== 'item.recorded') return [];
    const parsed = putIn.safeParse(entry.event);
    if (!parsed.success) return [];
    const { kind, text, by, repeats } = parsed.data;
    return [{ id: `${run.slice(0, 8)}:${entry.seq}.1`, run, kind, at: entry.at, text, by, repeats: repeats ?? [] }];
  });
}

/**
 * The remarks and faults of an integrated change, from the request on which its
 * result was last accepted. A run that was not integrated gives none.
 */
function reviewedBy({ run, entries }: Read): Item[] {
  if (!(Number(entries[0]?.event.version) >= FIRST_VERSION)) return [];
  const integrated = entries.find((entry) => entry.event.type === 'change.integrated');
  if (integrated === undefined) return [];
  const accepted = entries.findLast(
    (entry) => entry.event.type === DECISION_ANSWERED && entry.event.option === 'accept' && (entry.event.request as { point?: unknown } | undefined)?.point === 'acceptance',
  );
  const request = acceptance.safeParse(accepted?.event.request);
  if (accepted === undefined || !request.success) return [];

  const made: Omit<Item, 'id' | 'run' | 'at'>[] = [];
  const place = ({ file, line, repeats }: { file: string; line?: number | undefined; repeats?: string[] | undefined }) => ({
    file,
    ...(line === undefined ? {} : { line }),
    repeats: repeats ?? [],
  });
  for (const [review, { findings, verdicts = [], earlier = [] }] of Object.entries(request.data.evidence.reviews)) {
    for (const each of findings) {
      if (each.severity === 'fault' || each.severity === 'remark') made.push({ kind: each.severity, review, text: each.text, ...place(each) });
    }
    for (const each of earlier) {
      if (each.answer === 'not corrected') made.push({ kind: 'fault', review, text: each.text, notCorrected: each.reason, ...place(each) });
    }
    for (const each of verdicts) {
      if (each.verdict === 'not shown') made.push({ kind: 'fault', review, text: each.reason, file: each.id, repeats: [] });
    }
  }
  return made.map((item, index) => ({ id: `${run.slice(0, 8)}:${accepted.seq}.${index + 1}`, run, at: integrated.at, ...item }));
}

/** Where an item stands in its run: the number of its event, then its place in the event. */
function placeOf({ id }: Item): number {
  const [seq = '0', index = '0'] = id.slice(id.indexOf(':') + 1).split('.');
  return Number(seq) * 100_000 + Number(index);
}

/** Puts the items that repeat each other in one group. One that repeats items of two groups joins them. */
function groupsOf(items: Item[]): ItemGroup[] {
  const groupOf = new Map(items.map((item) => [item.id, item.id]));
  const top = (id: string): string => {
    let at = id;
    while (groupOf.get(at) !== at) at = groupOf.get(at) ?? at;
    return at;
  };
  for (const item of items) {
    // A name that no log at hand holds is passed over.
    for (const earlier of item.repeats) if (groupOf.has(earlier)) groupOf.set(top(item.id), top(earlier));
  }
  const members = new Map<string, Item[]>();
  for (const item of items) members.set(top(item.id), [...(members.get(top(item.id)) ?? []), item]);
  return [...members.values()].map((group) => ({ id: group[0]?.id ?? '', members: group }));
}

/** The items other than suggestions in the logs of a repository, in their groups, and the logs that could not be read. */
export function itemsIn(repository: string): { groups: ItemGroup[]; unread: string[] } {
  const directory = join(repository, RUNS_DIRECTORY);
  const files = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.jsonl')) : [];
  const items: Item[] = [];
  const unread: string[] = [];
  for (const file of files) {
    const run = file.slice(0, -'.jsonl'.length);
    let entries: LogEntry[];
    try {
      entries = readLog(join(directory, file)).entries;
    } catch {
      unread.push(run);
      continue;
    }
    const flow = entries[0]?.event.flow;
    if (flow === INTAKE_FLOW) items.push(...putInBy({ run, entries }));
    if (flow === CHANGE_FLOW) items.push(...reviewedBy({ run, entries }));
  }
  items.sort((one, other) => one.at.localeCompare(other.at) || one.run.localeCompare(other.run) || placeOf(one) - placeOf(other));
  return { groups: groupsOf(items), unread: unread.sort() };
}

/** Everything that is open, oldest first. A suggestion that a judge accepted or rejected is not. */
export function inboxIn(repository: string): { open: Open[]; unread: string[] } {
  const items = itemsIn(repository);
  const suggested = suggestionsIn(repository);
  const open: Open[] = [
    ...items.groups.map((group): Open => {
      const [first] = group.members as [Item, ...Item[]];
      return { id: group.id, kind: first.kind, at: first.at, group };
    }),
    ...suggested.groups
      .filter(({ decided }) => decided === null || 'waiting' in decided)
      .map((group): Open => ({ id: group.id, kind: 'suggestion', at: group.members[0]?.at ?? '', group })),
  ];
  open.sort((one, other) => one.at.localeCompare(other.at) || one.id.localeCompare(other.id, 'en', { numeric: true }));
  return { open, unread: [...new Set([...items.unread, ...suggested.unread])].sort() };
}

/** What a reviewer is told of the open items other than suggestions, so a finding can name those it repeats. */
export function openItems(repository: string): { name: string; kind: string; text: string }[] {
  return itemsIn(repository).groups.map(({ id, members }) => ({ name: id, kind: members[0]?.kind ?? '', text: members[0]?.text ?? '' }));
}

/** The fields of the event that records an item. */
export const itemRecorded = z.strictObject({
  kind: z.enum(PUT_IN_KINDS),
  text: z.string().min(1),
  /** Who put it in, as declared. */
  by: z.string(),
  repeats: z.array(z.string()),
});

/** The fields of the event that says why an item does not enter the inbox. */
export const itemRefused = z.strictObject({ reason: z.string() });

const Params = z.strictObject({ kind: z.enum(PUT_IN_KINDS), text: z.string(), repeats: z.string().optional(), by: z.string().optional() });

/** The effect by which a state asks for an item to be recorded. */
export const intakeEffect = {
  intake: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

/**
 * Records an item, unless it says it repeats something that is no item of the logs. `userName` gives the name of
 * whoever uses the repository, for an item that does not say who puts it in. This module only reads files.
 */
export function takeIn(repository: string, userName: () => string): Performer {
  return (params) => {
    const { kind, text, repeats = '', by } = Params.parse(params);
    const named = [...new Set(repeats.split(/[\s,]+/).filter(Boolean))];
    if (named.length > 0) {
      const held = new Set(itemsIn(repository).groups.flatMap(({ members }) => members.map(({ id }) => id)));
      const unknown = named.filter((name) => !held.has(name));
      if (unknown.length > 0) {
        const suggested = new Set(suggestionsIn(repository).suggestions.map(({ id }) => id));
        const reason = unknown
          .map((name) => (suggested.has(name) ? `"${name}" is a suggestion, and suggestions are not joined with other items.` : `No log in ${RUNS_DIRECTORY}/ holds an item named "${name}".`))
          .join('\n');
        return { type: 'item.refused', reason };
      }
    }
    return { type: 'item.recorded', kind, text, by: by ?? (userName() || 'unknown'), repeats: named };
  };
}
