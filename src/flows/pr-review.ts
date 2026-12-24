// The PR review flow: a candidate is reviewed against its base without being
// changed. The runtime records the candidate, a reviewer reviews it, the
// runtime runs the required checks, and a judge decides.
import { assign, setup } from 'xstate';
import { z } from 'zod';
import { defineFlow, effects } from '../kernel/flow.ts';
import type { EventOf, Task } from '../kernel/flow.ts';
import { candidateEffect, candidateRecorded } from '../runtime/candidate.ts';
import { check, checksEffect, checksFinished } from '../runtime/checks.ts';

const input = z.strictObject({
  /** The name of what is reviewed, such as a branch, and of what it is compared with. */
  candidate: z.string().min(1),
  base: z.string().min(1),
  /** How many times the review may be asked for before the run stops. */
  attempts: z.int().min(1),
  /** The checks that must pass. */
  checks: z.array(check),
});

const events = {
  'candidate.recorded': candidateRecorded,
  'review.returned': z.strictObject({
    /** The commit the reviewer read. */
    candidate: z.string(),
    summary: z.string(),
    findings: z.array(z.strictObject({ file: z.string(), line: z.int().positive().optional(), text: z.string() })),
  }),
  'checks.finished': checksFinished,
  'judge.approved': z.strictObject({}),
  'judge.rejected': z.strictObject({}),
};

type Input = z.infer<typeof input>;
type Context = { input: Input; candidate: string; base: string; files: string[]; failed: number };

const machine = setup({
  types: {} as { context: Context; input: Input; events: EventOf<typeof events> },
  actions: { ...effects, ...candidateEffect, ...checksEffect },
  guards: {
    attemptsLeft: ({ context }) => context.failed + 1 < context.input.attempts,
    checksPassed: ({ context, event }) =>
      event.type === 'checks.finished' &&
      event.candidate === context.candidate &&
      event.results.every((result) => result.exitCode === 0),
  },
}).createMachine({
  id: 'pr-review',
  version: '1',
  context: ({ input }) => ({ input, candidate: '', base: '', files: [], failed: 0 }),
  initial: 'recording',
  states: {
    recording: {
      entry: {
        type: 'candidate',
        params: ({ context }) => ({ candidate: context.input.candidate, base: context.input.base }),
      },
      on: {
        'candidate.recorded': {
          target: 'reviewing',
          actions: assign(({ event }) => ({ candidate: event.candidate, base: event.base, files: event.files })),
        },
      },
    },
    reviewing: {
      entry: {
        type: 'task',
        params: ({ context }): Task => ({
          role: 'reviewer',
          objective: 'Review the changes of the candidate against the base and report what you find.',
          inputs: { candidate: context.candidate, base: context.base, files: context.files },
          permissions: ['read'],
          binding: { candidate: context.candidate },
          result: 'review.returned',
        }),
      },
      on: {
        'review.returned': { target: 'testing' },
        'task.failed': [
          {
            guard: 'attemptsLeft',
            target: 'reviewing',
            reenter: true,
            actions: assign({ failed: ({ context }) => context.failed + 1 }),
          },
          { target: 'stopped' },
        ],
      },
    },
    testing: {
      entry: {
        type: 'checks',
        params: ({ context }) => ({ candidate: context.candidate, checks: context.input.checks }),
      },
      on: {
        'checks.finished': [{ guard: 'checksPassed', target: 'deciding' }, { target: 'rejected' }],
      },
    },
    deciding: {
      on: {
        'judge.approved': { target: 'approved' },
        'judge.rejected': { target: 'rejected' },
      },
    },
    approved: { type: 'final' },
    rejected: { type: 'final' },
    stopped: { type: 'final' },
  },
});

export const prReview = defineFlow({ machine, input, events });
