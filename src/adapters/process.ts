// What the harness adapters share: running a program with its input on stdin,
// and finding the JSON object in an agent's answer.
import { spawn } from 'node:child_process';

export type Finished = { code: number | null; stdout: string; stderr: string };

/** Runs a program without a shell and collects what it writes. The signal stops it. */
export function runProgram(command: string[], options: { cwd: string; input: string; signal: AbortSignal; env?: Record<string, string> }): Promise<Finished> {
  const [program = '', ...args] = command;
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, {
      cwd: options.cwd,
      signal: options.signal,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error) => reject(new Error(`${program} could not be run: ${error.message}`)));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {});
    child.stdin.end(options.input);
  });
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
