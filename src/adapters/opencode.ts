// The adapter for OpenCode. It runs `opencode run` with an agent that may only
// read, and takes the JSON object in the last text of the answer.
import { existsSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { Harness } from '../runtime/workspace.ts';
import { jsonIn, runProgram, tail } from './process.ts';

const AGENT = 'automa-read';

/** The configuration that defines the agent. It lies beside the candidate, not in it. */
const configuration = {
  $schema: 'https://opencode.ai/config.json',
  agents: {
    [AGENT]: {
      description: 'Reads files and answers. Changes nothing.',
      mode: 'primary',
      permissions: [
        { action: '*', resource: '*', effect: 'deny' },
        { action: 'read', resource: '*', effect: 'allow' },
        { action: 'glob', resource: '*', effect: 'allow' },
        { action: 'grep', resource: '*', effect: 'allow' },
      ],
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
    async run({ prompt, directory, root, write, signal }) {
      if (write) throw new Error('The adapter for OpenCode cannot let an agent write yet');
      writeFileSync(join(root, 'opencode.json'), JSON.stringify(configuration, null, 2));
      const args = ['run', '--standalone', '--archived', '--format', 'json', '--agent', AGENT, '--model', options.model];
      const command = options.command ?? [program()];
      const { code, stdout, stderr } = await runProgram([...command, ...args], { cwd: directory, input: prompt, signal });

      // The output is one JSON object on each line. The answer is the last text.
      let answer: string | null = null;
      for (const line of stdout.split('\n')) {
        let event: { type?: unknown; part?: { text?: unknown }; error?: unknown };
        try {
          event = JSON.parse(line);
        } catch {
          continue;
        }
        if (event.type === 'error') throw new Error(`OpenCode reported an error. ${tail(JSON.stringify(event.error ?? event))}`);
        if (event.type === 'text' && typeof event.part?.text === 'string') answer = event.part.text;
      }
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
