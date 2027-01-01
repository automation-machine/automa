// The inbox: everything that waits for a decision on whether it becomes work,
// and what was decided. It is computed from the logs of the runs and records
// nothing. An item was put in through the intake flow, is a remark or a fault
// of a change that was integrated, or is a suggestion a worker made. A judge
// decides the items that repeat each other as one group.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DECISION_ANSWERED } from '../kernel/decision.ts';
import { readLog } from '../kernel/log.ts';
import type { LogEntry } from '../kernel/log.ts';
import type { Performer } from '../kernel/runner.ts';
import { oneLine } from '../render.ts';
import { RUNS_DIRECTORY } from './runs.ts';
import { suggestionsOf } from './suggestions.ts';
import { inOrder } from './order.ts';

/** The kinds of item a person or a program can put in. */
export const PUT_IN_KINDS = ['idea', 'task', 'issue', 'learning'] as const;

const ITEM_KINDS = [...PUT_IN_KINDS, 'remark', 'fault', 'suggestion'] as const;

export type ItemKind = (typeof ITEM_KINDS)[number];

/** What a judge can choose for a group of items. */
export const CHOICES = ['take-up', 'drop', 'put-off'] as const;

export type Choice = (typeof CHOICES)[number];

/** How a choice is said of the items it was made for. */
export const CHOSEN: Record<Choice, string> = { 'take-up': 'taken up', drop: 'dropped', 'put-off': 'put off' };

/** The version of the inbox flow. A run of another version can no longer be answered. */
export const INBOX_VERSION = '1';

/** The version of the change flow. A run of another version can no longer go on. */
export const CHANGE_VERSION = '21';

/** The flow that records one item. */
const INTAKE_FLOW = 'intake';
const CHANGE_FLOW = 'change';
/** The flow in which a judge decides a group of items. */
const INBOX_FLOW = 'inbox';
/** The flow in which a judge decided a suggestion. Automa no longer has it, and its answers still count. */
const SUGGESTION_FLOW = 'suggestion';
const SUGGESTION_CHOICES: Record<string, Choice> = { accept: 'take-up', reject: 'drop' };
/** The reviews of the change flow come in from this version on. Older runs are not brought in. */
const FIRST_VERSION = 17;

/** An item, as a log holds it. */
export type Item = {
  /** Names the item: the start of its run, the number of the event, and its place in the event. */
  id: string;
  run: string;
  kind: ItemKind;
  /** When it came in. */
  at: string;
  text: string;
  /** Where an item that was put in came from, on one line, when whoever put it in said so. */
  reference?: string;
  /** The title of a suggestion. */
  title?: string;
  /** Who put it in, as declared. Only an item that was put in has it. */
  by?: string;
  /** The flow of the run whose worker made a suggestion. */
  flow?: string;
  /** The role of the worker that made a suggestion. Who the worker was is in the log. */
  role?: string | null;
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

/** A judge's answer about items. */
export type Answer = {
  choice: Choice;
  by: string;
  reason: string;
  run: string;
  at: string;
  /** The names of the items the judge was given. */
  given: string[];
};

/** A run of the change flow that was started for an item. */
export type StartedChange = {
  run: string;
  at: string;
  /** The name of the item it was started with. */
  item: string;
  state: 'integrated' | 'ended' | 'not ended';
  /** What it means for the order of the work. A run of another version of the flow cannot go on. */
  standing: 'integrated' | 'under way' | 'stopped' | 'rejected';
  /** Why it was stopped or rejected, or nothing. */
  why: string;
  /** When a judge rejected it, or null. */
  rejectedAt: string | null;
};

/** The items that say the same, with what judges answered about them. A judge decides a group as one. */
export type Group = {
  /** The name of the group: that of its earliest item. */
  id: string;
  /** Oldest first. */
  members: [Item, ...Item[]];
  /** The answer that took the group up or dropped it, or null while the group is open. */
  decided: Answer | null;
  /** The later answers that chose the other of the two. */
  otherwise: Answer[];
  /** How many of the members the judge who decided was not given. */
  since: number;
  /** The run that holds the decision: it waits for a judge to answer about an item of the group, or has still to publish its question. */
  waiting: string | null;
  /** Whether that run has still to publish its question, so that it waits for no judge yet. */
  unpublished: boolean;
  /** Every answer about an item of the group, oldest first. */
  answers: Answer[];
  /** The runs of the change flow that were started for an item of the group, oldest first. */
  changes: StartedChange[];
};

type Read = { run: string; entries: readonly LogEntry[] };

/**
 * A run that asked a judge: what the judge was given, the runs of the earlier answers the judge was shown, and the
 * answer when there is one.
 */
type Asked = { run: string; at: string; given: string[]; shown: string[]; answer: Answer | null; unpublished: boolean };

const withHost = z.object({ host: z.string() });

/** Whether a run has a question to publish and has not published it: its policy names a host, and its log holds no publication. */
export function hasToPublish(entries: readonly LogEntry[]): boolean {
  const recorded = entries.find((entry) => entry.event.type === 'policy.recorded')?.event.policy;
  return withHost.safeParse(recorded).success && !entries.some((entry) => entry.event.type === 'question.published');
}

const putIn = z.object({ kind: z.enum(PUT_IN_KINDS), text: z.string().min(1), reference: z.string().optional(), by: z.string(), repeats: z.array(z.string()).optional() });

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
    // A reference names one place, and stays as it was given, because it is also where an answer is published. Only
    // a log written by hand can hold several lines, which are joined.
    const given = parsed.data.reference ?? '';
    const reference = /[\r\n]/.test(given) ? oneLine(given) : given;
    return [{ id: `${run.slice(0, 8)}:${entry.seq}.1`, run, kind, at: entry.at, text, ...(reference.trim() === '' ? {} : { reference }), by, repeats: repeats ?? [] }];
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

const readMembers = z.array(z.object({ item: z.string() }));
const readSuggestions = z.array(z.object({ suggestion: z.string() }));
const answered = z.object({ option: z.string(), by: z.object({ name: z.string() }), reason: z.string() });
const readShown = z.array(z.object({ run: z.string() }));

/** The runs of the earlier answers a run showed its judge. */
function shownIn(entries: readonly LogEntry[]): string[] {
  const answers = readShown.safeParse(entries.find((entry) => entry.event.type === 'item.read')?.event.answers);
  return answers.success ? answers.data.map(({ run }) => run) : [];
}

/** The names of the items a run gave its judge, or null when it gave none. */
function givenIn(flow: unknown, entries: readonly LogEntry[]): string[] | null {
  if (flow === INBOX_FLOW) {
    const members = readMembers.safeParse(entries.find((entry) => entry.event.type === 'item.read')?.event.members);
    return members.success ? members.data.map(({ item }) => item) : null;
  }
  const read = entries.find((entry) => entry.event.type === 'suggestion.read')?.event;
  const members = readSuggestions.safeParse(read?.members);
  if (members.success) return members.data.map(({ suggestion }) => suggestion);
  // An early version of the flow gave its judge one suggestion and recorded no list.
  return typeof read?.suggestion === 'string' ? [read.suggestion] : null;
}

/**
 * What a run of a decision asked and was answered. A run that is not answered
 * waits only while it can be: when its flow is gone or has another version
 * now, it decides nothing and holds nothing back.
 */
function askedBy({ run, entries }: Read): Asked[] {
  const flow = entries[0]?.event.flow;
  if (flow !== INBOX_FLOW && flow !== SUGGESTION_FLOW) return [];
  const given = givenIn(flow, entries);
  if (given === null) return [];
  const shown = shownIn(entries);
  const entry = entries.find((each) => each.event.type === DECISION_ANSWERED);
  if (entry === undefined) {
    const answerable = flow === INBOX_FLOW && entries[0]?.event.version === INBOX_VERSION;
    return answerable ? [{ run, at: entries[0]?.at ?? '', given, shown, answer: null, unpublished: hasToPublish(entries) }] : [];
  }
  const parsed = answered.safeParse(entry.event);
  if (!parsed.success) return [];
  const { option, by, reason } = parsed.data;
  const choice = flow === INBOX_FLOW ? CHOICES.find((each) => each === option) : SUGGESTION_CHOICES[option];
  if (choice === undefined) return [];
  return [{ run, at: entry.at, given, shown, answer: { choice, by: by.name, reason, run, at: entry.at, given }, unpublished: false }];
}

const startedFor = z.object({ item: z.string() });

/**
 * A run of the change flow that was started for an item. One that was refused at its start, because the item was not
 * taken up, is none. How it stands is read from its events, so a run of an earlier version is read too.
 */
function changedBy({ run, entries }: Read): StartedChange[] {
  const input = startedFor.safeParse(entries[0]?.event.input);
  const has = (type: string) => entries.some((entry) => entry.event.type === type);
  const state = has('change.integrated') ? 'integrated' : has('work.discarded') ? 'ended' : 'not ended';
  return !input.success || has('items.unavailable') ? [] : [{ run, at: entries[0]?.at ?? '', item: input.data.item, state, ...standingOf(state, entries) }];
}

/** A change that cannot go on was rejected when a judge said no to it, and was otherwise stopped. */
function standingOf(state: StartedChange['state'], entries: readonly LogEntry[]): Pick<StartedChange, 'standing' | 'why' | 'rejectedAt'> {
  const version = String(entries[0]?.event.version);
  const going = { why: '', rejectedAt: null };
  if (state === 'integrated') return { standing: 'integrated', ...going };
  if (state === 'not ended' && version === CHANGE_VERSION) return { standing: 'under way', ...going };
  const rejection = entries.find((entry) => entry.event.type === DECISION_ANSWERED && entry.event.option === 'reject');
  if (rejection !== undefined) return { standing: 'rejected', why: String(rejection.event.reason ?? ''), rejectedAt: rejection.at };
  const discarded = entries.find((entry) => entry.event.type === 'work.discarded');
  const why =
    discarded !== undefined
      ? String(discarded.event.reason ?? '')
      : `It follows version ${oneLine(version)} of the change flow, and Automa has version ${CHANGE_VERSION} now, so it cannot go on.`;
  return { standing: 'stopped', why, rejectedAt: null };
}

/** Where an item stands in its run: the number of its event, then its place in the event. */
function placeOf({ id }: Item): number {
  const [seq = '0', index = '0'] = id.slice(id.indexOf(':') + 1).split('.');
  return Number(seq) * 100_000 + Number(index);
}

/**
 * Puts what the logs say came first before what came after it, whatever the times say. Otherwise the given order,
 * that of the times, holds. What names each other in a circle has no order in the logs, so there the given order
 * decides, and the computation always ends.
 */
function ordered<Each>(sorted: readonly Each[], earlier: (each: Each) => readonly Each[]): Each[] {
  const left = new Set(sorted);
  /** Everything not yet placed that came before, directly or through others. */
  const before = (each: Each) => {
    const found = new Set<Each>();
    const reached = [each];
    for (const one of reached) {
      for (const other of earlier(one)) {
        if (!left.has(other) || found.has(other)) continue;
        found.add(other);
        reached.push(other);
      }
    }
    return found;
  };
  const result: Each[] = [];
  while (left.size > 0) {
    // One that waits for nothing, or only for what waits for it in turn. There is always one.
    const next = [...left].find((each) => [...before(each)].every((other) => before(other).has(each))) as Each;
    left.delete(next);
    result.push(next);
  }
  return result;
}

/** The order of two items by what their logs give: the time, the name of the run, then the place in the log. */
const byTime = (one: Item, other: Item) => inOrder(one.at, other.at) || inOrder(one.run, other.run) || placeOf(one) - placeOf(other);

/** Every item, each after every item it repeats, and otherwise in the order of the times. */
function itemsInOrder(items: Item[]): Item[] {
  const named = new Map<string, Item[]>();
  for (const item of items) named.set(item.id, [...(named.get(item.id) ?? []), item]);
  return ordered([...items].sort(byTime), ({ repeats }) => repeats.flatMap((name) => named.get(name) ?? []));
}

/** Every run that asked, each after those whose answers its judge was shown, and otherwise in the order of the times. */
function askedInOrder(asked: Asked[]): Asked[] {
  const runs = new Map(asked.map((each) => [each.run, each]));
  const sorted = [...asked].sort((one, other) => inOrder(one.at, other.at) || inOrder(one.run, other.run));
  return ordered(sorted, ({ shown }) => shown.flatMap((run) => runs.get(run) ?? []));
}

/** Puts the items that repeat each other in one group. One that repeats items of two groups joins them. */
function joined(items: Item[]): [Item, ...Item[]][] {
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
  const members = new Map<string, [Item, ...Item[]]>();
  for (const item of items) {
    const group = members.get(top(item.id));
    if (group === undefined) members.set(top(item.id), [item]);
    else group.push(item);
  }
  return [...members.values()];
}

/** Says whether an answer covers every item: those the judge was given, and those that repeat one of them, directly or through others. */
function covers({ given }: Answer, members: Item[]): boolean {
  const covered = new Set(given);
  for (let size = -1; size !== covered.size; ) {
    size = covered.size;
    for (const { id, repeats } of members) if (repeats.some((name) => covered.has(name))) covered.add(id);
  }
  return members.every(({ id }) => covered.has(id));
}

/** A group with what was answered about it. `asked` is in the order of the answers, so the earliest counts. */
function standing(members: [Item, ...Item[]], asked: Asked[], started: StartedChange[]): Group {
  const names = new Set(members.map(({ id }) => id));
  const about = asked.filter(({ given }) => given.some((name) => names.has(name)));
  const answers = about.flatMap(({ answer }) => (answer === null ? [] : [answer]));
  const deciding = answers.filter((answer) => answer.choice !== 'put-off' && covers(answer, members));
  const [decided = null] = deciding;
  // A run that a judge can answer comes before one that has still to publish its question.
  const holding = about.filter(({ answer }) => answer === null);
  const held = holding.find(({ unpublished }) => !unpublished) ?? holding[0];
  return {
    id: members[0].id,
    members,
    decided,
    otherwise: deciding.filter((answer) => answer.choice !== decided?.choice),
    since: decided === null ? 0 : members.filter(({ id }) => !decided.given.includes(id)).length,
    waiting: held?.run ?? null,
    unpublished: held?.unpublished ?? false,
    answers,
    changes: started.filter(({ item }) => names.has(item)),
  };
}

/** The logs of a repository that could be read, each under the name of its run, and the names of those that could not. */
export type Logs = { logs: Read[]; unread: string[] };

/** Reads the logs of a repository. The log of the run named by `without` is passed over, as if it did not exist. */
export function logsIn(repository: string, without?: string): Logs {
  const directory = join(repository, RUNS_DIRECTORY);
  const files = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.jsonl')) : [];
  const logs: Read[] = [];
  const unread: string[] = [];
  for (const file of files) {
    const run = file.slice(0, -'.jsonl'.length);
    if (run === without) continue;
    let entries: LogEntry[];
    try {
      entries = readLog(join(directory, file)).entries;
    } catch {
      unread.push(run);
      continue;
    }
    // A log is that of the run its first event names, also when its file has another name.
    if (without !== undefined && entries[0]?.event.run === without) continue;
    // The name of a run and the names of its items come from a file name, which a candidate chooses. They are
    // written into lines of the runtime, so from here on each is one line.
    logs.push({ run: oneLine(run), entries });
  }
  return { logs, unread: unread.sort() };
}

/** Every group of items in the logs, in the order of the times of their earliest items. */
export function groupsFrom({ logs }: Logs): Group[] {
  const items: Item[] = [];
  const asked: Asked[] = [];
  const started: StartedChange[] = [];
  for (const read of logs) {
    const { entries } = read;
    const flow = entries[0]?.event.flow;
    if (flow === INTAKE_FLOW) items.push(...putInBy(read));
    if (flow === CHANGE_FLOW) {
      items.push(...reviewedBy(read));
      started.push(...changedBy(read));
    }
    items.push(...suggestionsOf(read.run, entries));
    asked.push(...askedBy(read));
  }
  const answering = askedInOrder(asked);
  started.sort((one, other) => inOrder(one.at, other.at) || inOrder(one.run, other.run));
  return joined(itemsInOrder(items))
    .sort(([one], [other]) => byTime(one, other))
    .map((members) => standing(members, answering, started));
}

/**
 * Every group of items in the logs of a repository, oldest first, and the logs
 * that could not be read. The log of the run named by `without` is passed over,
 * as if it did not exist.
 */
export function groupsIn(repository: string, without?: string): { groups: Group[]; unread: string[] } {
  const logs = logsIn(repository, without);
  return { groups: groupsFrom(logs), unread: logs.unread };
}

/** The groups that are open and those that were taken up or dropped, each oldest first. */
export function inboxIn(repository: string): { open: Group[]; decided: Group[]; unread: string[] } {
  const { groups, unread } = groupsIn(repository);
  return { open: groups.filter(({ decided }) => decided === null), decided: groups.filter(({ decided }) => decided !== null), unread };
}

/** What a group is said to be: open, taken up or dropped. */
function stateOf({ decided }: Group): string {
  return decided === null ? 'open' : CHOSEN[decided.choice];
}

/** What a reviewer is told of the items other than suggestions, so a finding can name those it repeats. */
export function itemsForReview(repository: string, without?: string): { name: string; kind: string; text: string; state: string }[] {
  return groupsIn(repository, without)
    .groups.filter(({ members }) => members.some(({ kind }) => kind !== 'suggestion'))
    .map((group) => ({ name: group.id, kind: group.members[0].kind, text: group.members[0].text, state: stateOf(group) }));
}

/**
 * What a worker is told of the suggestions made before, so it can say which of
 * them a new one repeats, and the names it may give: those of the suggestions
 * and of the groups it is told of.
 */
export function knownSuggestions(repository: string, without?: string): { ids: Set<string>; groups: { name: string; title: string; text: string; made: number; decided: string }[] } {
  const ids = new Set<string>();
  const groups = groupsIn(repository, without).groups.flatMap((group) => {
    const suggested = group.members.filter(({ kind }) => kind === 'suggestion');
    const [first] = suggested;
    if (first === undefined) return [];
    for (const id of [group.id, ...suggested.map(({ id }) => id)]) ids.add(id);
    const decided = group.decided === null ? 'not decided' : CHOSEN[group.decided.choice];
    return [{ name: group.id, title: oneLine(first.title ?? ''), text: first.text, made: group.members.length, decided }];
  });
  return { ids, groups };
}

/** The fields of the event that records an item. */
export const itemRecorded = z.strictObject({
  kind: z.enum(PUT_IN_KINDS),
  text: z.string().min(1),
  /** Where it came from, as it was given. Left out when nothing was given. */
  reference: z.string().min(1).optional(),
  /** Who put it in, as declared. */
  by: z.string(),
  repeats: z.array(z.string()),
});

/** The fields of the event that says why an item does not enter the inbox. */
export const itemRefused = z.strictObject({ reason: z.string() });

const Params = z.strictObject({ kind: z.enum(PUT_IN_KINDS), text: z.string(), reference: z.string().optional(), repeats: z.string().optional(), by: z.string().optional() });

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
    const { kind, text, reference, repeats = '', by } = Params.parse(params);
    const named = [...new Set(repeats.split(/[\s,]+/).filter(Boolean))];
    if (named.length > 0) {
      const held = new Set(groupsIn(repository).groups.flatMap(({ members }) => members.map(({ id }) => id)));
      const unknown = named.filter((name) => !held.has(name));
      if (unknown.length > 0) {
        return { type: 'item.refused', reason: unknown.map((name) => `No log in ${RUNS_DIRECTORY}/ holds an item named "${name}".`).join('\n') };
      }
    }
    return { type: 'item.recorded', kind, text, ...(reference === undefined ? {} : { reference }), by: by ?? (userName() || 'unknown'), repeats: named };
  };
}

/** The fields of the event that holds what a judge is asked about: an item, with those that say the same. */
export const itemRead = z.strictObject({
  /** The name of the group: that of its earliest item. */
  item: z.string(),
  /** Each item of the group, oldest first, with where it came from. A worker that made one is not named. */
  members: z.array(
    z.strictObject({
      item: z.string(),
      kind: z.enum(ITEM_KINDS),
      title: z.string().optional(),
      text: z.string(),
      reference: z.string().optional(),
      run: z.string(),
      at: z.string(),
      by: z.string().optional(),
      flow: z.string().optional(),
      role: z.string().nullable().optional(),
      review: z.string().optional(),
      file: z.string().optional(),
      line: z.number().optional(),
      notCorrected: z.string().optional(),
    }),
  ),
  /** The earlier answers about items of the group, oldest first, each with the items of the group it was about. */
  answers: z.array(z.strictObject({ choice: z.enum(CHOICES), by: z.string(), reason: z.string(), run: z.string(), at: z.string(), about: z.array(z.string()) })),
  /** The logs that could not be read when the item was read. One of them may hold an earlier decision. */
  unread: z.array(z.string()),
});

/** The fields of the event that says why an item cannot be decided. */
export const itemUnavailable = z.strictObject({ item: z.string(), reason: z.string() });

const ReadParams = z.strictObject({ item: z.string().min(1) });

/** The effect by which a state asks for an item to be read. */
export const itemEffect = {
  item: (_: unknown, _params: z.infer<typeof ReadParams>): void => {},
};

/** A name, a title or a file that a log holds, on one line, for a line that the runtime writes. */
const onOneLine = (value: string | undefined) => (value === undefined ? undefined : oneLine(value));

/** An item as a judge is given it. */
export function described({ id, repeats: _, title, by, flow, role, review, file, ...rest }: Item) {
  const lines = { title: onOneLine(title), by: onOneLine(by), flow: onOneLine(flow), role: role === null ? null : onOneLine(role), review: onOneLine(review), file: onOneLine(file) };
  // A field an item does not have is left out, so the event holds nothing that JSON cannot record.
  const held = Object.fromEntries(Object.entries(lines).filter(([, value]) => value !== undefined));
  return { item: id, ...rest, ...held };
}

/** The fields of the event that records the items a change is started for. */
export const itemsRead = z.strictObject({
  /** The name of the group: that of its earliest item. */
  item: z.string(),
  /** The name the change was started with: that of any item of the group. */
  named: z.string(),
  /** Each item of the group, oldest first, with where it came from. A worker that made one is not named. */
  members: itemRead.shape.members,
  /** The reason the judge gave for taking the group up. */
  reason: z.string(),
});

/** The fields of the event that says why no change can be started for an item. */
export const itemsUnavailable = z.strictObject({ named: z.string(), reason: z.string() });

/** The effect by which a state asks for the items a change is started for. */
export const takenEffect = {
  taken: (_: unknown, _params: z.infer<typeof ReadParams>): void => {},
};

/** Why a group that is not taken up is not. */
export function notTakenUp({ members, decided, waiting, unpublished, answers }: Group): string {
  if (decided !== null) return `It was ${CHOSEN[decided.choice]} in the run ${decided.run}.`;
  if (waiting !== null) return `It is open: the run ${waiting} ${unpublished ? 'has still to publish its question about it' : 'waits for a judge to decide it'}.`;
  const putOff = answers.findLast((answer) => answer.choice === 'put-off');
  if (putOff !== undefined && covers(putOff, members)) return `It is open: it was put off in the run ${putOff.run}.`;
  const earlier = answers.find((answer) => answer.choice !== 'put-off');
  if (earlier !== undefined) return `It is open again: an item that no judge was given has joined it since it was decided in the run ${earlier.run}.`;
  if (putOff !== undefined) return `It is open: it was put off in the run ${putOff.run}.`;
  return 'It is open: no judge has decided it.';
}

/** Reads the group of an item from the logs, for a change that is started for it. Only a group that was taken up is read. */
export function readTakenUp(repository: string): Performer {
  return (params) => {
    const { item: named } = ReadParams.parse(params);
    const unavailable = (reason: string) => ({ type: 'items.unavailable', named, reason: `No change is started for "${oneLine(named)}". ${reason}` });
    const { groups } = groupsIn(repository);
    const found = groups.find(({ members }) => members.some(({ id }) => id === named));
    if (found === undefined) return unavailable(`No log in ${RUNS_DIRECTORY}/ holds an item with this name.`);
    if (found.decided?.choice !== 'take-up') return unavailable(notTakenUp(found));
    return { type: 'items.read', item: found.id, named, members: found.members.map(described), reason: found.decided.reason };
  };
}

/** Reads an item and those that say the same from the logs of the repository, for a judge to decide. */
export function readItem(repository: string): Performer {
  return (params) => {
    const { item: name } = ReadParams.parse(params);
    const unavailable = (reason: string) => ({ type: 'item.unavailable', item: name, reason });
    const { groups, unread } = groupsIn(repository);
    const found = groups.find(({ members }) => members.some(({ id }) => id === name));
    if (found === undefined) return unavailable(`No log in ${RUNS_DIRECTORY}/ holds an item with this name.`);
    if (found.decided !== null) return unavailable(`It was ${CHOSEN[found.decided.choice]} in the run ${found.decided.run}.`);
    if (found.waiting !== null) {
      return unavailable(
        found.unpublished ? `The run ${found.waiting} holds the decision: it has still to publish its question.` : `The run ${found.waiting} already waits for a judge to decide it.`,
      );
    }
    const members = found.members.map(described);
    const answers = found.answers.map(({ choice, by, reason, run, at, given }) => ({
      choice,
      by: oneLine(by),
      reason,
      run,
      at,
      about: found.members.map(({ id }) => id).filter((id) => given.includes(id)),
    }));
    return { type: 'item.read', item: found.id, members, answers, unread: unread.map(oneLine) };
  };
}
