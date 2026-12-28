// A worker that reads a candidate. The runtime writes the files of the
// candidate's commit to a directory of its own and runs an agent harness
// there, so the worker reads what was committed and not what lies in the
// working tree. Afterwards the runtime compares the directory with the commit:
// a worker that was only allowed to read and changed a file has failed,
// whatever its harness was told.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Usage, WorkerIdentity } from '../kernel/flow.ts';
import type { Worker, WorkerTask } from '../kernel/runner.ts';
import { exportCommit, holdsCommit } from './git.ts';
import { diffOf } from './runs.ts';
import { knownSuggestions } from './suggestions.ts';

const DIFF_LIMIT = 200_000;

/** What a harness is asked to do: answer a prompt in a directory. */
export type HarnessRequest = {
  prompt: string;
  /** The JSON Schema the answer must have, or null. */
  form: Record<string, unknown> | null;
  /** The directory that holds the candidate. The harness runs there. */
  directory: string;
  /** A directory beside it for what the harness needs, such as a configuration file. */
  root: string;
  /** Whether the agent may change the files of the directory. It may always read them, and never do more. */
  write: boolean;
  signal: AbortSignal;
  /** Says what the harness reported that the task used. */
  report?: ((usage: Usage) => void) | undefined;
};

/** An agent harness as the runtime uses it. An adapter makes one. */
export type Harness = {
  identity: WorkerIdentity;
  /** Runs the harness and returns its answer as data. */
  run(request: HarnessRequest): Promise<unknown>;
};

/** Makes a worker that performs a read-only task on the candidate the task names in its inputs. */
export function readsCandidate(repository: string, harness: Harness): Worker {
  const worker = async (task: WorkerTask, { signal, report }: { signal: AbortSignal; report?: (usage: Usage) => void }): Promise<unknown> => {
    const { candidate, base } = task.inputs;
    if (typeof candidate !== 'string' || typeof base !== 'string') throw new Error('The task names no candidate and base to read');
    if (task.permissions.length !== 1 || task.permissions[0] !== 'read') {
      throw new Error(`This worker only reads, and the task gives the permissions ${JSON.stringify(task.permissions)}`);
    }
    const root = mkdtempSync(join(tmpdir(), 'automa-worker-'));
    try {
      const directory = join(root, 'candidate');
      exportCommit(repository, candidate, root, directory);
      const earlier = earlierSuggestions(repository, task);
      const prompt = promptFor(task, [
        'The current directory holds the files of the candidate. You may read them. You may not change anything, run commands or use the network.',
        // A task about the base itself, such as planning, has no changes to show.
        ...(candidate === base ? [] : ['', 'The changes of the candidate against its base:', '```diff', changes(repository, base, candidate).trimEnd(), '```']),
        ...earlier.lines,
      ]);
      const result = await harness.run({ prompt, form: task.form, directory, root, write: false, signal, report });
      if (!holdsCommit(repository, candidate, root, directory)) {
        throw new Error('The worker changed files in a task that only let it read');
      }
      earlier.check(result);
      return result;
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  };
  return Object.assign(worker, { identity: harness.identity });
}

/**
 * What a task that asks for suggestions is told of those made before, so the worker can say which of them a new
 * one repeats, and the check of the names an answer gives. The same for a worker that reads and one that writes.
 */
export function earlierSuggestions(repository: string, task: WorkerTask): { lines: string[]; check(result: unknown): void } {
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
    check(result) {
      const unknown = repeatedIn(result).filter((name) => !known.ids.has(name));
      if (unknown.length > 0) throw new Error(`The answer says that a suggestion repeats ${unknown.map((name) => `"${name}"`).join(', ')}, which no earlier suggestion is named`);
    },
  };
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

function changes(repository: string, base: string, candidate: string): string {
  const diff = diffOf(repository, base, candidate);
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
