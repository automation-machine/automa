// The intake flow: a person or a program puts one item into the inbox, and the
// run ends. No judge is asked and no worker takes part, so the flow has no
// policy. What the item is for is decided later.
import { setup } from 'xstate';
import { z } from 'zod';
import { defineFlow, effects } from '../kernel/flow.ts';
import type { EventOf } from '../kernel/flow.ts';
import { intakeEffect, itemRecorded, itemRefused, PUT_IN_KINDS } from '../runtime/inbox.ts';

const input = z.strictObject({
  kind: z.enum(PUT_IN_KINDS),
  text: z.string().regex(/\S/, 'expected a text'),
  /** Where the item came from, such as the address of an issue. It is recorded as given and not looked up. */
  reference: z.string().regex(/\S/, 'expected a reference').regex(/^[^\r\n]*$/, 'expected one line').optional(),
  /** The names of the earlier items this one repeats, with spaces or commas between them. */
  repeats: z.string().optional(),
  /** Who puts it in. The name Git has for the user when none is given. */
  by: z.string().regex(/\S/, 'expected a name').optional(),
});

const events = {
  'item.recorded': itemRecorded,
  'item.refused': itemRefused,
};

type Context = { input: z.infer<typeof input> };

const machine = setup({
  types: {} as { context: Context; input: z.infer<typeof input>; events: EventOf<typeof events> },
  actions: { ...effects, ...intakeEffect },
}).createMachine({
  id: 'intake',
  version: '1',
  description: 'Puts one item into the inbox.',
  context: ({ input }) => ({ input }),
  initial: 'recording',
  states: {
    recording: {
      description: 'records the item, unless it says it repeats something that no log holds',
      meta: { label: 'records the item' },
      entry: { type: 'intake', params: ({ context }) => context.input },
      on: {
        'item.recorded': { target: 'recorded', description: 'in order' },
        'item.refused': { target: 'refused', description: 'not in order' },
      },
    },
    recorded: { type: 'final' },
    refused: { type: 'final' },
  },
});

export const intake = defineFlow({
  machine,
  input,
  events,
  accepted: { state: 'recorded', binding: (context: Context) => ({ text: context.input.text }) },
});
