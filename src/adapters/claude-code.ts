// The adapter for Claude Code. It runs `claude` without a conversation, with
// only the tools that read, and takes the structured answer.
import type { Harness } from '../runtime/workspace.ts';
import { jsonIn, runProgram, tail } from './process.ts';

export type ClaudeCodeOptions = {
  /** The name of this worker in the log. */
  name?: string;
  /** The model, as Claude Code names it. Without one, Claude Code chooses. */
  model?: string;
  /** How much the model reasons, as Claude Code names the levels, such as `medium`. Without one, Claude Code chooses. */
  effort?: string;
  /** The program and its first arguments. Default: `claude`. */
  command?: string[];
};

export function claudeCode(options: ClaudeCodeOptions = {}): Harness {
  const command = options.command ?? ['claude'];
  return {
    // The effort is recorded with the model, as OpenCode has it in the name of the model, so two reviews can be told apart.
    identity: { name: options.name ?? 'claude-code', harness: 'claude-code', model: options.effort === undefined ? (options.model ?? null) : `${options.model ?? ''}#${options.effort}` },
    async run({ prompt, form, directory, write, signal }) {
      if (write) throw new Error('The adapter for Claude Code cannot let an agent write yet');
      const args = [
        '--print',
        '--output-format', 'json',
        // Only these tools exist for the session, and nothing else is asked for or allowed.
        '--tools', 'Read,Grep,Glob',
        '--permission-mode', 'dontAsk',
        // Nothing of the user's or the candidate's own configuration is loaded.
        '--setting-sources', '',
        '--strict-mcp-config',
        '--no-session-persistence',
        ...(options.model === undefined ? [] : ['--model', options.model]),
        ...(options.effort === undefined ? [] : ['--effort', options.effort]),
        ...(form === null ? [] : ['--json-schema', JSON.stringify(withoutDialect(form))]),
      ];
      const { code, stdout, stderr } = await runProgram([...command, ...args], { cwd: directory, input: prompt, signal });
      let output: Record<string, unknown>;
      try {
        output = JSON.parse(stdout);
      } catch {
        throw new Error(`Claude Code gave no result (exit code ${code}). ${tail(stderr || stdout)}`);
      }
      if (code !== 0 || output.is_error === true || output.subtype !== 'success') {
        throw new Error(`Claude Code did not finish the task (${String(output.subtype ?? `exit code ${code}`)}). ${tail(String(output.result ?? stderr))}`);
      }
      return output.structured_output ?? jsonIn(String(output.result ?? ''));
    },
  };
}

/** Claude Code refuses a schema that names its dialect, so the name is left out. */
function withoutDialect(form: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _, ...schema } = form;
  return schema;
}
