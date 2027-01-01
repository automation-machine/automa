// The milestones the owner states, the order judges decided within them, and the
// rule for what comes next. The milestones are read from their text, and the
// places and the changes from the logs. This module calls no Git and writes
// nothing: whoever calls it reads the documents from the base.
import { z } from 'zod';
import { DECISION_ANSWERED } from '../kernel/decision.ts';
import type { Performer } from '../kernel/runner.ts';
import { oneLine } from '../render.ts';
import { described, groupsFrom, hasToPublish, itemRead, logsIn, notTakenUp } from './inbox.ts';
import type { Group, Logs, StartedChange } from './inbox.ts';
import { inOrder } from './order.ts';

/** The document in which the owner states the milestones. */
export const MILESTONES_PATH = 'docs/milestones.md';

/** The version of the place flow. A run of another version can no longer be answered. */
export const PLACE_VERSION = '1';

/** The flow in which a judge decides the place of an item. */
const PLACE_FLOW = 'place';

export type Goal = { id: string; title: string; text: string };

export type Milestone = { name: string; title: string; outcome: string; goal: Goal };

/** The document and the goals of a project, as a commit holds them. The text is null when there is no document. */
export type MilestonesSource = { text: string | null; goals: Goal[] };

/** The milestones in the order of the document. When something is wrong with the document, there are none. */
export type Stated = { milestones: Milestone[]; problems: string[] };

const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GOAL_LINE = /^Goal:\s*\[[^\]]*\]\((?:\.\/)?goals\/([^()\s#]+)\.md(?:#[^()\s]*)?\)\.?\s*$/;

type Line = { text: string; code: boolean };

/** The sections of the document: each heading of the second level with the lines under it. */
function sectionsOf(text: string): { sections: { heading: string; lines: Line[] }[]; unclosed: boolean } {
  const sections: { heading: string; lines: Line[] }[] = [];
  let current: { heading: string; lines: Line[] } | null = null;
  let fence: string | null = null;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (mark !== undefined && mark.startsWith(fence) && line.trim() === mark) fence = null;
      current?.lines.push({ text: line, code: true });
      continue;
    }
    if (mark !== undefined) {
      fence = mark;
      current?.lines.push({ text: line, code: true });
      continue;
    }
    const heading = /^(#{1,2})(?:[ \t]+(.*))?$/.exec(line);
    if (heading === null) {
      current?.lines.push({ text: line, code: false });
    } else if (heading[1] === '##') {
      current = { heading: (heading[2] ?? '').trim(), lines: [] };
      sections.push(current);
    } else {
      current = null;
    }
  }
  return { sections, unclosed: fence !== null };
}

/** Reads the milestones, and says what is wrong and in which milestone. */
export function statedIn({ text, goals }: MilestonesSource): Stated {
  if (text === null) return { milestones: [], problems: [] };
  const { sections, unclosed } = sectionsOf(text);
  const problems: string[] = [];
  const names = new Set<string>();
  const milestones: Milestone[] = [];
  sections.forEach(({ heading, lines }, index) => {
    const colon = heading.indexOf(':');
    const name = (colon < 0 ? heading : heading.slice(0, colon)).trim();
    const title = colon < 0 ? '' : heading.slice(colon + 1).trim();
    const of = name === '' ? `Milestone number ${index + 1}` : `The milestone "${oneLine(name)}"`;
    const found: string[] = [];
    if (!NAME.test(name)) found.push(`${of} has no valid name. A name is small letters and digits, with hyphens between them.`);
    else if (names.has(name)) found.push(`${of} has the same name as an earlier one.`);
    names.add(name);
    if (title === '') found.push(`${of} has no title. Its heading is "## <name>: <title>".`);
    const links = lines.filter((line) => !line.code && line.text.startsWith('Goal:'));
    const outcome = lines.filter((line) => !links.includes(line)).map((line) => line.text).join('\n').trim();
    if (outcome === '') found.push(`${of} has no outcome.`);
    const id = links.length === 1 ? GOAL_LINE.exec(links[0]?.text ?? '')?.[1] : undefined;
    const goal = goals.find((each) => each.id === id);
    if (links.length > 1) found.push(`${of} names more than one goal.`);
    else if (id === undefined) found.push(`${of} has no goal. It takes a line "Goal: [<title>](goals/<goal>.md)".`);
    else if (goal === undefined) found.push(`${of} serves the goal "${oneLine(id)}", which the project does not have.`);
    problems.push(...found);
    if (found.length === 0 && goal !== undefined) milestones.push({ name, title, outcome, goal });
  });
  if (unclosed) problems.push('A code block is not closed, so the milestones after it cannot be read.');
  return { milestones: problems.length === 0 ? milestones : [], problems };
}

// --- The places ---

const readPlaceRun = z.object({
  members: z.array(z.object({ item: z.string() })),
  milestone: z.object({ name: z.string() }).nullable(),
  beforeMembers: z.array(z.string()),
  changes: z.array(z.object({ run: z.string(), standing: z.string() })),
});

/**
 * A run that asked a judge about a place. `choice` is null while nobody answered. `rejections` names the changes the
 * judge was shown as rejected.
 */
export type Asked = { run: string; at: string; given: string[]; milestone: string | null; before: string[]; rejections: string[]; choice: string | null; waits: boolean };

function askedIn({ logs }: Logs): Asked[] {
  return logs.flatMap(({ run, entries }) => {
    const [first] = entries;
    if (first?.event.flow !== PLACE_FLOW) return [];
    const read = readPlaceRun.safeParse(entries.find((entry) => entry.event.type === 'place.read')?.event);
    if (!read.success) return [];
    const { members, milestone, beforeMembers, changes } = read.data;
    const answer = entries.find((entry) => entry.event.type === DECISION_ANSWERED);
    return [
      {
        run,
        at: answer?.at ?? first.at,
        given: members.map(({ item }) => item),
        milestone: milestone?.name ?? null,
        before: beforeMembers,
        rejections: changes.filter(({ standing }) => standing === 'rejected').map(({ run }) => run),
        choice: answer === undefined ? null : String(answer.event.option),
        waits: answer === undefined && first.event.version === PLACE_VERSION,
      },
    ];
  });
}

/** The groups of each milestone in their decided order, and the place each group was given last. */
type Order = { lists: Map<string, string[]>; placed: Map<string, Placed> };

/** The name of the group that holds an item. */
function holder(groups: Group[]): (item: string) => string | undefined {
  const of = new Map(groups.flatMap((group) => group.members.map(({ id }) => [id, group.id] as const)));
  return (item) => of.get(item);
}

/** A place a judge gave to the items of a group as it stood then. */
type Placed = { given: string[]; milestone: string; at: string; run: string; rejections: string[] };

/** The order of two answers: by their time, and by the name of the run when the time is the same. */
const earlier = (one: { at: string; run: string }, other: { at: string; run: string }) => inOrder(one.at, other.at) || inOrder(one.run, other.run);

/**
 * Applies the recorded answers from the earliest to the latest, each to the groups as the judge was given them, also
 * when one has joined another since. A group that was joined from several that were placed has the place decided last.
 */
export function orderOf(groups: Group[], asked: Asked[]): Order {
  const places = new Map<string, Placed[]>();
  const answered = asked.filter(({ choice }) => choice === 'place').sort(earlier);
  for (const { at, run, given, milestone, before, rejections } of answered) {
    for (const [name, list] of places) places.set(name, list.filter((place) => !place.given.some((item) => given.includes(item))));
    if (milestone === null) continue;
    const list = places.get(milestone) ?? [];
    // Of several places the named group then had, it stood at the one decided last.
    const [target] = list.filter((place) => place.given.some((item) => before.includes(item))).sort((one, other) => earlier(other, one));
    list.splice(target === undefined ? list.length : list.indexOf(target), 0, { given, milestone, at, run, rejections });
    places.set(milestone, list);
  }

  const groupOf = holder(groups);
  const current = ({ given }: Placed) => given.map(groupOf).find((each) => each !== undefined);
  const placed = new Map<string, Placed>();
  for (const place of [...places.values()].flat().sort(earlier)) {
    const group = current(place);
    if (group !== undefined) placed.set(group, place);
  }
  const lists = new Map(
    [...places].map(([name, list]) => [name, list.flatMap((place) => {
      const group = current(place);
      return group !== undefined && placed.get(group) === place ? [group] : [];
    })]),
  );
  return { lists, placed };
}

/** A list with a group put directly before another, or last when the other is not in it. */
function inserted(list: string[], group: string, before: string | undefined): string[] {
  const others = list.filter((each) => each !== group);
  const index = before === undefined ? -1 : others.indexOf(before);
  return index < 0 ? [...others, group] : [...others.slice(0, index), group, ...others.slice(index)];
}

const takenUp = (group: Group) => group.decided?.choice === 'take-up';

// --- The state and the rule ---

export type State = 'under way' | 'integrated' | 'without a change';

/** Where a group stands, from the changes started for any of its items. */
export function stateOfWork({ changes }: Group): State {
  if (changes.some(({ standing }) => standing === 'under way')) return 'under way';
  return changes.some(({ standing }) => standing === 'integrated') ? 'integrated' : 'without a change';
}

export type Plan = {
  /** Each milestone in the order of the document, with its groups that are taken up in their decided order. */
  milestones: (Milestone & { groups: Group[] })[];
  /** Every group that is taken up and has no milestone, oldest first. `gone` names one the document no longer has. */
  unplaced: { group: Group; gone: string | null }[];
  /** When each group was last placed, and the changes the judge was then shown as rejected. */
  lastPlaced: Map<string, { at: string; rejections: string[] }>;
  /** The logs that could not be read. */
  unread: string[];
};

/** The plan of a repository: the milestones of the document with what the logs say about them. */
export function planOf(repository: string, milestones: Milestone[]): Plan {
  const logs = logsIn(repository);
  const groups = groupsFrom(logs);
  const { lists, placed } = orderOf(groups, askedIn(logs));
  const byName = new Map(groups.map((group) => [group.id, group]));
  const names = new Set(milestones.map(({ name }) => name));
  return {
    milestones: milestones.map((milestone) => ({
      ...milestone,
      groups: (lists.get(milestone.name) ?? []).flatMap((id) => {
        const group = byName.get(id);
        return group !== undefined && takenUp(group) ? [group] : [];
      }),
    })),
    unplaced: groups.filter(takenUp).flatMap((group) => {
      const place = placed.get(group.id);
      if (place !== undefined && names.has(place.milestone)) return [];
      return [{ group, gone: place === undefined ? null : oneLine(place.milestone) }];
    }),
    lastPlaced: placed,
    unread: logs.unread.map(oneLine),
  };
}

export type Passed = { milestone: Milestone; group: Group; changes: StartedChange[]; why: 'under way' | 'rejected' };

/**
 * The first placed group without a change that no rejection holds back, and each group before it that is not
 * integrated, with why it was passed over. A rejection holds a group back until it is placed again. A rejection the
 * judge of the last place was shown is before that place. Of any other the times say, and at the same time it holds
 * the group back, so a judge looks once more.
 */
export function nextOf({ milestones, lastPlaced }: Plan): { next: { milestone: Milestone; group: Group } | null; passed: Passed[] } {
  const passed: Passed[] = [];
  for (const milestone of milestones) {
    for (const group of milestone.groups) {
      const state = stateOfWork(group);
      if (state === 'integrated') continue;
      if (state === 'under way') {
        passed.push({ milestone, group, why: 'under way', changes: group.changes.filter(({ standing }) => standing === 'under way') });
        continue;
      }
      const place = lastPlaced.get(group.id);
      const since = place?.at ?? '';
      const shown = new Set(place?.rejections);
      const rejected = group.changes.filter(({ run, rejectedAt }) => rejectedAt !== null && !shown.has(run) && rejectedAt >= since);
      if (rejected.length === 0) return { next: { milestone, group }, passed };
      passed.push({ milestone, group, why: 'rejected', changes: rejected });
    }
  }
  return { next: null, passed };
}

// --- Proposing a place ---

const listed = z.strictObject({ item: z.string(), kind: z.string(), text: z.string() });

/** The fields of the event that holds what a judge is asked about: a place proposed for an item. */
export const placeRead = z.strictObject({
  /** The name of the group of the item. */
  item: z.string(),
  members: itemRead.shape.members,
  /** The reason the judge gave for taking the group up. */
  reason: z.string(),
  /** The place the group has now, or null when it has none. `position` is null when the document no longer has the milestone. */
  now: z.strictObject({ milestone: z.string(), position: z.number().nullable(), of: z.number() }).nullable(),
  changes: z.array(z.strictObject({ run: z.string(), standing: z.string(), why: z.string() })),
  /** The proposed milestone, or null when the group is to be taken out of its milestone. */
  milestone: z.strictObject({ name: z.string(), title: z.string(), outcome: z.string(), goal: z.strictObject({ id: z.string(), title: z.string(), text: z.string() }) }).nullable(),
  /** The item to stand before, or null to stand last. */
  before: z.string().nullable(),
  /** The names of the items that the group of that item held when the judge was asked. */
  beforeMembers: z.array(z.string()),
  /** The groups of the proposed milestone in the order they would get. */
  order: z.array(listed),
  /** The logs that could not be read. */
  unread: z.array(z.string()),
});

/** The fields of the event that says why a place is not put to a judge. */
export const placeUnavailable = z.strictObject({ item: z.string(), reason: z.string() });

const Params = z.strictObject({ item: z.string().min(1), milestone: z.string().nullable(), before: z.string().nullable(), base: z.string().min(1) });

/** The effect by which a state asks for a proposed place to be read. */
export const placeEffect = {
  place: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

/** Reads a proposed place with everything a judge needs. `sourceAt` gives the document and the goals of a commit. */
export function readPlace(repository: string, sourceAt: (commit: string) => MilestonesSource): Performer {
  return (params) => {
    const { item: named, milestone: name, before, base } = Params.parse(params);
    const unavailable = (reason: string) => ({ type: 'place.unavailable', item: named, reason: `No place is decided for "${oneLine(named)}". ${reason}` });
    const stated = statedIn(sourceAt(base));
    if (stated.problems.length > 0) return unavailable([`${MILESTONES_PATH} of the base is not in order.`, ...stated.problems].join('\n'));
    const logs = logsIn(repository);
    const groups = groupsFrom(logs);
    const groupOf = holder(groups);
    const found = groups.find(({ id }) => id === groupOf(named));
    if (found === undefined) return unavailable('No log holds an item with this name.');
    if (found.decided?.choice !== 'take-up') return unavailable(notTakenUp(found));
    const asked = askedIn(logs);
    const unpublished = (run: string) => hasToPublish(logs.logs.find((log) => log.run === run)?.entries ?? []);
    const holding = asked.filter(({ waits, given }) => waits && given.some((each) => groupOf(each) === found.id));
    // A run that a judge can answer comes before one that has still to publish its question.
    const waiting = holding.find(({ run }) => !unpublished(run)) ?? holding[0];
    if (waiting !== undefined) {
      return unavailable(
        unpublished(waiting.run)
          ? `The run ${waiting.run} holds the decision about its place: it has still to publish its question.`
          : `The run ${waiting.run} already waits for a judge to decide its place.`,
      );
    }

    const { lists, placed } = orderOf(groups, asked);
    const taken = new Set(groups.filter(takenUp).map(({ id }) => id));
    const listOf = (milestone: string) => (lists.get(milestone) ?? []).filter((id) => taken.has(id));
    const place = placed.get(found.id);
    const current = place !== undefined && stated.milestones.some((each) => each.name === place.milestone);
    const milestone = name === null ? null : stated.milestones.find((each) => each.name === name);
    if (milestone === undefined) return unavailable(`The base has no milestone named "${oneLine(name ?? '')}".`);
    if (milestone === null && !current) return unavailable('It is in no milestone, so it cannot be taken out of one.');
    let order: z.infer<typeof listed>[] = [];
    let beforeMembers: string[] = [];
    if (milestone !== null) {
      const stands = before === null ? undefined : groupOf(before);
      if (before !== null) {
        if (stands === found.id) return unavailable(`"${oneLine(before)}", which it is to stand before, belongs to the same group.`);
        if (stands === undefined || !listOf(milestone.name).includes(stands)) return unavailable(`"${oneLine(before)}" is not in the milestone "${milestone.name}".`);
      }
      beforeMembers = groups.find(({ id }) => id === stands)?.members.map(({ id }) => id) ?? [];
      order = inserted(listOf(milestone.name), found.id, stands).flatMap((id) => {
        const group = groups.find((each) => each.id === id);
        return group === undefined ? [] : [{ item: id, kind: group.members[0].kind, text: group.members[0].text }];
      });
    }
    return {
      type: 'place.read',
      item: found.id,
      members: found.members.map(described),
      reason: found.decided.reason,
      now:
        place === undefined
          ? null
          : { milestone: oneLine(place.milestone), position: current ? listOf(place.milestone).indexOf(found.id) + 1 : null, of: listOf(place.milestone).length },
      changes: found.changes.map(({ run, standing, why }) => ({ run: oneLine(run), standing, why })),
      milestone,
      before,
      beforeMembers,
      order,
      unread: logs.unread.map(oneLine),
    };
  };
}
