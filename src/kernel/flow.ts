// A flow as the kernel sees it: a statechart and one definition of each event
// the flow accepts. The kernel validates an event against its definition
// before it records it and again in a replay.
import type { AnyStateMachine } from 'xstate';
import { checkAnswered, DECISION, DECISION_ANSWERED } from './decision.ts';
import type { DecisionAnswered, DecisionRequest } from './decision.ts';
import type { FlowEvent } from './log.ts';

/** The type of the first event of every run. It names the flow the run follows. */
export const RUN_STARTED = 'run.started';

/** The type of the event the runtime records when a worker's task gave no valid result. */
export const TASK_FAILED = 'task.failed';

/** The name of the effect by which a step asks for a worker. */
export const TASK = 'task';

type Issue = { readonly message: string; readonly path?: readonly unknown[] | undefined };
type Validated = { readonly value: unknown; readonly issues?: undefined } | { readonly issues: readonly Issue[] };

/**
 * A definition of the fields of one event type. Any validator that follows
 * Standard Schema (https://standardschema.dev) fits, so the kernel depends on
 * no schema library. A definition that can also describe itself as JSON Schema
 * gives the documented format of the event.
 */
export type Schema = {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => Validated | Promise<Validated>;
    readonly types?: { readonly input: unknown; readonly output: unknown } | undefined;
    readonly jsonSchema?: { readonly input: (options: { target: 'draft-2020-12' }) => Record<string, unknown> };
  };
};

export type Flow = {
  machine: AnyStateMachine;
  /** What a run of the flow is about. */
  input: Schema;
  /** The events the flow accepts, by type. Each definition covers the fields beside `type`. */
  events: Record<string, Schema>;
  /**
   * The final state in which the work of a run is accepted, and what an
   * accepted run is bound to, such as the commit of the candidate. Only a run
   * that ended there, for exactly that, lets work be integrated.
   */
  accepted: { state: string; binding: (context: any) => Record<string, string> };
  /**
   * The parts a reader meets the flow in, when it has more steps than one diagram can show. Each step belongs
   * to one part. The parts change nothing in how the flow runs: they decide only how it is drawn.
   */
  parts?: Part[];
};

/**
 * Some steps of a flow that are read together. `label` is the few words its box holds in the diagram of the
 * parts, and `description` is a whole sentence.
 */
export type Part = { title: string; label: string; description: string; steps: string[] };

/**
 * What the runtime hands a worker inside a step. `result` names the event
 * that a valid result becomes; the definition of that event is the form of
 * the result. `binding` holds the inputs the result is about. The runtime
 * writes them on the result, so a worker need not repeat them; a result that
 * states another value was produced from something else and is rejected.
 */
export type Task = {
  role: string;
  objective: string;
  inputs: Record<string, unknown>;
  permissions: string[];
  binding: Record<string, string>;
  /** How long the worker may take, in milliseconds. */
  timeoutMs: number;
  result: string;
  /**
   * The full output of each check, apart from the inputs, so that no prompt holds it. A worker that reads
   * through a harness gets each as a file.
   */
  checkOutputs?: { check: string; output: string }[];
  /** When true, the worker is not told of the suggestions made in the run of the task, only of those of other runs. */
  withoutOwnSuggestions?: boolean;
  /** When true, the worker is told of the items of the inbox, so it can name those a finding repeats. */
  openItems?: boolean;
  /**
   * Fields of the result that the runtime itself states, from what it gave the worker. They are not in the form the
   * worker answers in, and an answer that states one is not valid.
   */
  runtimeFields?: string[];
};

/** Who performed a task. The runtime records it with the result; a worker does not state it. */
export type WorkerIdentity = {
  /** The name the configuration gives the worker. */
  name: string;
  /** What runs it, such as an agent harness, or `person`. */
  harness: string;
  /** The model it uses, or null when it has none or the harness chooses. */
  model: string | null;
};

/**
 * What a task used, as the worker's harness reported it: the cost in US dollars and the tokens. A value the
 * harness did not report is null. The runtime records it with the result; it is not what was paid under a
 * subscription, and it is not verified.
 */
export type Usage = { cost: number | null; input: number | null; output: number | null; cached: number | null };

/**
 * The names of the models the harness reported for a task, as it wrote them, or null when it reported none. The
 * runtime records it with the result, apart from the model the configuration names, and it is not verified.
 */
export type ReportedModels = string[] | null;

export type TaskFailed = {
  type: typeof TASK_FAILED;
  worker?: WorkerIdentity;
  usage?: Usage;
  reportedModels?: ReportedModels;
  role: string;
  reason: 'invalid-result' | 'other-input' | 'worker-failed';
  issues: string[];
};

/** The events a statechart can receive, as types, from the definitions of a flow. */
export type EventOf<Events extends Record<string, Schema>> =
  | { [Type in keyof Events & string]: { type: Type; worker?: WorkerIdentity; usage?: Usage; reportedModels?: ReportedModels } & Output<Events[Type]> }[keyof Events & string]
  | TaskFailed
  | DecisionAnswered;

/** The type a definition validates to. */
export type Output<Definition extends Schema> = NonNullable<Definition['~standard']['types']>['output'];

/**
 * The fields of an event that its flow defined: the event without its type and without what the runtime records
 * beside it, who performed the task, what the task used and which models were reported. A flow keeps a result with
 * this, so nothing of the runtime's own reaches a worker or a judge by way of the flow.
 */
export function ownFields<Event extends { type: string; worker?: WorkerIdentity; usage?: Usage; reportedModels?: ReportedModels }>(
  event: Event,
): Omit<Event, 'type' | 'worker' | 'usage' | 'reportedModels'> {
  const { type: _, worker: __, usage: ___, reportedModels: ____, ...fields } = event;
  return fields;
}

/** The effects a flow can ask for. Spread into the actions of the statechart; the runtime performs them. */
export const effects = {
  [TASK]: (_: unknown, _task: Task): void => {},
  [DECISION]: (_: unknown, _request: DecisionRequest): void => {},
};

export type Checked = { ok: true; event: FlowEvent } | { ok: false; issues: string[] };

export function defineFlow(flow: Flow): Flow {
  for (const type of [RUN_STARTED, TASK_FAILED, DECISION_ANSWERED]) {
    if (type in flow.events) throw new Error(`"${type}" is an event of the runtime, and a flow cannot define it`);
  }
  if (flow.machine.states[flow.accepted.state]?.type !== 'final') {
    throw new Error(`The accepted state "${flow.accepted.state}" is not a final state of the flow`);
  }
  if (flow.parts !== undefined) {
    const named = flow.parts.flatMap((part) => part.steps);
    for (const step of named) {
      const state = flow.machine.states[step];
      if (state === undefined || state.type === 'final') throw new Error(`The step "${step}" of a part is not a step of the flow`);
      if (named.indexOf(step) !== named.lastIndexOf(step)) throw new Error(`The step "${step}" is in more than one part`);
    }
    for (const [key, state] of Object.entries(flow.machine.states)) {
      if (state.type !== 'final' && !named.includes(key)) throw new Error(`The step "${key}" is in no part of the flow`);
    }
  }
  return flow;
}

/** Checks an event against its definition. A valid event is returned as it will be recorded. */
export function checkEvent(flow: Flow, event: FlowEvent): Checked {
  const { worker, usage, reportedModels, ...rest } = event;
  // `usage` and `reportedModels` are the runtime's own fields too, and only the result of a task has them.
  if (usage !== undefined && (worker === undefined || !isUsage(usage))) {
    return { ok: false, issues: [worker === undefined ? 'usage: only the result of a task has this field' : 'usage: expected the cost and the tokens, each a number that is not negative or null'] };
  }
  if (reportedModels !== undefined && (worker === undefined || !isReportedModels(reportedModels))) {
    return { ok: false, issues: [worker === undefined ? 'reportedModels: only the result of a task has this field' : 'reportedModels: expected a list of names that is not empty, or null'] };
  }
  if (worker === undefined) return checkFields(flow, rest);
  // `worker` is the runtime's own field on the result of a task: who performed it.
  if (rest.type === RUN_STARTED || rest.type === DECISION_ANSWERED) return { ok: false, issues: [`worker: not a field of "${rest.type}"`] };
  if (!isWorker(worker)) return { ok: false, issues: ['worker: expected a name, a harness and a model'] };
  const checked = checkFields(flow, rest);
  if (!checked.ok) return checked;
  // A log of an earlier Automa has no `reportedModels`, and it is not given one.
  return { ok: true, event: { ...checked.event, worker, ...(usage === undefined ? {} : { usage }), ...(reportedModels === undefined ? {} : { reportedModels }) } };
}

function checkFields(flow: Flow, event: FlowEvent): Checked {
  const { type, ...fields } = event;
  if (type === RUN_STARTED) return { ok: false, issues: ['the run was already started'] };
  if (type === TASK_FAILED) return checkTaskFailed(fields);
  if (type === DECISION_ANSWERED) return checkAnswered(fields);
  if (Object.hasOwn(fields, 'worker')) return { ok: false, issues: ['worker: an event of a flow cannot define this field'] };
  if (Object.hasOwn(fields, 'usage')) return { ok: false, issues: ['usage: an event of a flow cannot define this field'] };
  if (Object.hasOwn(fields, 'reportedModels')) return { ok: false, issues: ['reportedModels: an event of a flow cannot define this field'] };

  const schema = Object.hasOwn(flow.events, type) ? flow.events[type] : undefined;
  if (schema === undefined) return { ok: false, issues: [`the flow defines no event "${type}"`] };

  const result = validate(schema, fields, `"${type}"`);
  if (!result.ok) return result;
  if (!isRecord(result.value)) return { ok: false, issues: ['the fields of an event are an object'] };
  return { ok: true, event: { ...result.value, type } };
}

/** Checks what a run is about against the flow's definition of its input. */
export function checkInput(flow: Flow, input: unknown): { ok: true; value: unknown } | { ok: false; issues: string[] } {
  return validate(flow.input, input, 'the input');
}

function validate(schema: Schema, value: unknown, what: string): { ok: true; value: unknown } | { ok: false; issues: string[] } {
  const result = schema['~standard'].validate(value);
  if (result instanceof Promise) throw new Error(`The definition of ${what} validates asynchronously, which a replay cannot use`);
  if (result.issues !== undefined) return { ok: false, issues: result.issues.map(describeIssue) };
  return { ok: true, value: result.value };
}

/** The JSON Schema of the fields of each event of a flow, or null where a definition cannot give one. */
export function eventSchemas(flow: Flow): Record<string, Record<string, unknown> | null> {
  return Object.fromEntries(
    Object.entries(flow.events).map(([type, schema]) => [
      type,
      schema['~standard'].jsonSchema?.input({ target: 'draft-2020-12' }) ?? null,
    ]),
  );
}

/** Reads the task an effect asks for, or says what is wrong with it. */
export function readTask(flow: Flow, params: unknown): { ok: true; task: Task } | { ok: false; issues: string[] } {
  const issues: string[] = [];
  const task = isRecord(params) ? params : {};
  if (typeof task.role !== 'string' || task.role === '') issues.push('role: expected a name');
  if (typeof task.objective !== 'string' || task.objective === '') issues.push('objective: expected text');
  if (!isRecord(task.inputs)) issues.push('inputs: expected an object');
  if (!isTextList(task.permissions)) issues.push('permissions: expected a list of names');
  if (!isRecord(task.binding) || !Object.values(task.binding).every((value) => typeof value === 'string')) {
    issues.push('binding: expected an object of texts');
  }
  if (!Number.isInteger(task.timeoutMs) || (task.timeoutMs as number) <= 0) issues.push('timeoutMs: expected a positive whole number');
  const outputs = task.checkOutputs;
  if (outputs !== undefined && !(Array.isArray(outputs) && outputs.every((each) => isRecord(each) && typeof each.check === 'string' && typeof each.output === 'string'))) {
    issues.push('checkOutputs: expected a list of checks and their outputs');
  }
  if (task.withoutOwnSuggestions !== undefined && typeof task.withoutOwnSuggestions !== 'boolean') issues.push('withoutOwnSuggestions: expected true or false');
  if (task.openItems !== undefined && typeof task.openItems !== 'boolean') issues.push('openItems: expected true or false');
  if (task.runtimeFields !== undefined && !isTextList(task.runtimeFields)) issues.push('runtimeFields: expected a list of names');
  if (typeof task.result !== 'string' || !Object.hasOwn(flow.events, task.result)) {
    issues.push('result: expected an event the flow defines');
  } else if (isRecord(task.binding)) {
    // The runtime writes the binding on the result, so the event needs a field for each input.
    const fields = eventSchemas(flow)[task.result]?.properties;
    if (isRecord(fields)) {
      for (const field of Object.keys(task.binding)) {
        if (!Object.hasOwn(fields, field)) issues.push(`binding: "${task.result}" has no field "${field}"`);
      }
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, task: task as Task };
}

function checkTaskFailed(fields: Record<string, unknown>): Checked {
  const { role, reason, issues, ...rest } = fields;
  const found: string[] = [];
  if (typeof role !== 'string' || role === '') found.push('role: expected a name');
  if (reason !== 'invalid-result' && reason !== 'other-input' && reason !== 'worker-failed') {
    found.push('reason: expected "invalid-result", "other-input" or "worker-failed"');
  }
  if (!isTextList(issues)) found.push('issues: expected a list of texts');
  for (const key of Object.keys(rest)) found.push(`${key}: not a field of "${TASK_FAILED}"`);
  return found.length > 0 ? { ok: false, issues: found } : { ok: true, event: { type: TASK_FAILED, role, reason, issues } };
}

function isWorker(value: unknown): value is WorkerIdentity {
  if (!isRecord(value) || Object.keys(value).length !== 3) return false;
  const text = (field: unknown) => typeof field === 'string' && field !== '';
  return text(value.name) && text(value.harness) && (value.model === null || text(value.model));
}

function isUsage(value: unknown): value is Usage {
  if (!isRecord(value) || Object.keys(value).length !== 4) return false;
  return ['cost', 'input', 'output', 'cached'].every((name) => value[name] === null || (typeof value[name] === 'number' && Number.isFinite(value[name]) && (value[name] as number) >= 0));
}

function isReportedModels(value: unknown): value is ReportedModels {
  return value === null || (isTextList(value) && value.length > 0 && value.every((name) => name !== ''));
}

function describeIssue(issue: Issue): string {
  const path = (issue.path ?? []).map((part) => String(isRecord(part) ? part.key : part)).join('.');
  return path === '' ? issue.message : `${path}: ${issue.message}`;
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
