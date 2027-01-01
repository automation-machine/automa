// Alters the logs of runs, for a test about what holds at a given time and under a given name.
import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const runsOf = (directory: string) => join(directory, '.automa', 'runs');

/** Two names of runs. The first comes before the second. */
export const LOW = 'aaaaaaaa-0000-4000-8000-000000000000';
export const HIGH = 'bbbbbbbb-0000-4000-8000-000000000000';

/** Both ways two runs can have these names. */
export const BOTH_ORDERS = [[LOW, HIGH], [HIGH, LOW]] as const;

/** Gives a run another name, also where other logs name it. */
export function renamed(directory: string, run: string, name: string): void {
  const runs = runsOf(directory);
  for (const file of readdirSync(runs)) writeFileSync(join(runs, file), readFileSync(join(runs, file), 'utf8').replaceAll(run, name));
  renameSync(join(runs, `${run}.jsonl`), join(runs, `${name}.jsonl`));
}

/** Gives every entry of a run's log the same time. */
export function timed(directory: string, run: string, at: string): void {
  const file = join(runsOf(directory), `${run}.jsonl`);
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"at":"[^"]+"/g, `"at":"${at}"`));
}
