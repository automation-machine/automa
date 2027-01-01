// The place flow: a judge decides where an item that was taken up stands in the
// order of the work. Whoever starts the run proposes a milestone and a place in
// it, the runtime reads the policy and the milestones from the base and the
// item from the logs, and the judge places it or leaves it as it is from a
// decision request.
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { personRequired } from '../kernel/decision.ts';
import type { DecisionRequest } from '../kernel/decision.ts';
import { defineFlow, effects, ownFields } from '../kernel/flow.ts';
import type { EventOf } from '../kernel/flow.ts';
import { quoted } from '../render.ts';
import { policyEffect, policyRecorded } from '../runtime/candidate.ts';
import { questionEffect, questionPublished } from '../runtime/host.ts';
import { placeEffect, PLACE_VERSION, placeRead, placeUnavailable } from '../runtime/milestones.ts';
import { shown } from './inbox.ts';

/** Where a project keeps the policy of this flow. */
export const POLICY_PATH = '.automa/policies/place.json';

/** What a project chooses for this flow. */
export const policy = z.strictObject({
  format: z.literal(1).describe('The version of this policy format.'),
  judges: z.array(z.enum(['person', 'agent'])).min(1).describe('Who may decide a place. A judge is always asked: the policy decides none itself.'),
  person: z.enum(['declared', 'verified']).describe('How a person who decides has to be recognized. Left out, it is "declared". With "verified", `automa answer` cannot answer.').optional(),
  // No default: a run that follows a policy without it takes the steps it took before the setting.
  host: z
    .enum(['local'])
    .describe('Where the question about a place is published. "local" keeps it on the computer that ran the flow. Left out, nothing is published.')
    .optional(),
});

const input = z
  .strictObject({
    /** The name of the item, as `automa milestones` lists it. */
    item: z.string().min(1),
    /** The name of the milestone. Without it, the item is taken out of its milestone. */
    milestone: z.string().min(1).optional(),
    /** The item to stand before. Without it, the item is last. */
    before: z.string().min(1).optional(),
    /** The branch whose milestones and policy the run follows. */
    base: z.string().min(1),
  })
  .refine((given) => given.before === undefined || given.milestone !== undefined, { path: ['before'], message: 'expected a milestone with an item to stand before' });

const events = {
  'policy.recorded': policyRecorded(policy),
  'place.read': placeRead,
  'place.unavailable': placeUnavailable,
  'question.published': questionPublished,
};

type Read = z.infer<typeof placeRead>;
type Policy = z.infer<typeof policy>;
type Context = { input: z.infer<typeof input>; base: string; judges: Policy['judges']; person: Policy['person']; host: Policy['host']; read: Read | null };

/** Where the item stands now, in words of the runtime. */
function standsNow(now: Read['now']): string {
  if (now === null) return 'It has no place now.';
  if (now.position === null) return `It was placed in the milestone "${now.milestone}", which the document no longer has, so it has no place now.`;
  return `It is now in the milestone "${now.milestone}", as number ${now.position} of ${now.of}.`;
}

/** The changes started for the item, each with how it stands. */
function changes(read: Read): string {
  if (read.changes.length === 0) return 'No change was started for it.';
  return ['Changes started for it:', ...read.changes.flatMap(({ run, standing, why }) => [`In the run ${run}: ${standing}.`, ...(why === '' ? [] : quoted(why))])].join('\n');
}

/** The proposed milestone with its goal and the order its items would get. Every line of another's text is marked. */
function proposed(read: Read): string[] {
  const { milestone, order, item } = read;
  if (milestone === null) return [];
  return [
    [`The milestone "${milestone.name}": ${milestone.title}`, 'Its outcome:', ...quoted(milestone.outcome)].join('\n'),
    [`It serves the goal "${milestone.goal.id}": ${milestone.goal.title}`, ...quoted(milestone.goal.text.trimEnd())].join('\n'),
    [
      'The items of the milestone in the order they would get:',
      ...order.flatMap((each, index) => [`${index + 1}. ${each.item}  ${each.kind}${each.item === item ? '  (the item that is placed)' : ''}`, ...quoted(each.text)]),
    ].join('\n'),
  ];
}

function request(context: Context): DecisionRequest {
  const read = context.read;
  if (read === null) throw new Error('No proposed place was read');
  const { item: name, members, milestone, unread } = read;
  const asked = milestone === null ? 'Should this item be taken out of its milestone?' : `Should this item be placed in the milestone "${milestone.name}"?`;
  return {
    point: 'place',
    title: milestone === null ? `Take ${name} out of its milestone` : `Place ${name} in the milestone ${milestone.name}`,
    question: [
      asked,
      standsNow(read.now),
      ['It was taken up with the reason:', ...quoted(read.reason)].join('\n'),
      changes(read),
      ...members.map(shown),
      ...proposed(read),
    ].join('\n\n'),
    options: [
      {
        id: 'place',
        label: 'Place',
        effect:
          milestone === null
            ? 'The run ends as placed, and the item is in no milestone. It is not named as the next work.'
            : 'The run ends as placed, and the item has the place shown above.',
        for: [milestone === null ? 'The item no longer belongs to the milestone.' : 'The order says what comes first, as proposed.'],
        against: [milestone === null ? 'Without a milestone it is not named as the next work until it is placed again.' : 'Every item behind it waits for it.'],
      },
      {
        id: 'leave',
        label: 'Leave',
        effect: 'The run ends as left, and the order stays as it is.',
        for: ['The order that was decided stays.'],
        against: ['What was proposed is not done.'],
      },
    ],
    // The texts, the references and the reasons are in the question, marked line by line, and are not repeated here
    // without the marks.
    evidence: {
      item: name,
      milestone: milestone?.name ?? 'none',
      order: read.order.map(({ item }) => item),
      members: members.map(({ text: _, reference: __, notCorrected: ___, ...rest }) => rest),
    },
    risks:
      unread.length === 0
        ? []
        : [`${unread.length === 1 ? 'A log' : `${unread.length} logs`} could not be read, so a decision or a change that would alter this answer may be hidden: ${unread.join(', ')}.`],
    // The runtime cannot tell what comes first.
    recommendation: null,
    binding: { item: name, milestone: milestone?.name ?? '' },
    mode: 'ask',
    judges: context.judges,
    ...personRequired(context.person),
  };
}

const machine = setup({
  types: {} as { context: Context; input: z.infer<typeof input>; events: EventOf<typeof events> },
  actions: { ...effects, ...policyEffect, ...placeEffect, ...questionEffect },
  guards: {
    // A judge is always asked about a place, so a host is all it takes to have a question to publish.
    hasHost: ({ context }) => context.host !== undefined,
    placed: ({ event }) => event.type === 'decision.answered' && event.option === 'place',
  },
}).createMachine({
  id: 'place',
  version: PLACE_VERSION,
  description: 'Lets a judge decide where an item that was taken up stands in the order of the work.',
  context: ({ input }) => ({ input, base: '', judges: [], person: undefined, host: undefined, read: null }),
  initial: 'recording',
  states: {
    recording: {
      description: 'reads the policy of the place flow from the base',
      meta: { label: 'reads the policy from the base' },
      entry: { type: 'policy', params: ({ context }) => ({ base: context.input.base, policy: POLICY_PATH }) },
      on: {
        'policy.recorded': {
          target: 'reading',
          description: 'recorded',
          actions: assign(({ event }) => (event.type === 'policy.recorded' ? { base: event.base, judges: event.policy.judges, person: event.policy.person, host: event.policy.host } : {})),
        },
      },
    },
    reading: {
      description: 'reads the milestones from the base and the item from the logs, and finds out whether the place can be given',
      meta: { label: 'reads the milestones and the item' },
      entry: { type: 'place', params: ({ context }) => ({ item: context.input.item, milestone: context.input.milestone ?? null, before: context.input.before ?? null, base: context.base }) },
      on: {
        'place.read': [
          {
            guard: 'hasHost',
            target: 'publishing',
            description: 'can be given, and the policy names a host', meta: { label: 'given, to publish' },
            actions: assign(({ event }) => (event.type === 'place.read' ? { read: ownFields(event) } : {})),
          },
          {
            target: 'deciding',
            description: 'can be given',
            actions: assign(({ event }) => (event.type === 'place.read' ? { read: ownFields(event) } : {})),
          },
        ],
        'place.unavailable': { target: 'stopped', description: 'cannot be given' },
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
      description: 'places the item or leaves it as it is, from a decision request',
      meta: { label: 'places the item or leaves it' },
      entry: { type: 'decision', params: ({ context }) => request(context) },
      on: {
        'decision.answered': [
          { guard: 'placed', target: 'placed', description: 'place' },
          { target: 'left', description: 'leave' },
        ],
      },
    },
    placed: { type: 'final' },
    left: { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const place = defineFlow({
  machine,
  input,
  events,
  accepted: { state: 'placed', binding: (context: Context) => ({ item: context.read?.item ?? '' }) },
});
