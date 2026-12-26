// The suggestion flow: a judge decides whether the project acts on a
// suggestion a worker made, together with those that say the same. The runtime reads the suggestion from the log it
// is kept in, and the judge accepts or rejects it from a decision request. The
// answer is recorded with what the judge saw, like any other decision, so a
// project can later try a judge agent against the answers people gave.
import { assign, setup } from 'xstate';
import { z } from 'zod';
import type { DecisionRequest } from '../kernel/decision.ts';
import { defineFlow, effects } from '../kernel/flow.ts';
import type { EventOf } from '../kernel/flow.ts';
import { quoted } from '../render.ts';
import { suggestionEffect, suggestionRead, suggestionUnavailable } from '../runtime/suggestions.ts';

const input = z.strictObject({
  /** The name of the suggestion, as `automa suggestions` lists it. */
  suggestion: z.string().min(1),
});

const events = {
  'suggestion.read': suggestionRead,
  'suggestion.unavailable': suggestionUnavailable,
};

type Context = { input: z.infer<typeof input>; suggestion: z.infer<typeof suggestionRead> | null };

type Member = z.infer<typeof suggestionRead>['members'][number];

const fromOf = ({ role, flow }: Member) => `${role === null ? 'a worker' : `the ${role}`} of a ${flow} run`;

function request(context: Context): DecisionRequest {
  const { suggestion } = context;
  const members = suggestion?.members ?? [];
  const [only] = members;
  const runs = new Set(members.map(({ run }) => run)).size;
  // The text is part of the question, so a judge reads all of it however long it is. Every line of it is
  // marked as quoted, so nothing a worker wrote can pass for a line of the runtime.
  const texts = members.map((member) =>
    [...(members.length === 1 ? [] : [`${member.suggestion}, from ${fromOf(member)}, ${member.at.slice(0, 10)}: ${member.title}`]), ...quoted(member.text)].join('\n'),
  );
  const asked =
    members.length === 1 && only !== undefined
      ? `Should the project act on this suggestion from ${fromOf(only)}?`
      : `Should the project act on this suggestion? It was made ${members.length} times, in ${runs} ${runs === 1 ? 'run' : 'runs'}, and each worker after the first said that it repeats an earlier one.`;
  return {
    point: 'suggestion',
    title: `Decide the suggestion: ${suggestion?.title ?? ''}`,
    question: [asked, ...texts].join('\n\n'),
    options: [
      {
        id: 'accept',
        label: 'Accept',
        effect: 'The run ends as accepted. The suggestion is listed as accepted, and acting on it is a change of its own.',
        for: [
          members.length === 1 && only !== undefined
            ? `It comes from ${fromOf(only)}, which met this while it did a real task.`
            : `It was made ${members.length} times, in ${runs} ${runs === 1 ? 'run' : 'runs'}, by workers that met this while they did real tasks.`,
        ],
        against: ['Acting on it costs work, and what it adds to a task or a flow has to be kept up afterwards.'],
      },
      {
        id: 'reject',
        label: 'Reject',
        effect: 'The run ends as rejected. The suggestion is listed as rejected, with the reason.',
        for: ['The setup stays as simple as it is.'],
        against: ['The next worker with the same kind of task may meet the same.'],
      },
    ],
    // The text is in the question, marked line by line, and is not repeated here without the marks.
    evidence: { suggestion: suggestion?.suggestion ?? '', made: members.length, members: members.map(({ text: _, ...described }) => described) },
    risks:
      suggestion === null || suggestion.unread.length === 0
        ? []
        : [`${suggestion.unread.length === 1 ? 'A log' : `${suggestion.unread.length} logs`} could not be read, so an earlier decision of this suggestion may be hidden: ${suggestion.unread.join(', ')}.`],
    // The runtime cannot tell a good suggestion from a poor one.
    recommendation: null,
    binding: { suggestion: suggestion?.suggestion ?? '' },
    mode: 'ask',
    judges: ['person'],
  };
}

const machine = setup({
  types: {} as { context: Context; input: z.infer<typeof input>; events: EventOf<typeof events> },
  actions: { ...effects, ...suggestionEffect },
  guards: {
    accepted: ({ event }) => event.type === 'decision.answered' && event.option === 'accept',
  },
}).createMachine({
  id: 'suggestion',
  version: '3',
  description: 'Lets a judge decide whether the project acts on a suggestion a worker made.',
  context: ({ input }) => ({ input, suggestion: null }),
  initial: 'reading',
  states: {
    reading: {
      description: 'reads the suggestion and those that say the same from the logs, and finds out whether they were decided before',
      entry: { type: 'suggestion', params: ({ context }) => ({ suggestion: context.input.suggestion }) },
      on: {
        'suggestion.read': {
          target: 'deciding',
          description: 'found, and not decided before',
          actions: assign(({ event }) => {
            if (event.type !== 'suggestion.read') return {};
            const { type: _, ...read } = event;
            return { suggestion: read };
          }),
        },
        'suggestion.unavailable': { target: 'stopped', description: 'not found, or decided before' },
      },
    },
    deciding: {
      description: 'accepts or rejects from a decision request',
      entry: { type: 'decision', params: ({ context }) => request(context) },
      on: {
        'decision.answered': [
          { guard: 'accepted', target: 'accepted', description: 'accept' },
          { target: 'rejected', description: 'reject' },
        ],
      },
    },
    accepted: { type: 'final' },
    rejected: { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const suggestion = defineFlow({
  machine,
  input,
  events,
  accepted: { state: 'accepted', binding: (context: Context) => ({ suggestion: context.suggestion?.suggestion ?? '' }) },
});
