// The step runner: it performs what the current state asks for and returns
// the result to the run as an event. A worker's result is data. It becomes
// the event the task named only when it is valid by that event's definition.
import { checkEvent, eventSchemas, readTask, TASK, TASK_FAILED } from './flow.ts';
import type { Task } from './flow.ts';
import type { Run } from './run.ts';

/** A task as a worker receives it, with the form its result must have as JSON Schema. */
export type WorkerTask = Task & { form: Record<string, unknown> | null };

/** Whoever performs a task: a person, an agent in any harness, or a program. */
export type Worker = (task: WorkerTask) => unknown;

export type RunnerOptions = {
  /** The worker that takes each role. */
  workers: Record<string, Worker>;
};

/** The flow or the configuration is wrong, so the runner cannot take the next step. */
export class RunnerError extends Error {
  override name = 'RunnerError';
}

/**
 * Takes steps until the run reaches a final state, or until its state asks
 * for nothing and waits for an event from outside.
 */
export async function runSteps(run: Run, options: RunnerOptions): Promise<'done' | 'waiting'> {
  for (;;) {
    if (run.snapshot().status !== 'active') return 'done';
    const effects = run.effects();
    const [effect] = effects;
    if (effect === undefined) return 'waiting';

    const state = JSON.stringify(run.snapshot().value);
    if (effects.length > 1) throw new RunnerError(`State ${state} asks for ${effects.length} effects, and a step has one`);
    if (effect.type !== TASK) throw new RunnerError(`State ${state} asks for "${effect.type}", which the runtime cannot perform`);

    const read = readTask(run.flow, effect.params);
    if (!read.ok) throw new RunnerError(`State ${state} asks for a task that is not valid: ${read.issues.join('; ')}`);
    const worker = Object.hasOwn(options.workers, read.task.role) ? options.workers[read.task.role] : undefined;
    if (worker === undefined) throw new RunnerError(`No worker takes the role "${read.task.role}"`);

    await performTask(run, read.task, worker);
  }
}

async function performTask(run: Run, task: Task, worker: Worker): Promise<void> {
  const failed = (reason: 'invalid-result' | 'worker-failed', issues: string[]) =>
    run.record({ type: TASK_FAILED, role: task.role, reason, issues });

  let result: unknown;
  try {
    result = await worker({ ...structuredClone(task), form: eventSchemas(run.flow)[task.result] ?? null });
  } catch (error) {
    failed('worker-failed', [error instanceof Error ? error.message : String(error)]);
    return;
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    failed('invalid-result', ['the result is not an object']);
    return;
  }
  // The task names the event. A worker cannot choose another by returning a type.
  const checked = checkEvent(run.flow, { ...result, type: task.result });
  if (!checked.ok) {
    failed('invalid-result', checked.issues);
    return;
  }
  run.record(checked.event);
}
