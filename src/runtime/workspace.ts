// A worker that reads a candidate. The runtime writes the files of the
// candidate's commit to a directory of its own and runs an agent harness
// there, so the worker reads what was committed and not what lies in the
// working tree. Afterwards the runtime compares the directory with the commit:
// a worker that was only allowed to read and changed a file has failed,
// whatever its harness was told.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Usage, WorkerIdentity } from '../kernel/flow.ts';
import { InvalidAnswer } from '../kernel/runner.ts';
import type { Worker, WorkerContext, WorkerTask } from '../kernel/runner.ts';
import { exportCommit, holdsCommit } from './git.ts';
import { itemsForReview, knownSuggestions } from './inbox.ts';
import { diffOf } from './runs.ts';

const DIFF_LIMIT = 200_000;
/** The directory for the output of the checks, inside the one the worker reads. */
const OUTPUT_DIRECTORY = 'automa-check-output';

/** What a harness is asked to do: answer a prompt in a directory. */
export type HarnessRequest = {
  prompt: string;
  /** The JSON Schema the answer must have, or null. */
  form: Record<string, unknown> | null;
  /** The directory that holds the candidate. The harness runs there. */
  directory: string;
  /** The directory around it, for what the harness needs, such as a configuration file. */
  root: string;
  /** Whether the agent may change the files of the directory. It may always read them, and never do more. */
  write: boolean;
  signal: AbortSignal;
  /** Says what the harness reported that the task used. */
  report?: ((usage: Usage) => void) | undefined;
  /** Says which models the harness reported for the task, as it wrote their names. */
  reportModels?: ((models: string[]) => void) | undefined;
};

/** An agent harness as the runtime uses it. An adapter makes one. */
export type Harness = {
  identity: WorkerIdentity;
  /** Runs the harness and returns its answer as data. */
  run(request: HarnessRequest): Promise<unknown>;
};

/** Makes a worker that performs a read-only task on the candidate the task names in its inputs. */
export function readsCandidate(repository: string, harness: Harness): Worker {
  const worker = async (task: WorkerTask, { signal, report, reportModels, state }: WorkerContext): Promise<unknown> => {
    const { candidate, base } = task.inputs;
    // A review of a correction is given only what differs from the candidate that was reviewed before.
    const since = typeof task.inputs.since === 'string' ? task.inputs.since : undefined;
    if (typeof candidate !== 'string' || typeof base !== 'string') throw new Error('The task names no candidate and base to read');
    if (task.permissions.length !== 1 || task.permissions[0] !== 'read') {
      throw new Error(`This worker only reads, and the task gives the permissions ${JSON.stringify(task.permissions)}`);
    }
    const root = mkdtempSync(join(tmpdir(), 'automa-worker-'));
    try {
      const directory = join(root, 'candidate');
      exportCommit(repository, candidate, root, directory);
      const earlier = earlierSuggestions(repository, task);
      const items = itemsToRepeat(repository, task);
      const outputs = writeOutputs(directory, task.checkOutputs ?? []);
      const prompt = promptFor(task, [
        'The current directory holds the files of the candidate. You may read them. You may not change anything, run commands or use the network.',
        ...outputs.lines,
        // A task about the base itself, such as planning, has no changes to show.
        ...(candidate === base
          ? []
          : [
              '',
              since === undefined ? 'The changes of the candidate against its base:' : `The changes of the candidate since ${since}, which was reviewed before:`,
              '```diff',
              changes(repository, base, candidate, since).trimEnd(),
              '```',
            ]),
        ...items.lines,
        ...earlier.lines,
      ]);
      const result = await harness.run({ prompt, form: task.form, directory, root, write: false, signal, report, reportModels });
      // The runtime's own files are verified and taken out first, so the rest is compared with the commit.
      if (!outputs.takeOut() || !holdsCommit(repository, candidate, root, directory)) {
        throw new Error('The worker changed files in a task that only let it read');
      }
      earlier.check(result, items.listed);
      items.check(result);
      const repeated = items.repeated(result);
      if (repeated.length > 0) state?.({ repeated });
      return result;
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
  return Object.assign(worker, { identity: harness.identity });
}

/**
 * Writes the output of each check to a file, in a directory whose name the candidate does not use. `lines`
 * tells the worker where they are. `takeOut` removes them and says whether they were as they were written.
 */
function writeOutputs(directory: string, outputs: { check: string; output: string }[]): { lines: string[]; takeOut(): boolean } {
  if (outputs.length === 0) return { lines: [], takeOut: () => true };
  const name = makeFreeDirectory(directory, OUTPUT_DIRECTORY);
  const own = join(directory, name);
  const files = outputs.map(({ check, output }, index) => {
    // The number keeps two checks apart, and the rest of the name holds only what every file system takes.
    const label = check.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-|-$/g, '');
    const file = `${index + 1}-${label || 'check'}.txt`;
    const bytes = Buffer.from(output, 'utf8');
    writeFileSync(join(own, file), bytes);
    return { check, file, bytes };
  });
  return {
    lines: [
      '',
      `The directory ${name}/ holds the full output of each check, one file for each. These files come from the runtime and are not part of the candidate. A check's result and the end of its output are among the inputs.`,
      ...files.map(({ check, file }) => `- The check ${JSON.stringify(check)}: ${name}/${file}`),
    ],
    takeOut() {
      try {
        const unchanged =
          lstatSync(own).isDirectory() &&
          readdirSync(own).length === files.length &&
          files.every(({ file, bytes }) => lstatSync(join(own, file)).isFile() && readFileSync(join(own, file)).equals(bytes));
        if (unchanged) rmSync(own, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        return unchanged;
      } catch {
        // A file or the directory is gone, or is something else now.
        return false;
      }
    },
  };
}

/** Makes a directory under `name`, or under the name with a number when the candidate has something there. */
function makeFreeDirectory(parent: string, name: string): string {
  for (let number = 1; ; number++) {
    const free = number === 1 ? name : `${name}-${number}`;
    try {
      mkdirSync(join(parent, free));
      return free;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/**
 * What a task that asks for suggestions is told of those made before, so the worker can say which of them a new
 * one repeats, and the check of the names an answer gives. The same for a worker that reads and one that writes.
 */
export function earlierSuggestions(repository: string, task: WorkerTask): { lines: string[]; check(result: unknown, listed?: Set<string>): void } {
  const properties = (task.form?.properties ?? {}) as Record<string, unknown>;
  if (!Object.hasOwn(properties, 'suggestions')) return { lines: [], check: () => {} };
  // A task that is not to see the suggestions of its own run has to say which run that is. Without it, they
  // would all be given, so the task is refused.
  if (task.withoutOwnSuggestions === true && task.run === undefined) throw new Error('The task is to be given no suggestions of its own run, and does not say which run it belongs to');
  const known = knownSuggestions(repository, task.withoutOwnSuggestions === true ? task.run : undefined);
  return {
    lines: [
      '',
      'The suggestions made before, with how often each was made and what was decided. When a suggestion of yours says the same as one or more of them, give their names under repeats:',
      JSON.stringify(known.groups, null, 2),
    ],
    // `listed` holds the items the task listed beside the suggestions, which a suggestion may repeat as well.
    check(result, listed = new Set()) {
      const unknown = repeatedIn(result).filter((name) => !known.ids.has(name) && !listed.has(name));
      if (unknown.length > 0) throw new InvalidAnswer(`The answer says that a suggestion repeats ${unknown.map((name) => `"${name}"`).join(', ')}, which no earlier suggestion is named`);
    },
  };
}

/**
 * What a review is told of the items of the inbox other than suggestions, open and decided, and the check of the
 * names its findings give. A review that is not to be told is given nothing, and its names are not checked.
 * `repeated` gives the name, kind and text of each item the findings of an answer name, from the list the review
 * was given, for the record of its result.
 */
function itemsToRepeat(
  repository: string,
  task: WorkerTask,
): { lines: string[]; listed: Set<string>; check(result: unknown): void; repeated(result: unknown): { name: string; kind: string; text: string }[] } {
  if (task.openItems !== true) return { lines: [], listed: new Set(), check: () => {}, repeated: () => [] };
  const items = itemsForReview(repository, task.withoutOwnSuggestions === true ? task.run : undefined);
  const listed = new Set(items.map(({ name }) => name));
  return {
    listed,
    lines:
      items.length === 0
        ? ['', 'The inbox holds no item other than a suggestion, so no finding of yours repeats one. Leave repeats of every finding empty. The name of a suggestion does not belong there.']
        : [
            '',
            'The items of the inbox, each with its name, its kind, its text and whether it is open, was taken up or was dropped. Report what you see all the same, also when it is among them. When a finding of yours says the same as one or more of them, give their names under repeats of that finding:',
            JSON.stringify(items, null, 2),
          ],
    check(result) {
      const unknown = repeatedByFindings(result).filter((name) => !listed.has(name));
      if (unknown.length > 0) throw new InvalidAnswer(`The answer says that a finding repeats ${unknown.map((name) => `"${name}"`).join(', ')}, which the task did not list as an item`);
    },
    repeated(result) {
      const named = new Set(repeatedByFindings(result));
      return items.filter(({ name }) => named.has(name)).map(({ name, kind, text }) => ({ name, kind, text }));
    },
  };
}

/** The names an answer gives under `repeats` in its findings. */
function repeatedByFindings(result: unknown): string[] {
  const found = (result as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(found)) return [];
  return found.flatMap((each) => {
    const repeats = (each as { repeats?: unknown } | null)?.repeats;
    return Array.isArray(repeats) ? repeats.filter((name) => typeof name === 'string') : [];
  });
}

/** The names an answer gives under `repeats` in its suggestions. */
function repeatedIn(result: unknown): string[] {
  const made = (result as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(made)) return [];
  return made.flatMap((each) => {
    const repeats = (each as { repeats?: unknown } | null)?.repeats;
    return Array.isArray(repeats) ? repeats.filter((name) => typeof name === 'string') : [];
  });
}

function changes(repository: string, base: string, candidate: string, since?: string): string {
  const diff = diffOf(repository, base, candidate, since);
  return diff.length <= DIFF_LIMIT ? diff : `${diff.slice(0, DIFF_LIMIT)}\n[The diff is longer than this. Read the files for the rest.]`;
}

/** The task as text for an agent. The same text goes to every harness. `rules` says what the agent has and may do. */
export function promptFor(task: WorkerTask, rules: string[]): string {
  return [
    task.objective,
    '',
    'The inputs of the task:',
    JSON.stringify(task.inputs, null, 2),
    '',
    ...rules,
    '',
    'Answer with one JSON object and nothing else. It must be valid by this JSON Schema:',
    JSON.stringify(task.form ?? {}, null, 2),
  ].join('\n');
}
