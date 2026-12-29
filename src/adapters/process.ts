// What the harness adapters share: running a program with its input on stdin,
// and finding the JSON object in an agent's answer.
import { spawn } from 'node:child_process';
import { recordProcess, stopTree } from '../runtime/processes.ts';

export type Finished = { code: number | null; stdout: string; stderr: string };

type Options = {
  cwd: string;
  input: string;
  signal: AbortSignal;
  env?: Record<string, string>;
  /** The directory of an attempt that lets a worker write. The process is recorded there, so a later attempt can end it. */
  attempt?: string;
};

/**
 * Runs a program without a shell and collects what it writes. The signal stops it, and the program of an attempt
 * that lets a worker write is stopped together with what it started.
 */
export function runProgram(command: string[], options: Options): Promise<Finished> {
  const [program = '', ...args] = command;
  return new Promise((resolve, reject) => {
    if (options.signal.aborted) throw new Error(`${program} was stopped before it was started`);
    const record = options.attempt === undefined ? null : recordProcess(options.attempt);
    const child = spawn(program, args, {
      cwd: options.cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      // On POSIX the program of an attempt leads a process group of its own, so what it started can be stopped with it.
      detached: record !== null && process.platform !== 'win32',
      ...(record === null ? { signal: options.signal } : {}),
      env: { ...process.env, ...options.env, ...record?.env },
    });
    child.stdin.on('error', () => {});
    // The input goes first: recording the process takes a moment on Windows, and a harness may not wait for its input.
    child.stdin.end(options.input);
    if (record !== null) {
      record.started(child.pid);
      const abort = () => {
        stopTree(child.pid);
        // A process that was not stopped may hold these open, and the runtime does not wait for it.
        child.stdout.destroy();
        child.stderr.destroy();
        reject(new Error(`${program} was stopped`));
      };
      options.signal.addEventListener('abort', abort, { once: true });
      const release = stopWithRuntime(() => stopTree(child.pid));
      const done = () => {
        options.signal.removeEventListener('abort', abort);
        release();
      };
      child.on('close', done);
      child.on('error', done);
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error) => reject(new Error(`${program} could not be run: ${error.message}`)));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/**
 * Stops a program when a signal ends the runtime. A program in a process group of its own does not get what the
 * terminal sends to the runtime, such as an interrupt from the keyboard. Returns how to stop listening.
 */
function stopWithRuntime(stop: () => void): () => void {
  if (process.platform === 'win32') return () => {};
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const handle = (signal: NodeJS.Signals) => {
    release();
    stop();
    // Without the listener, the signal ends the runtime as it would have done.
    process.kill(process.pid, signal);
  };
  const release = () => {
    for (const signal of signals) process.removeListener(signal, handle);
  };
  for (const signal of signals) process.on(signal, handle);
  return release;
}

/** The JSON object in an answer that may have text or a code fence around it. */
export function jsonIn(answer: string): unknown {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start === -1 || end < start) throw new Error('The answer holds no JSON object');
  try {
    return JSON.parse(answer.slice(start, end + 1));
  } catch {
    throw new Error('The answer holds no valid JSON object');
  }
}

/** The end of what a program wrote, for an error message. */
export function tail(text: string): string {
  return text.trim().slice(-500);
}
