// A time limit that counts only the time the computer is awake. A computer
// that is put on standby stops the work together with the clock of the limit,
// so a review or a check does not fail because the lid was closed.
const TICK_MS = 1_000;

/** A gap between two ticks that is longer than this is standby, and counts as one tick. */
const LONGEST_GAP_MS = 10_000;

/** Calls `expire` when the work has had `ms` milliseconds. Returns how to stop counting. */
export function limitAwake(ms: number, expire: () => void, now: () => number = Date.now): () => void {
  let left = ms;
  let timer: NodeJS.Timeout;
  const wait = () => {
    const tick = Math.min(TICK_MS, left);
    const from = now();
    timer = setTimeout(() => {
      const passed = now() - from;
      // At least the tick has passed, also when the clock of the computer was set back.
      left -= passed > LONGEST_GAP_MS ? tick : Math.max(tick, passed);
      if (left <= 0) expire();
      else wait();
    }, tick);
  };
  wait();
  return () => clearTimeout(timer);
}
