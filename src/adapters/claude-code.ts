// The adapter for Claude Code. It runs `claude` without a conversation, with
// only the tools that read, or those that read and change files when the task
// lets a worker write, and takes the structured answer.
import type { Usage } from '../kernel/flow.ts';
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
    // The effort is recorded with the model, as OpenCode has it in the name of the model, so two reviews can be told
    // apart. Without a model Claude Code chooses, and the log says that no model is known.
    identity: { name: options.name ?? 'claude-code', harness: 'claude-code', model: options.model === undefined ? null : options.effort === undefined ? options.model : `${options.model}#${options.effort}` },
    async run({ prompt, form, directory, write, signal, report, reportModels }) {
      const args = [
        '--print',
        '--output-format', 'json',
        // Only these tools exist for the session, so the agent cannot run a command or reach the network. A task
        // that lets it write also has the tools that change files, and edits in its directory are accepted without
        // asking; an edit outside it would ask, and nobody answers.
        '--tools', write ? 'Read,Grep,Glob,Edit,Write' : 'Read,Grep,Glob',
        '--permission-mode', write ? 'acceptEdits' : 'dontAsk',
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
      const usage = usageOf(output);
      if (Object.values(usage).some((value) => value !== null)) report?.(usage);
      // One key for each model the session used. The model that was asked for is never given as one of them.
      const models = modelsOf(output);
      if (models.length > 0) reportModels?.(models);
      if (code !== 0 || output.is_error === true || output.subtype !== 'success') {
        throw new Error(`Claude Code did not finish the task (${String(output.subtype ?? `exit code ${code}`)}). ${tail(String(output.result ?? stderr))}`);
      }
      return output.structured_output ?? jsonIn(String(output.result ?? ''));
    },
  };
}

/** What Claude Code says the session used. Under a subscription the cost is what the same use would cost by the token. */
function usageOf(output: Record<string, unknown>): Usage {
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
  const tokens = (typeof output.usage === 'object' && output.usage !== null ? output.usage : {}) as Record<string, unknown>;
  const fresh = number(tokens.input_tokens);
  const written = number(tokens.cache_creation_input_tokens);
  return {
    cost: number(output.total_cost_usd),
    input: fresh === null ? null : fresh + (written ?? 0),
    output: number(tokens.output_tokens),
    cached: number(tokens.cache_read_input_tokens),
  };
}

/** The names of the models Claude Code says the session used. */
function modelsOf(output: Record<string, unknown>): string[] {
  const used = output.modelUsage;
  return typeof used === 'object' && used !== null && !Array.isArray(used) ? Object.keys(used) : [];
}

/** Claude Code refuses a schema that names its dialect, so the name is left out. */
function withoutDialect(form: Record<string, unknown>): Record<string, unknown> {
  const { $schema: _, ...schema } = form;
  return schema;
}
