// A scene for a test of the PR review flow: a small repository with a base and
// a candidate, a simulated host, and a run that reviews the candidate.
import { prReview } from '../../src/flows/pr-review.ts';
import type { Answer } from '../../src/kernel/decision.ts';
import { openLog, readLog } from '../../src/kernel/log.ts';
import type { FlowEvent } from '../../src/kernel/log.ts';
import { resumeRun, startRun } from '../../src/kernel/run.ts';
import type { Run } from '../../src/kernel/run.ts';
import { runSteps } from '../../src/kernel/runner.ts';
import type { Worker, WorkerTask } from '../../src/kernel/runner.ts';
import { performers } from '../../src/runtime/performers.ts';
import { newRunLog } from '../../src/runtime/runs.ts';
import { simulatedHost } from '../../src/runtime/simulated-host.ts';
import type { SimulatedHost } from '../../src/runtime/simulated-host.ts';
import { newRepository } from './repository.ts';
import type { Repository } from './repository.ts';

/** A reviewer that reviews the candidate it was given, as often as it is asked. */
export const honest = (task: WorkerTask) => ({ candidate: task.inputs.candidate, summary: 'Looks fine.', findings: [], suggestions: [] });

export const person: Answer = { option: 'approve', by: { kind: 'person', name: 'Ada' }, through: 'test', reason: 'The change does what it says.' };

export type Scene = {
  repository: Repository;
  host: SimulatedHost;
  base: string;
  candidate: string;
  file: string;
  run: Run;
  steps(reviewer?: Worker): Promise<'done' | 'waiting'>;
  /** Starts another run of the same names, with a log of its own. */
  rerun(): { run: Run; steps(reviewer?: Worker): Promise<'done' | 'waiting'> };
  /** Takes the run up from its log, as a new process would. */
  restarted(): { run: Run; steps(reviewer?: Worker): Promise<'done' | 'waiting'> };
};

/** A repository with a base on `main`, a candidate on `change`, and a run that reviews it. */
export function scene(change: (repository: Repository) => void, policy: Record<string, unknown> | null = {}, names = { candidate: 'change', base: 'main' }): Scene {
  const repository = newRepository(policy);
  const base = repository.git('rev-parse', 'HEAD');
  repository.git('switch', '--quiet', '--create', 'change');
  change(repository);
  const candidate = repository.commit('Change');
  // The log is kept in the repository, under .automa/runs/, and is not part of the candidate.
  const { id, file } = newRunLog(repository.directory);
  const host = simulatedHost();
  const stepsOf = (run: Run) => (reviewer: Worker = honest) => runSteps(run, { workers: { reviewer }, performers: performers(repository.directory, { local: host }) });
  const run = startRun(prReview, openLog(file), names, id);
  const restarted = () => {
    const again = resumeRun(prReview, openLog(file));
    return { run: again, steps: stepsOf(again) };
  };
  const rerun = () => {
    const next = newRunLog(repository.directory);
    const another = startRun(prReview, openLog(next.file), names, next.id);
    return { run: another, steps: stepsOf(another) };
  };
  return { repository, host, base, candidate, file, run, steps: stepsOf(run), rerun, restarted };
}

export const feature = (repository: Repository) => repository.write('src/feature.txt', 'new\n');
export const broken = (repository: Repository) => repository.write('value.txt', 'broken\n');

export function eventsIn(file: string): FlowEvent[] {
  return readLog(file).entries.map((entry) => entry.event);
}

export function typesIn(file: string): string[] {
  return eventsIn(file).map((event) => event.type);
}
