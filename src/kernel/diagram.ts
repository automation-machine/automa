// Draws a flow as Mermaid flowcharts, from the statechart the runtime runs.
// The diagrams are generated and never written by hand, so they cannot say
// something else than the flow does. A flow may be large, and a diagram may
// not: a flow with more steps than one diagram can show is drawn in parts,
// with one diagram of how a run moves between the parts before them. A
// diagram holds little text: a step has its name and a few words, a line has
// a number and a few words, and the tables under the diagram say in full what
// a step does and when a run takes a line.
import { DECISION } from './decision.ts';
import { TASK } from './flow.ts';
import type { Flow, Part } from './flow.ts';

type Role = 'runtime' | 'worker' | 'judge';

/** How many steps one diagram may hold. A reader loses the thread in a larger one. */
export const STEPS_IN_A_DIAGRAM = 9;
/**
 * The longest text a transition may have on its line. A transition whose condition is longer gives a shorter
 * label for the line, and the table has the condition in full.
 */
export const TEXT_ON_A_LINE = 20;
/**
 * The longest text a step may have in its box, beside its name and who performs it. A step whose description is
 * longer gives a shorter label for the box, and the table of the steps has the description in full.
 */
export const TEXT_IN_A_BOX = 40;

/**
 * A diagram with the lines of two tables: `steps` says in full what each step in it does, or each part in the
 * diagram of the parts, and `table` when a run takes each of its numbered lines.
 */
export type Drawing = { chart: string; steps: string[]; table: string[] };

const names: Record<Role, string> = { runtime: 'Runtime', worker: 'Worker', judge: 'Judge' };
const colors = ['  classDef runtime fill:#bfdbfe,color:#000', '  classDef worker fill:#fde68a,color:#000', '  classDef judge fill:#fecaca,color:#000'];
const ELSEWHERE = '  classDef elsewhere fill:#e5e7eb,color:#000';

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

type Step = { key: string; final: boolean; role: Role; label: string; description: string; transitions: { target: string; label: string; short: string }[] };

function stepsOf(flow: Flow): Step[] {
  return Object.entries(flow.machine.states).map(([key, state]) => {
    if (Object.keys(state.states).length > 0) throw new Error(`State "${key}" has states of its own, which the diagram cannot draw yet`);
    const role = roleOf(state.entry.map(nameOf));
    const transitions: Step['transitions'] = [];
    for (const [event, list] of state.transitions) {
      for (const transition of list) {
        const [target] = transition.target ?? [];
        if (target === undefined) continue;
        const label = transition.description ?? event;
        const given: unknown = (transition.meta as { label?: unknown } | undefined)?.label;
        const short = typeof given === 'string' ? given : label;
        if (short.length > TEXT_ON_A_LINE) {
          const what = typeof given === 'string' ? `the label "${short}"` : `the condition "${short}" and no label`;
          throw new Error(`A transition from "${key}" to "${target.key}" has ${what}, and a line holds at most ${TEXT_ON_A_LINE} characters. Give it a shorter label in \`meta\``);
        }
        transitions.push({ target: target.key, label, short });
      }
    }
    const description = state.description ?? key;
    const given: unknown = (state.meta as { label?: unknown } | undefined)?.label;
    const short = typeof given === 'string' ? given : description;
    if (state.type !== 'final' && short.length > TEXT_IN_A_BOX) {
      const what = typeof given === 'string' ? `the label "${short}"` : `a description of ${short.length} characters and no label`;
      throw new Error(`The step "${key}" has ${what}, and a box holds at most ${TEXT_IN_A_BOX}. Give it a shorter label in \`meta\``);
    }
    return { key, final: state.type === 'final', role, label: `${key}<br>${names[role]}: ${text(short)}`, description, transitions };
  });
}

function node(step: Step): string {
  if (step.final) return `  ${step.key}(["${step.key}"])`;
  return step.role === 'judge' ? `  ${step.key}{{"${step.label}"}}` : `  ${step.key}["${step.label}"]`;
}

function classes(steps: Step[]): string[] {
  const lines = [...colors];
  for (const role of ['runtime', 'worker', 'judge'] as const) {
    const keys = steps.filter((step) => !step.final && step.role === role).map((step) => step.key);
    if (keys.length > 0) lines.push(`  class ${keys.join(',')} ${role}`);
  }
  return lines;
}

function tooLarge(count: number, what: string): Error {
  return new Error(`${what} has ${count} steps, and one diagram holds at most ${STEPS_IN_A_DIAGRAM}. Give the flow parts, or smaller ones`);
}

/** The table that says in full what each step of a diagram does. */
function described(steps: Step[]): string[] {
  const rows = steps.filter((step) => !step.final).map((step) => `| ${step.key} | ${names[step.role]} | ${cell(step.description)} |`);
  return ['| Step | Who | What it does |', '|---|---|---|', ...rows];
}

/** The transitions between the same two ends, as one line of a diagram. */
type Line = { from: string; to: string; conditions: string[]; labels: string[] };

function join(lines: Line[], from: string, to: string, transition: { label: string; short: string }): void {
  let line = lines.find((candidate) => candidate.from === from && candidate.to === to);
  if (line === undefined) lines.push((line = { from, to, conditions: [], labels: [] }));
  if (!line.conditions.includes(transition.label)) line.conditions.push(transition.label);
  if (!line.labels.includes(transition.short)) line.labels.push(transition.short);
}

/**
 * Numbers the lines. Each is drawn with its number and the label of every transition it stands for, each label
 * on a line of its own and none left out, so that a line does not look like something else than it is. The
 * table has every line with every condition in full.
 */
function numbered(lines: Line[], shown: (node: string) => string): { chart: string; table: string[] } {
  const chart: string[] = [];
  const table = ['| | From | When | To |', '|---|---|---|---|'];
  lines.forEach((line, index) => {
    chart.push(`  ${line.from} -- "${index + 1}: ${line.labels.map(text).join('<br>')}" --> ${line.to}`);
    table.push(`| ${index + 1} | ${shown(line.from)} | ${line.conditions.map(cell).join('<br>')} | ${shown(line.to)} |`);
  });
  return { chart: chart.join('\n'), table };
}

/** The whole flow in one diagram. */
export function diagram(flow: Flow): Drawing {
  const steps = stepsOf(flow);
  const count = steps.filter((step) => !step.final).length;
  if (count > STEPS_IN_A_DIAGRAM) throw tooLarge(count, `The flow "${flow.machine.id}"`);
  const lines: Line[] = [];
  for (const step of steps) {
    for (const transition of step.transitions) join(lines, step.key, transition.target, transition);
  }
  const { chart, table } = numbered(lines, (key) => key);
  return { chart: ['flowchart TB', ...steps.map(node), chart, ...classes(steps)].join('\n'), steps: described(steps), table };
}

/**
 * How a run moves between the parts of a flow and where it ends. A part has its title and a few words in its box,
 * and a line stands for every transition between its two ends.
 */
export function overview(flow: Flow): Drawing {
  const parts = flow.parts ?? [];
  if (parts.length > STEPS_IN_A_DIAGRAM) throw new Error(`The flow "${flow.machine.id}" has ${parts.length} parts, and one diagram holds at most ${STEPS_IN_A_DIAGRAM}`);
  for (const part of parts) {
    if (part.label.length > TEXT_IN_A_BOX) throw new Error(`The part "${part.title}" has the label "${part.label}", and a box holds at most ${TEXT_IN_A_BOX} characters`);
  }
  const steps = stepsOf(flow);
  const place = (key: string): string => {
    const index = parts.findIndex((part) => part.steps.includes(key));
    return index < 0 ? key : `part${index + 1}`;
  };
  const between: Line[] = [];
  const ending: Line[] = [];
  for (const step of steps) {
    for (const transition of step.transitions) {
      const from = place(step.key);
      const to = place(transition.target);
      if (from !== to) join(to === transition.target ? ending : between, from, to, transition);
    }
  }
  // The lines that lead on through the parts come first, so that the parts are drawn in their order.
  const at = (key: string): number => Number(key.slice('part'.length));
  const back = (line: Line): number => (at(line.to) > at(line.from) ? 0 : 1);
  between.sort((one, other) => back(one) - back(other) || at(one.from) - at(other.from) || at(one.to) - at(other.to));
  const titles = new Map(parts.map((part, index) => [`part${index + 1}`, part.title]));
  const { chart, table } = numbered([...between, ...ending], (key) => titles.get(key) ?? key);
  const lines = ['flowchart TB', ...parts.map((part, index) => `  part${index + 1}["${text(part.title)}<br>${text(part.label)}"]`)];
  lines.push(...steps.filter((step) => step.final).map(node), chart);
  if (parts.length > 0) lines.push(ELSEWHERE, `  class ${parts.map((_, index) => `part${index + 1}`).join(',')} elsewhere`);
  const described = ['| Part | What happens in it |', '|---|---|', ...parts.map((part) => `| ${cell(part.title)} | ${cell(part.description)} |`)];
  return { chart: lines.join('\n'), steps: described, table };
}

/** The steps of one part. A step of another part that a transition leads to is drawn gray, with the title of its part. */
export function partDiagram(flow: Flow, part: Part): Drawing {
  if (part.steps.length > STEPS_IN_A_DIAGRAM) throw tooLarge(part.steps.length, `The part "${part.title}" of the flow "${flow.machine.id}"`);
  const all = stepsOf(flow);
  const find = (key: string): Step => {
    const step = all.find((candidate) => candidate.key === key);
    if (step === undefined) throw new Error(`The step "${key}" of the part "${part.title}" is not a step of the flow`);
    return step;
  };
  const steps = part.steps.map(find);
  const nodes = steps.map(node);
  const outside = new Map<string, string>();
  const lines: Line[] = [];
  for (const step of steps) {
    for (const transition of step.transitions) {
      const target = find(transition.target);
      if (!part.steps.includes(target.key) && !outside.has(target.key)) {
        const title = flow.parts?.find((other) => other.steps.includes(target.key))?.title ?? 'Another part';
        outside.set(target.key, target.final ? target.key : `${title}: ${target.key}`);
        nodes.push(target.final ? node(target) : `  ${target.key}[["${text(`${title}: ${target.key}`)}"]]`);
      }
      join(lines, step.key, target.key, transition);
    }
  }
  const { chart, table } = numbered(lines, (key) => outside.get(key) ?? key);
  const drawn = ['flowchart TB', ...nodes, chart, ...classes(steps)];
  const gray = [...outside.keys()].filter((key) => !find(key).final);
  if (gray.length > 0) drawn.push(ELSEWHERE, `  class ${gray.join(',')} elsewhere`);
  return { chart: drawn.join('\n'), steps: described(steps), table };
}

/**
 * The lines of a page that draw a flow: one diagram with its table, or for a flow with parts a diagram of the
 * parts and then a section with a diagram for each part.
 */
export function drawn(flow: Flow): string[] {
  const block = (drawing: Drawing): string[] => ['```mermaid', drawing.chart, '```', '', ...(drawing.steps.length > 0 ? [...drawing.steps, ''] : []), ...drawing.table];
  const lines = ['A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.', ''];
  if (flow.parts === undefined) return [...lines, ...block(diagram(flow))];
  lines.push(
    `The flow has ${flow.parts.length} parts. The first diagram shows how a run moves between them and where it ends. Each part then has a diagram of its steps, in which a gray box is a step of another part.`,
    '',
    ...block(overview(flow)),
  );
  for (const part of flow.parts) lines.push('', `## ${part.title}`, '', part.description, '', ...block(partDiagram(flow, part)));
  return lines;
}

function text(value: string): string {
  return value.replaceAll('"', '#quot;');
}

function cell(value: string): string {
  return value.replaceAll('|', '\\|');
}
