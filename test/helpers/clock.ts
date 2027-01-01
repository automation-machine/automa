// A clock that only moves forward, for tests that need a real order in time. Importing this module replaces Date in
// the process of the test file, so each event that is recorded has a later time than the one before, also when the
// clock of the computer is set back or two events fall in the same millisecond.
const Real = Date;
let last = 0;
const next = () => (last = Math.max(Real.now(), last + 1));

globalThis.Date = class extends Real {
  constructor(...args: unknown[]) {
    super(...((args.length === 0 ? [next()] : args) as [number]));
  }
} as unknown as DateConstructor;
