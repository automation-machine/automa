// A simulated worker: it returns what a script says, so a test can make a
// worker misbehave in a known way and prove the control rules without a model.
import type { Worker, WorkerTask } from './runner.ts';

/** One turn of a script: a result to return, or a function that computes it or throws. */
export type Turn = unknown | ((task: WorkerTask) => unknown);

export type ScriptedWorker = Worker & {
  /** The tasks the worker has received, in order. */
  tasks: WorkerTask[];
};

/** A worker that takes one turn of the script for each task and fails when the script is used up. */
export function scripted(...script: Turn[]): ScriptedWorker {
  const tasks: WorkerTask[] = [];
  const worker = (task: WorkerTask): unknown => {
    tasks.push(task);
    if (tasks.length > script.length) throw new Error('The script has no turn for this task');
    const turn = script[tasks.length - 1];
    return typeof turn === 'function' ? turn(task) : turn;
  };
  return Object.assign(worker, { tasks, identity: { name: 'scripted', harness: 'simulated', model: null } });
}
