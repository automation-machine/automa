// Proves the project setup: Node runs this TypeScript file directly, and
// XState's transition function is pure, which DR-0001 and DR-0004 rely on.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMachine, initialTransition, transition } from 'xstate';

const machine = createMachine({
  id: 'setup',
  initial: 'waiting',
  states: {
    waiting: { on: { reviewed: { target: 'done', actions: 'publish' } } },
    done: { type: 'final' },
  },
});

test('the same state and event give the same next state', () => {
  const [start] = initialTransition(machine);
  const [first] = transition(machine, start, { type: 'reviewed' });
  const [second] = transition(machine, start, { type: 'reviewed' });

  assert.equal(start.value, 'waiting');
  assert.equal(first.value, 'done');
  assert.deepEqual(second.value, first.value);
  assert.equal(first.status, 'done');
});

test('a transition returns its actions as data and runs none of them', () => {
  const [start] = initialTransition(machine);
  const [, actions] = transition(machine, start, { type: 'reviewed' });

  assert.deepEqual(
    actions.map((action) => action.type),
    ['publish'],
  );
});

test('an event the state does not allow leaves the state unchanged', () => {
  const [start] = initialTransition(machine);
  const [next] = transition(machine, start, { type: 'approved' });

  assert.equal(next.value, 'waiting');
});
