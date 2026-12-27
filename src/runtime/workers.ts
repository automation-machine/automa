// Which worker takes which role in a repository. A project says it in
// .automa/workers.json: for each role, an agent harness and a model. A flow
// names only the role, so changing this file changes no flow and no policy.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { claudeCode } from '../adapters/claude-code.ts';
import { openCode } from '../adapters/opencode.ts';
import type { Worker } from '../kernel/runner.ts';
import { readsCandidate } from './workspace.ts';
import { writesChange } from './writing.ts';
import type { Harness } from './workspace.ts';

/** The path of the file, from the root of the repository. */
export const WORKERS_PATH = '.automa/workers.json';

const common = {
  name: z.string().min(1).optional().describe('The name of the worker in the log. Default: the name of the harness.'),
  command: z
    .array(z.string())
    .min(1)
    .optional()
    .describe('The program that starts the harness, with its first arguments. Default: the name of the harness on the path.'),
};

/** The definition of the file. */
export const workers = z.strictObject({
  format: z.literal(1).describe('The version of this format.'),
  roles: z
    .record(
      z.string().min(1),
      z.discriminatedUnion('harness', [
        z.strictObject({
          harness: z.literal('claude-code'),
          model: z.string().min(1).optional().describe('The model, as Claude Code names it. Without one, Claude Code chooses.'),
          effort: z.string().min(1).optional().describe('How much the model reasons, as Claude Code names the levels, such as medium. Without one, Claude Code chooses.'),
          ...common,
        }),
        z.strictObject({
          harness: z.literal('opencode'),
          model: z.string().min(1).describe('The model, as OpenCode names it: provider/model, with #variant for a reasoning effort.'),
          ...common,
        }),
      ]),
    )
    .describe('The worker of each role a flow names, such as reviewer.'),
});

/**
 * Reads the workers of a repository from its working tree. Who does the work
 * is not a rule a candidate is judged by, so the file is not read from the
 * base: the result of every task is validated whoever produced it.
 */
export function loadWorkers(repository: string): Record<string, Worker> {
  const file = join(repository, WORKERS_PATH);
  if (!existsSync(file)) return {};
  let parsed: z.infer<typeof workers>;
  try {
    parsed = workers.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    const detail = error instanceof z.ZodError ? z.prettifyError(error) : 'It is not valid JSON.';
    throw new Error(`${WORKERS_PATH} is not valid.\n${detail}`);
  }
  return Object.fromEntries(
    Object.entries(parsed.roles).map(([role, { harness, ...options }]) => [role, workerOf(repository, harnessOf(harness, options))]),
  );
}

/** A worker for either kind of task: one that only reads, and one that also writes. The task says which. */
function workerOf(repository: string, harness: Harness): Worker {
  const reads = readsCandidate(repository, harness);
  const writes = writesChange(repository, harness);
  const worker: Worker = (task, context) => (task.permissions.includes('write') ? writes(task, context) : reads(task, context));
  return Object.assign(worker, { identity: harness.identity });
}

function harnessOf(
  harness: 'claude-code' | 'opencode',
  options: { name?: string | undefined; model?: string | undefined; effort?: string | undefined; command?: string[] | undefined },
): Harness {
  // An option that is not set is left out, so the adapter's default applies.
  const set = Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined));
  return harness === 'claude-code' ? claudeCode(set) : openCode({ model: options.model ?? '', ...set });
}
