// The step runner: it performs what the current state asks for and returns
// the result to the run as an event. A worker's result is data. It becomes
// the event the task named only when it is valid by that event's definition.
import { asksJudge, DECISION } from './decision.ts';
import { checkEvent, eventSchemas, readTask, TASK, TASK_FAILED } from './flow.ts';
import type { ReportedModels, Task, TaskFailed, Usage, WorkerIdentity } from './flow.ts';
import { limitAwake } from './limit.ts';
import type { FlowEvent } from './log.ts';
import { answerDecision, EventRefused, pendingDecision } from './run.ts';
import type { Run } from './run.ts';

/** A task as a worker receives it, with the form its result must have as JSON Schema and the run it belongs to. */
export type WorkerTask = Task & { form: Record<string, unknown> | null; run?: string };

/**
 * Whoever performs a task: a person, an agent in any harness, or a program.
 * `signal` is aborted when the task has run out of time. `identity` says who
 * the worker is, for the record. With `report` a worker says what the task
 * used, and the runtime records it with the result, also when the task failed.
 * With `reportModels` it says which models its harness reported, and the
 * runtime records them in the same way, or that none was reported.
 * With `state` the code of the runtime around a harness states the fields the
 * task names under `runtimeFields`; nothing of the answer itself gets there.
 */
export type Worker = ((task: WorkerTask, context: WorkerContext) => unknown) & { identity?: WorkerIdentity };

export type WorkerContext = {
  signal: AbortSignal;
  report?: (usage: Usage) => void;
  reportModels?: (models: string[]) => void;
  state?: (fields: Record<string, unknown>) => void;
};

/**
 * An answer that the runtime's own checks found not to be valid, such as one
 * that names something its task did not list. A worker that throws it has not
 * failed: its answer is recorded as not valid.
 */
export class InvalidAnswer extends Error {
  override name = 'InvalidAnswer';
}

/**
 * Trusted code of the runtime that performs one effect, such as running the
 * required checks, and returns what it found as an event. `key` identifies
 * this step of this run, so a performer that acts outside the repository can
 * find out whether an interrupted attempt already acted. `run` is the name of
 * the run. `takes` says whether a worker takes a role, so a flow can ask before
 * it hands out any task.
 */
export type Performer = (params: unknown, context: { key: string; run: string; takes: (role: string) => boolean }) => FlowEvent | Promise<FlowEvent>;

export type RunnerOptions = {
  /** The worker that takes each role, or how to find them. They are looked for when a task is handed over, so a flow without tasks needs none. */
  workers: Record<string, Worker> | (() => Record<string, Worker>);
  /** The code that performs each effect other than a task. */
  performers?: Record<string, Performer>;
};

/** The flow or the configuration is wrong, so the runner cannot take the next step. */
export class RunnerError extends Error {
  override name = 'RunnerError';
}

/**
 * Takes steps until the run reaches a final state, or until it waits: at a
 * control point for a judge, or in a state that asks for nothing for an event
 * from outside.
 */
export async function runSteps(run: Run, options: RunnerOptions): Promise<'done' | 'waiting'> {
  let workers: Record<string, Worker> | undefined;
  const found = () => (workers ??= typeof options.workers === 'function' ? options.workers() : options.workers);
  const takes = (role: string) => Object.hasOwn(found(), role);
  for (;;) {
    if (run.snapshot().status !== 'active') return 'done';
    const effects = run.effects();
    const [effect] = effects;
    if (effect === undefined) return 'waiting';

    const state = JSON.stringify(run.snapshot().value);
    if (effects.length > 1) throw new RunnerError(`State ${state} asks for ${effects.length} effects, and a step has one`);
    if (effect.type === DECISION) {
      const request = pendingDecision(run);
      // The recommendation is there when no judge is asked; naming it again tells the type checker.
      if (request === null || asksJudge(request) || request.recommendation === null) return 'waiting';
      answerDecision(run, {
        option: request.recommendation.option,
        by: { kind: 'policy', name: 'auto' },
        through: 'policy',
        reason: `The policy takes the recommendation when no risk is listed. ${request.recommendation.reason}`,
      });
      continue;
    }
    if (effect.type !== TASK) {
      const performers = options.performers ?? {};
      const performer = Object.hasOwn(performers, effect.type) ? performers[effect.type] : undefined;
      if (performer === undefined) throw new RunnerError(`State ${state} asks for "${effect.type}", which the runtime cannot perform`);
      const event = await performer(effect.params, { key: run.key(), run: run.id, takes });
      try {
        run.record(event);
      } catch (error) {
        if (!(error instanceof EventRefused)) throw error;
        throw new RunnerError(`"${effect.type}" returned an event that was refused. ${error.message}`);
      }
      continue;
    }

    const read = readTask(run.flow, effect.params);
    if (!read.ok) throw new RunnerError(`State ${state} asks for a task that is not valid: ${read.issues.join('; ')}`);
    const worker = takes(read.task.role) ? found()[read.task.role] : undefined;
    if (worker === undefined) throw new RunnerError(`No worker takes the role "${read.task.role}"`);

    await performTask(run, read.task, worker);
  }
}

async function performTask(run: Run, task: Task, worker: Worker): Promise<void> {
  const identity: WorkerIdentity = worker.identity ?? { name: task.role, harness: 'function', model: null };
  let usage: Usage | undefined;
  // Every result says which models were reported, also when none was.
  let reportedModels: ReportedModels = null;
  const reported = () => ({ ...(usage === undefined ? {} : { usage }), reportedModels });
  const failed = (reason: TaskFailed['reason'], issues: string[]) =>
    run.record({ type: TASK_FAILED, worker: identity, ...reported(), role: task.role, reason, issues });

  let result: unknown;
  // What the code of the runtime around a harness says of the fields that are the runtime's to state.
  let byRuntime: Record<string, unknown> = {};
  const limit = new AbortController();
  let stopCounting = () => {};
  try {
    const outOfTime = new Promise<never>((_, reject) => {
      stopCounting = limitAwake(task.timeoutMs, () => {
        limit.abort();
        reject(new Error(`The worker did not answer within ${task.timeoutMs} ms`));
      });
    });
    const given = { ...structuredClone(task), form: formOf(eventSchemas(run.flow)[task.result] ?? null, [...Object.keys(task.binding), ...(task.runtimeFields ?? [])]), run: run.id };
    const context: WorkerContext = {
      signal: limit.signal,
      report: (used) => (usage = used),
      // A report without a name is no report.
      reportModels: (models) => {
        const names = models.filter((name) => name !== '');
        reportedModels = names.length === 0 ? null : names;
      },
      state: (fields) => (byRuntime = fields),
    };
    result = await Promise.race([Promise.resolve().then(() => worker(given, context)), outOfTime]);
  } catch (error) {
    failed(error instanceof InvalidAnswer ? 'invalid-result' : 'worker-failed', [error instanceof Error ? error.message : String(error)]);
    return;
  } finally {
    stopCounting();
  }
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    failed('invalid-result', ['the result is not an object']);
    return;
  }
  // The runtime knows what it gave the worker, so it names those inputs on the
  // result itself. A worker does not have to repeat them, and a result that
  // states another value was produced from something else.
  const stated = result as Record<string, unknown>;
  const other = Object.entries(task.binding)
    .filter(([field, value]) => Object.hasOwn(stated, field) && stated[field] !== value)
    .map(([field, value]) => `${field}: the result names ${JSON.stringify(stated[field])}, and the task was for ${JSON.stringify(value)}`);
  if (other.length > 0) {
    failed('other-input', other);
    return;
  }
  // What a task used, and with which models, is what the harness reported to the runtime. A worker cannot state it in
  // its answer.
  const harnesses = ['usage', 'reportedModels'].filter((field) => Object.hasOwn(stated, field));
  if (harnesses.length > 0) {
    failed('invalid-result', harnesses.map((field) => `${field}: a worker cannot state this field`));
    return;
  }
  const runtimes = task.runtimeFields ?? [];
  const claimed = runtimes.filter((field) => Object.hasOwn(stated, field));
  if (claimed.length > 0) {
    failed('invalid-result', claimed.map((field) => `${field}: a worker cannot state this field`));
    return;
  }
  const added = Object.fromEntries(Object.entries(byRuntime).filter(([field]) => runtimes.includes(field)));
  // The task names the event, and the runtime names the worker. A worker cannot choose either.
  const checked = checkEvent(run.flow, { ...stated, ...added, ...task.binding, type: task.result, worker: identity, ...reported() });
  if (!checked.ok) {
    failed('invalid-result', checked.issues);
    return;
  }
  // The event that is recorded must carry what it is about. readTask finds a
  // definition without a field for it when the definition gives a JSON Schema.
  // This finds one that gives none, or that drops the value all the same.
  const dropped = Object.entries(task.binding).filter(([field, value]) => checked.event[field] !== value);
  if (dropped.length > 0) {
    const fields = dropped.map(([field]) => `"${field}"`).join(', ');
    throw new RunnerError(`The task binds its result to ${fields}, and the definition of "${task.result}" does not keep it`);
  }
  run.record(checked.event);
}

/** The form a worker answers in: the definition of the event without the fields the runtime fills in. */
function formOf(schema: Record<string, unknown> | null, filled: string[]): Record<string, unknown> | null {
  if (schema === null) return null;
  const properties = typeof schema.properties === 'object' && schema.properties !== null ? (schema.properties as Record<string, unknown>) : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  return {
    ...schema,
    properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !filled.includes(name))),
    required: required.filter((name) => !filled.includes(name)),
  };
}
