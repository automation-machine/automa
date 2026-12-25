import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limitAwake } from '../src/kernel/limit.ts';

/** Runs a limit on a clock the test controls. */
function clock(t: import('node:test').TestContext, ms: number) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = { time: 0, expired: 0 };
  const stop = limitAwake(ms, () => (state.expired += 1), () => state.time);
  /** One second of work, after which the computer may have slept. */
  const second = (asleep = 0) => {
    state.time += 1_000 + asleep;
    t.mock.timers.tick(1_000);
  };
  return { state, second, stop };
}

test('a limit expires once when the work has had its time', (t) => {
  const { state, second } = clock(t, 3_000);

  second();
  second();
  assert.equal(state.expired, 0);
  second();
  second();
  assert.equal(state.expired, 1);
});

test('the time a computer is on standby does not count', (t) => {
  const { state, second } = clock(t, 3_000);

  second();
  second(8 * 60 * 60 * 1_000);
  assert.equal(state.expired, 0);
  second();
  assert.equal(state.expired, 1);
});

test('a busy computer that ticks late does not stretch the limit', (t) => {
  const { state, second } = clock(t, 6_000);

  second(4_000);
  assert.equal(state.expired, 0);
  second();
  assert.equal(state.expired, 1);
});

test('a clock that is set back does not stretch the limit', (t) => {
  const { state, second } = clock(t, 2_000);

  second(-60_000);
  second();
  assert.equal(state.expired, 1);
});

test('a limit that is stopped does not expire', (t) => {
  const { state, second, stop } = clock(t, 2_000);

  second();
  stop();
  second();
  second();
  assert.equal(state.expired, 0);
});
