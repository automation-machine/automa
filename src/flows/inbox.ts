// The inbox flow: a judge decides whether an item of the inbox becomes work,
// together with those that say the same. The runtime reads the policy from the
// base and the items from the logs they are kept in, and the judge takes them
// up, drops them or puts them off from a decision request. The answer is
// recorded with what the judge saw, like any other decision, so a project can
// later try a judge agent against the answers people gave. A policy that names
// a host also has the question published before the judge is asked, and the
// answer published for each place the items came from.
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { personRequired } from '../kernel/decision.ts';
import type { DecisionRequest } from '../kernel/decision.ts';
import { defineFlow, effects, ownFields } from '../kernel/flow.ts';
import type { EventOf } from '../kernel/flow.ts';
import { quoted } from '../render.ts';
import { policyEffect, policyRecorded } from '../runtime/candidate.ts';
import { answersEffect, answersPublished, questionEffect, questionPublished } from '../runtime/host.ts';
import { CHOSEN, INBOX_VERSION, itemEffect, itemRead, itemUnavailable } from '../runtime/inbox.ts';

/** Where a project keeps the policy of this flow. */
export const POLICY_PATH = '.automa/policies/inbox.json';

/** What a project chooses for this flow. */
export const policy = z.strictObject({
  format: z.literal(1).describe('The version of this policy format.'),
  judges: z.array(z.enum(['person', 'agent'])).min(1).describe('Who may decide an item. A judge is always asked: the policy decides none itself.'),
  person: z.enum(['declared', 'verified']).describe('How a person who decides has to be recognized. Left out, it is "declared". With "verified", `automa answer` cannot answer.').optional(),
  // No default: a run that follows a policy without it takes the steps it took before the setting.
  host: z
    .enum(['local'])
    .describe('Where the question about an item and the answer to a proposal are published. "local" keeps them on the computer that ran the flow. Left out, nothing is published.')
    .optional(),
});

const input = z.strictObject({
  /** The name of the item, as `automa inbox` lists it. */
  item: z.string().min(1),
  /** The branch whose policy of the inbox the run follows. */
  base: z.string().min(1),
});

const events = {
  'policy.recorded': policyRecorded(policy),
  'item.read': itemRead,
  'item.unavailable': itemUnavailable,
  'question.published': questionPublished,
  'answers.published': answersPublished,
};

type Read = z.infer<typeof itemRead>;
type Member = Read['members'][number];
type Policy = z.infer<typeof policy>;
type Context = {
  input: z.infer<typeof input>;
  judges: Policy['judges'];
  person: Policy['person'];
  host: Policy['host'];
  read: Read | null;
  /** The judge's answer, kept while it is published. */
  answer: { option: string; reason: string; by: Record<string, unknown> } | null;
};

/** Each place the items came from, with the names of the items that came in with it, oldest first. */
function placesOf(members: Member[]): { reference: string; items: string[] }[] {
  const places = new Map<string, string[]>();
  for (const { item, reference } of members) {
    if (reference !== undefined) places.set(reference, [...(places.get(reference) ?? []), item]);
  }
  return [...places].map(([reference, items]) => ({ reference, items }));
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Where an item came from. */
function fromOf({ kind, run, by, flow, role, review, file, line }: Member): string {
  if (kind === 'suggestion') return `from ${role == null ? 'a worker' : `the ${role}`} of a ${flow} run, in the run ${run}`;
  if (by !== undefined) return `put in by ${by}, in the run ${run}`;
  const where = file === undefined ? '' : `, at ${file}${line === undefined ? '' : `:${line}`}`;
  return `from the ${review} review of a change run, in the run ${run}${where}`;
}

/**
 * One item with all of its text, however long it is, so a judge reads all of it. Every line of what another wrote
 * is marked as quoted, so none of it can pass for a line of the runtime.
 */
export function shown(member: Member): string {
  const { item, kind, title, at, text, reference, notCorrected } = member;
  return [
    `${item}  ${kind}, ${fromOf(member)}, ${at.slice(0, 10)}${title === undefined ? '' : `: ${title}`}`,
    ...quoted(text),
    ...(notCorrected === undefined ? [] : ['Answered as not corrected, with the reason:', ...quoted(notCorrected)]),
    ...(reference === undefined ? [] : ['The reference to where it came from:', ...quoted(reference)]),
  ].join('\n');
}

function earlier({ choice, by, reason, run, at, about }: Read['answers'][number]): string {
  return [`${capital(CHOSEN[choice])} by ${by}, ${at.slice(0, 10)}, in the run ${run}, about ${about.join(' ')}, with the reason:`, ...quoted(reason)].join('\n');
}

function request(context: Context): DecisionRequest {
  const members = context.read?.members ?? [];
  const answers = context.read?.answers ?? [];
  const unread = context.read?.unread ?? [];
  const name = context.read?.item ?? '';
  const [first] = members;
  const runs = new Set(members.map(({ run }) => run)).size;
  const made = `It was made ${members.length} times, in ${runs} ${runs === 1 ? 'run' : 'runs'}`;
  const asked =
    members.length === 1 ? 'Should this item become work? It was made once.' : `Should this become work? ${made}, and whoever made these items said that they repeat each other.`;
  // Only the title of a suggestion goes into the title of the request. The text of an item is shown marked.
  const title = first?.title === undefined ? `Decide the ${first?.kind} that came in on ${first?.at.slice(0, 10)}` : `Decide the suggestion: ${first.title}`;
  return {
    point: 'item',
    title,
    question: [asked, ...members.map(shown), ...(answers.length === 0 ? [] : ['Earlier answers about these items:', ...answers.map(earlier)])].join('\n\n'),
    options: [
      {
        id: 'take-up',
        label: 'Take up',
        effect: 'The run ends as taken-up. The items leave the list of what is open, and doing the work is a change of its own.',
        for: [members.length === 1 ? 'Somebody met this and wrote it down.' : `${made}.`],
        against: ['Acting on it costs work, and what it adds has to be kept up afterwards.'],
      },
      {
        id: 'drop',
        label: 'Drop',
        effect: 'The run ends as dropped. The items leave the list of what is open, and the list of what was decided shows the reason.',
        for: ['The project stays as simple as it is.'],
        against: ['Whoever meets the same again changes nothing by saying so: it is only counted.'],
      },
      {
        id: 'put-off',
        label: 'Put off',
        effect: 'The run ends as put-off. The items stay open, listed with the reason, and a judge can be asked again.',
        for: ['It can be decided later, when more is known.'],
        against: ['It stays in the list and has to be read again.'],
      },
    ],
    // The texts, the references and the reasons are in the question, marked line by line, and are not repeated here
    // without the marks.
    evidence: {
      item: name,
      made: members.length,
      members: members.map(({ text: _, reference: __, notCorrected: ___, ...rest }) => rest),
      answers: answers.map(({ reason: _, ...rest }) => rest),
    },
    risks:
      unread.length === 0
        ? []
        : [`${unread.length === 1 ? 'A log' : `${unread.length} logs`} could not be read, so an earlier decision about this item may be hidden: ${unread.join(', ')}.`],
    // The runtime cannot tell what is worth doing.
    recommendation: null,
    binding: { item: name },
    mode: 'ask',
    judges: context.judges,
    ...personRequired(context.person),
  };
}

const machine = setup({
  types: {} as { context: Context; input: z.infer<typeof input>; events: EventOf<typeof events> },
  actions: { ...effects, ...policyEffect, ...itemEffect, ...questionEffect, ...answersEffect },
  guards: {
    takenUp: ({ event }) => event.type === 'decision.answered' && event.option === 'take-up',
    dropped: ({ event }) => event.type === 'decision.answered' && event.option === 'drop',
    hasHost: ({ context }) => context.host !== undefined,
    answersProposals: ({ context }) => context.host !== undefined && placesOf(context.read?.members ?? []).length > 0,
    wasTakenUp: ({ context }) => context.answer?.option === 'take-up',
    wasDropped: ({ context }) => context.answer?.option === 'drop',
  },
}).createMachine({
  id: 'inbox',
  version: INBOX_VERSION,
  description: 'Lets a judge decide whether an item of the inbox becomes work.',
  context: ({ input }) => ({ input, judges: [], person: undefined, host: undefined, read: null, answer: null }),
  initial: 'recording',
  states: {
    recording: {
      description: 'reads the policy of the inbox from the base',
      meta: { label: 'reads the policy from the base' },
      entry: { type: 'policy', params: ({ context }) => ({ base: context.input.base, policy: POLICY_PATH }) },
      on: {
        'policy.recorded': {
          target: 'reading',
          description: 'recorded',
          actions: assign(({ event }) => (event.type === 'policy.recorded' ? { judges: event.policy.judges, person: event.policy.person, host: event.policy.host } : {})),
        },
      },
    },
    reading: {
      description: 'reads the item and those that say the same from the logs, and finds out whether they can be decided',
      meta: { label: 'reads the item from the logs' },
      entry: { type: 'item', params: ({ context }) => ({ item: context.input.item }) },
      on: {
        // The first that holds is taken, so the item is kept before the host is looked at.
        'item.read': [
          {
            guard: 'hasHost',
            target: 'publishing',
            description: 'open, and the policy names a host', meta: { label: 'open, to publish' },
            actions: assign(({ event }) => (event.type === 'item.read' ? { read: ownFields(event) } : {})),
          },
          {
            target: 'deciding',
            description: 'open, and no judge is asked yet', meta: { label: 'open' },
            actions: assign(({ event }) => (event.type === 'item.read' ? { read: ownFields(event) } : {})),
          },
        ],
        'item.unavailable': { target: 'stopped', description: 'not found, decided, or held by another run', meta: { label: 'not open' } },
      },
    },
    publishing: {
      description: 'publishes the question to the host, once',
      meta: { label: 'publishes the question' },
      entry: { type: 'question', params: ({ context }) => ({ host: context.host ?? '', request: request(context) }) },
      on: {
        'question.published': { target: 'deciding', description: 'published' },
      },
    },
    deciding: {
      description: 'takes up, drops or puts off from a decision request',
      meta: { label: 'takes up, drops or puts off' },
      entry: { type: 'decision', params: ({ context }) => request(context) },
      on: {
        'decision.answered': [
          {
            guard: 'answersProposals',
            target: 'answering',
            description: 'answered, and the policy names a host for the places the items came from', meta: { label: 'to publish' },
            actions: assign(({ event }) => (event.type === 'decision.answered' ? { answer: { option: event.option, reason: event.reason, by: { ...event.by } } } : {})),
          },
          { guard: 'takenUp', target: 'taken-up', description: 'take up' },
          { guard: 'dropped', target: 'dropped', description: 'drop' },
          { target: 'put-off', description: 'put off' },
        ],
      },
    },
    answering: {
      description: 'publishes the answer to the host for each place the items came from, once',
      meta: { label: 'publishes the answers' },
      entry: {
        type: 'answers',
        params: ({ context }) => ({
          host: context.host ?? '',
          choice: context.answer?.option ?? '',
          reason: context.answer?.reason ?? '',
          by: context.answer?.by ?? {},
          places: placesOf(context.read?.members ?? []),
        }),
      },
      on: {
        'answers.published': [
          { guard: 'wasTakenUp', target: 'taken-up', description: 'published, taken up', meta: { label: 'taken up' } },
          { guard: 'wasDropped', target: 'dropped', description: 'published, dropped', meta: { label: 'dropped' } },
          { target: 'put-off', description: 'published, put off', meta: { label: 'put off' } },
        ],
      },
    },
    'taken-up': { type: 'final' },
    dropped: { type: 'final' },
    'put-off': { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const inbox = defineFlow({
  machine,
  input,
  events,
  accepted: { state: 'taken-up', binding: (context: Context) => ({ item: context.read?.item ?? '' }) },
});
