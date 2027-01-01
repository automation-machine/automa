// Orders texts the same way on every computer.
//
// `localeCompare` follows the language the computer is set to. In Danish, "aa" is a letter of its own that comes
// after "z", so a run whose name begins with "aa" was ordered after one that begins with "bb" on a Danish computer
// and before it on an English one. The same logs then gave two orders. A name of a run and a recorded time are
// compared by their characters instead, which is the same everywhere.

/** Negative when `one` comes before `other`, positive when it comes after, and 0 when they are the same. */
export const inOrder = (one: string, other: string): number => (one < other ? -1 : one > other ? 1 : 0);
