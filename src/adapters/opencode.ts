// The adapter for OpenCode. It runs `opencode run` with an agent that may only
// read, or one that may also change files when the task lets a worker write,
// and takes the JSON object in the last text of the answer.
import { existsSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { Usage } from '../kernel/flow.ts';
import type { Harness } from '../runtime/workspace.ts';
import { jsonIn, runProgram, tail } from './process.ts';

const AGENT = 'automa-read';
const WRITING_AGENT = 'automa-write';

const reads = [
  { action: '*', resource: '*', effect: 'deny' },
  { action: 'read', resource: '*', effect: 'allow' },
  { action: 'glob', resource: '*', effect: 'allow' },
  { action: 'grep', resource: '*', effect: 'allow' },
];

/** The configuration that defines the agent. It lies beside the candidate, not in it. */
const configuration = {
  $schema: 'https://opencode.ai/config.json',
  agents: {
    [AGENT]: {
      description: 'Reads files and answers. Changes nothing.',
      mode: 'primary',
      permissions: reads,
    },
    [WRITING_AGENT]: {
      description: 'Reads and changes files. Runs no command.',
      mode: 'primary',
      // `edit` covers writing and patching a file. A file outside the directory, a command and the network stay denied.
      permissions: [...reads, { action: 'edit', resource: '*', effect: 'allow' }],
    },
  },
};

export type OpenCodeOptions = {
  /** The model, as OpenCode names it: provider/model, with #variant for a reasoning effort. */
  model: string;
  /** The name of this worker in the log. */
  name?: string;
  /** The program and its first arguments. Default: `opencode`. */
  command?: string[];
};

export function openCode(options: OpenCodeOptions): Harness {
  return {
    identity: { name: options.name ?? 'opencode', harness: 'opencode', model: options.model },
    async run({ prompt, directory, root, write, signal, report }) {
      const file = join(root, 'opencode.json');
      writeFileSync(file, JSON.stringify(configuration, null, 2));
      const args = ['run', '--standalone', '--archived', '--format', 'json', '--agent', write ? WRITING_AGENT : AGENT, '--model', options.model];
      const command = options.command ?? [program()];
      // OpenCode reads configuration from the directory it runs in and lets it add to an agent's permissions, and
      // the last rule decides. A candidate or a worker could so give the agent a tool that runs commands. The
      // configuration of the project is therefore not read at all, and the agents come from the file the runtime wrote.
      const env = { OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_CONFIG: file };
      const { code, stdout, stderr } = await runProgram([...command, ...args], { cwd: directory, input: prompt, signal, env, ...(write ? { attempt: root } : {}) });

      // The output is one JSON object on each line. The answer is the last text.
      let answer: string | null = null;
      // Each step of the session reports what it used, and the task used the sum.
      const usage: Usage = { cost: null, input: null, output: null, cached: null };
      const add = (name: keyof Usage, value: unknown) => {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) usage[name] = (usage[name] ?? 0) + value;
      };
      let failure: string | null = null;
      for (const line of stdout.split('\n')) {
        let event: { type?: unknown; part?: { text?: unknown; cost?: unknown; tokens?: { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown } } }; error?: unknown };
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (event.type === 'error') failure ??= `OpenCode reported an error. ${tail(JSON.stringify(event.error ?? event))}`;
        if (event.type === 'step_finish') {
          add('cost', event.part?.cost);
          add('input', event.part?.tokens?.input);
          add('output', event.part?.tokens?.output);
          add('output', event.part?.tokens?.reasoning);
          add('cached', event.part?.tokens?.cache?.read);
        }
        if (event.type === 'text' && typeof event.part?.text === 'string') answer = event.part.text;
      }
      // A harness that reported nothing leaves no record of what the task used.
      if (Object.values(usage).some((value) => value !== null)) report?.(usage);
      if (failure !== null) throw new Error(failure);
      if (code !== 0 || answer === null) throw new Error(`OpenCode gave no answer (exit code ${code}). ${tail(stderr || stdout)}`);
      return jsonIn(answer);
    },
  };
}

/**
 * The program to run. On Windows, npm installs `opencode` as a script that a
 * program cannot start without a shell, so the executable behind it is used.
 */
function program(): string {
  if (process.platform !== 'win32') return 'opencode';
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    if (!existsSync(join(directory, 'opencode.cmd'))) continue;
    const executable = join(dirname(join(directory, 'opencode.cmd')), 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
    if (existsSync(executable)) return executable;
  }
  return 'opencode';
}
