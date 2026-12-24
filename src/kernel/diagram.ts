// Draws a flow as a Mermaid flowchart, from the statechart the runtime runs.
// The diagram is generated and never written by hand, so it cannot say
// something else than the flow does.
import { DECISION } from './decision.ts';
import { TASK } from './flow.ts';
import type { Flow } from './flow.ts';

type Role = 'runtime' | 'worker' | 'judge';

const names: Record<Role, string> = { runtime: 'Runtime', worker: 'Worker', judge: 'Judge' };

/** Who performs a step: a worker when it asks for a task, a judge when it asks for a decision, else the runtime. */
function roleOf(effects: string[]): Role {
  if (effects.includes(TASK)) return 'worker';
  if (effects.includes(DECISION)) return 'judge';
  return 'runtime';
}

function nameOf(action: unknown): string {
  if (typeof action === 'string') return action;
  const type = typeof action === 'object' && action !== null ? (action as { type?: unknown }).type : undefined;
  return typeof type === 'string' ? type : '';
}

export function diagram(flow: Flow): string {
  const lines = ['flowchart TB'];
  const byRole: Record<Role, string[]> = { runtime: [], worker: [], judge: [] };
  const states = Object.entries(flow.machine.states);

  for (const [key, state] of states) {
    if (Object.keys(state.states).length > 0) throw new Error(`State "${key}" has states of its own, which the diagram cannot draw yet`);
    if (state.type === 'final') {
      lines.push(`  ${key}(["${key}"])`);
      continue;
    }
    const role = roleOf(state.entry.map(nameOf));
    const label = text(`${names[role]}: ${state.description ?? key}`);
    lines.push(role === 'judge' ? `  ${key}{{"${label}"}}` : `  ${key}["${label}"]`);
    byRole[role].push(key);
  }
  for (const [key, state] of states) {
    for (const [event, transitions] of state.transitions) {
      for (const transition of transitions) {
        const [target] = transition.target ?? [];
        if (target === undefined) continue;
        lines.push(`  ${key} -- "${text(transition.description ?? event)}" --> ${target.key}`);
      }
    }
  }
  lines.push('  classDef runtime fill:#bfdbfe,color:#000', '  classDef worker fill:#fde68a,color:#000', '  classDef judge fill:#fecaca,color:#000');
  for (const role of ['runtime', 'worker', 'judge'] as const) {
    if (byRole[role].length > 0) lines.push(`  class ${byRole[role].join(',')} ${role}`);
  }
  return lines.join('\n');
}

function text(value: string): string {
  return value.replaceAll('"', '#quot;');
}
