// A scene for a test of the change flow: a small project with a goal, a
// vision, a spec and a test, simulated workers, and a run of the flow.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { change } from '../../src/flows/change.ts';
import type { Answer } from '../../src/kernel/decision.ts';
import { openLog } from '../../src/kernel/log.ts';
import { resumeRun, startRun } from '../../src/kernel/run.ts';
import type { Run } from '../../src/kernel/run.ts';
import { runSteps } from '../../src/kernel/runner.ts';
import type { Worker, WorkerTask } from '../../src/kernel/runner.ts';
import type { Host } from '../../src/runtime/host.ts';
import { performers } from '../../src/runtime/performers.ts';
import { newRunLog } from '../../src/runtime/runs.ts';
import { readsCandidate } from '../../src/runtime/workspace.ts';
import type { Harness } from '../../src/runtime/workspace.ts';
import { writesChange } from '../../src/runtime/writing.ts';
import { newRepository } from './repository.ts';
import type { Repository } from './repository.ts';

export const changePolicy = {
  format: 1,
  attempts: 3,
  checkRounds: 3,
  reviewRounds: 3,
  planTimeoutMs: 30_000,
  workTimeoutMs: 30_000,
  reviewTimeoutMs: 30_000,
  reviews: [{ kind: 'plan', role: 'reviewer' }],
  checks: [{ name: 'value', run: 'node check.mjs', timeoutMs: 30_000 }],
  tests: ['test/**'],
  testBasis: ['check.mjs'],
  setup: ['flows/**'],
  planApproval: { mode: 'ask', judges: ['person'] },
  acceptance: { mode: 'auto', judges: ['person'] },
};

export const ada = (option: string, reason = 'It is what we want.'): Answer => ({ option, by: { kind: 'person', name: 'Ada' }, through: 'test', reason });

/** A plan that adds one criterion to the spec the project has. */
export const plan = (over: Record<string, unknown> = {}) => ({
  title: 'Export an empty month',
  summary: 'A month without invoices gives an empty file.',
  goal: 'fast-month-end',
  criteria: [{ spec: 'export.md', capability: null, purpose: null, id: 'EXPORT-002', title: 'A month without invoices gives an empty file', text: 'Given a month without invoices, when it is exported, then the file has no lines.' }],
  rewords: [] as { id: string; title: string; text: string; behavior: 'changes' | 'text only'; reason: string }[],
  retires: [] as { id: string; reason: string }[],
  refers: ['EXPORT-001'],
  setup: false,
  alternatives: [],
  suggestions: [],
  ...over,
});

/**
 * What an implementer does in its turn. The paths it returns are the files it names to be removed. A promise that
 * never settles is a worker that runs out of its time.
 */
export type Edit = (put: (path: string, text: string) => void, directory: string, task: WorkerTask) => void | string[] | Promise<void>;

/** The work that fulfils the plan: the behavior, and a test that names the criterion. */
export const goodWork: Edit = (put) => {
  put('export.mjs', 'export const lines = [];\n');
  put('test/empty-month.test.mjs', '// EXPORT-002\n');
};

/** An answer for each earlier fault a review of a correction is asked about. A first review is asked about none. */
export const answers = (task: WorkerTask, answer = 'corrected', reason = 'It was changed.') => {
  const earlier = (task.inputs.earlier ?? []) as { fault: string }[];
  return earlier.length === 0 ? {} : { earlier: earlier.map(({ fault }) => ({ fault, answer, reason })) };
};

/**
 * A verdict for each criterion the plan review is asked about, made on the file the work writes, and an answer
 * that each earlier fault is corrected. A code review has no verdicts.
 */
export const verdicts = (task: WorkerTask, verdict = 'shown', reason = 'The test shows it.') => {
  if (task.result !== 'plan-review.returned') return answers(task);
  const { criteria, rewords } = task.inputs.plan as { criteria: { id: string }[]; rewords: { id: string }[] };
  const ids = (task.inputs.verdictsFor as string[] | undefined) ?? [...criteria, ...rewords].map(({ id }) => id);
  return { ...answers(task), verdicts: ids.map((id) => ({ id, verdict, reason, files: ['export.mjs'] })) };
};

export const fine = (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'It does what the plan says.', findings: [], ...verdicts(task), suggestions: [] });
export const faulty = (task: WorkerTask) => ({
  candidate: task.inputs.candidate,
  summary: 'One fault.',
  findings: [{ severity: 'fault', file: 'export.mjs', line: 1, text: 'The file has a header line.' }],
  ...verdicts(task),
  suggestions: [],
});

type Review = (task: WorkerTask) => unknown;

/** The turns of each role. The role `code-reviewer` is the one a test names for a code review. */
export type Workers = { planner?: unknown[]; implementer?: Edit[]; reviewer?: Review[]; 'code-reviewer'?: Review[] };

/**
 * `oneWorker` names the reviewing roles that the implementer's worker also takes; `true` is the role `reviewer`.
 * `reviewing` is a harness that makes every review as a real worker does, in place of the scripted turns.
 * `models` names what the harnesses of the implementer and the reviewer report; without it they report none.
 * `hosts` gives the hosts the runtime can publish to, for the directory of the repository; without it there is none.
 */
export function changeScene(options: { policy?: Record<string, unknown>; bare?: boolean; request?: string; oneWorker?: boolean | string[]; reviewing?: Harness; files?: Record<string, string>; models?: { implementer: string[]; reviewer: string[] }; hosts?: (directory: string) => Record<string, Host> } = {}) {
  const repository: Repository = newRepository(null);
  repository.write('.automa/policies/change.json', JSON.stringify({ ...changePolicy, ...options.policy }, null, 2));
  repository.write('.gitignore', '.automa/runs/\n');
  repository.write('docs/specs/export.md', '# Export\n\nFor the accountant.\n\n## Acceptance criteria\n\n### EXPORT-001: Every invoice of the month is in the file\n\nIt holds.\n');
  repository.write('test/export.test.mjs', '// EXPORT-001\n');
  repository.write('docs/decisions/DR-0001-files-are-text.md', '# DR-0001: Files are text\n\nAn export is a text file.\n');
  if (options.bare !== true) {
    repository.write('docs/vision.md', '# Vision\n\nMonth end without waiting.\n');
    repository.write('docs/goals/fast-month-end.md', '# The month end takes a day\n\n**Success:** The books close in a day.\n');
  }
  for (const [path, text] of Object.entries(options.files ?? {})) repository.write(path, text);
  const base = repository.commit('A project');

  const tasks: WorkerTask[] = [];
  const turns = { planner: [] as unknown[], implementer: [] as Edit[], reviewer: [] as Review[], 'code-reviewer': [] as Review[] };
  const next = <Turn>(role: keyof typeof turns, task: WorkerTask): Turn => {
    tasks.push(task);
    const turn = turns[role].shift();
    if (turn === undefined) throw new Error(`The script has no turn for the ${role}`);
    return turn as Turn;
  };
  const harness: Harness = {
    identity: { name: 'scripted', harness: 'simulated', model: null },
    run: async ({ directory }) => {
      const put = (path: string, text: string) => {
        mkdirSync(dirname(join(directory, path)), { recursive: true });
        writeFileSync(join(directory, path), text);
      };
      const remove = await next<Edit>('implementer', current)(put, directory, current);
      return { summary: 'Done.', suggestions: [], ...(Array.isArray(remove) ? { remove } : {}) };
    },
  };
  let current: WorkerTask;
  const writes = writesChange(repository.directory, harness);
  const workers: Record<string, Worker> = {
    // Each worker says what its task used, as a harness does. None of it may reach a judge or another worker.
    planner: (task, context) => {
      context.report?.({ cost: 0.5, input: 1000, output: 200, cached: null });
      return next<unknown>('planner', task);
    },
    implementer: (task, context) => {
      current = task;
      if (options.models !== undefined) context.reportModels?.(options.models.implementer);
      return writes(task, context);
    },
    reviewer: (task, context) => {
      context.report?.({ cost: 0.25, input: 900, output: 100, cached: 5000 });
      if (options.models !== undefined) context.reportModels?.(options.models.reviewer);
      return next<Review>('reviewer', task)(task);
    },
    'code-reviewer': (task) => next<Review>('code-reviewer', task)(task),
  };

  if (options.reviewing !== undefined) {
    for (const role of ['reviewer', 'code-reviewer']) workers[role] = readsCandidate(repository.directory, options.reviewing);
  }

  // As when the file of the workers names the same agent for several roles.
  if (options.oneWorker !== undefined && options.oneWorker !== false) {
    const reviewing = options.oneWorker === true ? ['reviewer'] : options.oneWorker;
    // The roles reason with another effort each, which makes them no other worker.
    for (const [role, effort] of [['implementer', 'high'], ...reviewing.map((role) => [role, 'medium'] as const)] as const) {
      workers[role] = Object.assign(workers[role] as Worker, { identity: { name: 'the-only-agent', harness: 'simulated', model: `one-model#${effort}` } });
    }
  }

  let { id, file } = newRunLog(repository.directory);
  const input = { request: options.request ?? 'An empty month should export as an empty file.', base: 'main' };
  let run: Run = startRun(change, openLog(file), input, id);
  const scene = {
    repository,
    base,
    tasks,
    get id() {
      return id;
    },
    get file() {
      return file;
    },
    get branch() {
      return `automa/${id}`;
    },
    get run() {
      return run;
    },
    /** Starts another run, such as one for an item of the inbox, with a log of its own. The steps are then its steps. */
    startFor(about: { item?: string; request?: string }) {
      ({ id, file } = newRunLog(repository.directory));
      run = startRun(change, openLog(file), { base: 'main', ...about }, id);
      tasks.length = 0;
    },
    /** Gives the workers their turns and takes steps until the run ends or waits. */
    async steps(script: Workers = {}) {
      turns.planner.push(...(script.planner ?? []));
      turns.implementer.push(...(script.implementer ?? []));
      turns.reviewer.push(...(script.reviewer ?? []));
      turns['code-reviewer'].push(...(script['code-reviewer'] ?? []));
      return runSteps(run, { workers, performers: performers(repository.directory, options.hosts?.(repository.directory) ?? {}) });
    },
    /** Takes the run up from its log, as a new process would. */
    restart() {
      run = resumeRun(change, openLog(file));
    },
    has: (ref: string) => {
      try {
        repository.git('rev-parse', '--verify', '--quiet', ref);
        return true;
      } catch {
        return false;
      }
    },
    remove: (path: string) => rmSync(join(repository.directory, path)),
  };
  return scene;
}
