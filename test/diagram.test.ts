// Keeps a diagram small enough to read: a flow with many steps is drawn in parts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMachine } from 'xstate';
import { z } from 'zod';
import { diagram, drawn, overview, partDiagram, STEPS_IN_A_DIAGRAM, TEXT_IN_A_BOX, TEXT_ON_A_LINE } from '../src/kernel/diagram.ts';
import { defineFlow } from '../src/kernel/flow.ts';
import type { Flow, Part } from '../src/kernel/flow.ts';
import { change } from '../src/flows/change.ts';

const machine = createMachine({
  id: 'small',
  initial: 'first',
  states: {
    first: { description: 'does the first thing', on: { went: { target: 'second', description: 'it went' }, failed: { target: 'stopped', description: 'it failed' } } },
    second: {
      description: 'does the second thing',
      on: {
        fine: { target: 'third', description: 'fine' },
        good: { target: 'third', description: 'good' },
        again: { target: 'first', description: 'once more' },
      },
    },
    third: { description: 'does the third thing', on: { ended: { target: 'done', description: 'ended' } } },
    done: { type: 'final' },
    stopped: { type: 'final' },
  },
});

function flowWith(parts?: Part[]): Flow {
  return { machine, input: z.object({}), events: {}, accepted: { state: 'done', binding: () => ({}) }, ...(parts === undefined ? {} : { parts }) };
}

const early: Part = { title: 'Early', label: 'the first two things', description: 'The first two things are done.', steps: ['first', 'second'] };
const late: Part = { title: 'Late', label: 'the last thing', description: 'The last thing is done.', steps: ['third'] };

/** A flow of `count` steps in a row, which nothing can run and the diagram can draw. */
function row(count: number): Flow {
  const states: Record<string, object> = { done: { type: 'final' } };
  for (let index = 0; index < count; index += 1) states[`s${index}`] = { on: { next: index + 1 < count ? `s${index + 1}` : 'done' } };
  return { machine: createMachine({ id: 'row', initial: 's0', states }), input: z.object({}), events: {}, accepted: { state: 'done', binding: () => ({}) } };
}

test('a flow without parts is one diagram with a table of its lines', () => {
  const lines = drawn(flowWith());
  assert.equal(lines.filter((line) => line === '```mermaid').length, 1);
  assert.equal(lines.filter((line) => line === '| | From | When | To |').length, 1);
});

test('a line has a number and the labels of its transitions, and the table has the conditions in full', () => {
  const { chart, table } = diagram(flowWith());
  assert.ok(chart.includes('  first -- "1: it went" --> second'));
  assert.ok(chart.includes('  second -- "3: fine<br>good" --> third'), 'each label is on a line of its own');
  assert.ok(table.includes('| 1 | first | it went | second |'));
  assert.ok(table.includes('| 3 | second | fine<br>good | third |'));
});

/** A flow of one step whose transitions to its end are the given ones. */
function oneStep(transitions: { description: string; meta?: { label: string } }[]): Flow {
  const on = Object.fromEntries(transitions.map((transition, index) => [`e${index}`, { target: 'done', ...transition }]));
  return { ...flowWith(), machine: createMachine({ id: 'one', initial: 'only', states: { only: { on }, done: { type: 'final' } } }) };
}

test('a transition with a long condition needs a short label, which is drawn in its place', () => {
  const long = 'x'.repeat(TEXT_ON_A_LINE + 1);
  assert.throws(() => diagram(oneStep([{ description: long }])), /no label, and a line holds at most/);
  assert.throws(() => diagram(oneStep([{ description: long, meta: { label: long } }])), /the label ".*", and a line holds at most/);
  const { chart, table } = diagram(oneStep([{ description: long, meta: { label: 'short' } }]));
  assert.ok(chart.includes('  only -- "1: short" --> done'));
  assert.ok(table.includes(`| 1 | only | ${long} | done |`));
});

test('a line that stands for many transitions shows the label of every one of them', () => {
  const many = Array.from({ length: 5 }, (_, index) => ({ description: `case ${index}` }));
  const { chart } = diagram(oneStep(many));
  assert.ok(chart.includes('  only -- "1: case 0<br>case 1<br>case 2<br>case 3<br>case 4" --> done'));
});

test('a step has its name and a few words in its box, and the table of the steps has its description in full', () => {
  const long = 'does ' + 'x'.repeat(TEXT_IN_A_BOX);
  const flow = (step: object): Flow => ({ ...flowWith(), machine: createMachine({ id: 'one', initial: 'only', states: { only: { ...step, on: { went: 'done' } }, done: { type: 'final' } } }) });
  assert.throws(() => diagram(flow({ description: long })), /"only" has a description of \d+ characters and no label/);
  assert.throws(() => diagram(flow({ description: long, meta: { label: long } })), /"only" has the label/);
  const { chart, steps } = diagram(flow({ description: long, meta: { label: 'does it' } }));
  assert.ok(chart.includes('  only["only<br>Runtime: does it"]'));
  assert.deepEqual(steps, ['| Step | Who | What it does |', '|---|---|---|', `| only | Runtime | ${long} |`]);
  assert.ok(!chart.includes(long));
});

test('the diagram of a part describes its own steps only', () => {
  const flow = flowWith([early, late]);
  assert.deepEqual(partDiagram(flow, early).steps.slice(2), ['| first | Runtime | does the first thing |', '| second | Runtime | does the second thing |']);
  assert.equal(drawn(flow).filter((line) => line === '| Step | Who | What it does |').length, 2);
});

test('a part has its title and a few words in its box, and a table has what happens in it in full', () => {
  const flow = flowWith([early, late]);
  const { chart, steps } = overview(flow);
  assert.ok(chart.includes('  part1["Early<br>the first two things"]'));
  assert.ok(!chart.includes('The first two things are done.'));
  assert.deepEqual(steps, ['| Part | What happens in it |', '|---|---|', '| Early | The first two things are done. |', '| Late | The last thing is done. |']);
  assert.throws(() => overview(flowWith([{ ...early, label: 'x'.repeat(TEXT_IN_A_BOX + 1) }, late])), /a box holds at most/);
  const parts = Array.from({ length: STEPS_IN_A_DIAGRAM + 1 }, (_, index) => ({ ...early, title: `P${index}`, steps: [] }));
  assert.throws(() => overview(flowWith(parts)), /parts, and one diagram holds at most/);
});

test('the same label of several transitions is drawn once on their line', () => {
  const { chart } = diagram(oneStep([{ description: 'the first review found nothing at all', meta: { label: 'no faults' } }, { description: 'the second review found nothing at all', meta: { label: 'no faults' } }]));
  assert.ok(chart.includes('  only -- "1: no faults" --> done'));
});

test('every line of a diagram has a row in its table, and every row a line', () => {
  for (const drawing of [overview(change), ...(change.parts ?? []).map((part) => partDiagram(change, part)), diagram(flowWith())]) {
    const numbers = drawing.chart.split('\n').flatMap((line) => /^ {2}\w+ -- "(\d+): .+" --> \w+$/.exec(line)?.[1] ?? []);
    const arrows = drawing.chart.split('\n').filter((line) => line.includes('-->')).length;
    assert.equal(numbers.length, arrows, 'every line has a number');
    assert.deepEqual(numbers, drawing.table.slice(2).map((row) => row.split(' | ')[0]?.slice(2)));
  }
});

test('a flow with more steps than a diagram holds cannot be drawn as one', () => {
  assert.doesNotThrow(() => diagram(row(STEPS_IN_A_DIAGRAM)));
  assert.throws(() => diagram(row(STEPS_IN_A_DIAGRAM + 1)), /one diagram holds at most/);
});

test('a part with more steps than a diagram holds cannot be drawn', () => {
  const flow = row(STEPS_IN_A_DIAGRAM + 1);
  const all: Part = { title: 'All', label: 'everything', description: 'Everything.', steps: Object.keys(flow.machine.states).filter((key) => key !== 'done') };
  assert.throws(() => partDiagram({ ...flow, parts: [all] }, all), /one diagram holds at most/);
});

test('the diagram of the parts has one line between two parts, with the condition of every transition between them in the table', () => {
  const { chart, table } = overview(flowWith([early, late]));
  assert.equal(chart.split('\n').filter((line) => line.endsWith('--> part2')).length, 1);
  assert.ok(chart.includes('  part1 -- "1: fine<br>good" --> part2'));
  assert.ok(table.includes('| 1 | Early | fine<br>good | Late |'));
  assert.ok(table.includes('| 2 | Early | it failed | stopped |'));
  assert.ok(table.includes('| 3 | Late | ended | done |'));
  assert.ok(!chart.includes('--> part1'), 'a transition inside a part is not drawn');
});

test('the diagram of a part draws its own steps and names the part of a step outside it', () => {
  const { chart, table } = partDiagram(flowWith([early, late]), early);
  assert.ok(chart.includes('first["first<br>Runtime: does the first thing"]'));
  assert.ok(chart.includes('third[["Late: third"]]'), 'a step of another part carries the title of its part');
  assert.ok(chart.includes('stopped(["stopped"])'));
  assert.ok(table.includes('| 3 | second | fine<br>good | Late: third |'));
  assert.ok(table.includes('| 4 | second | once more | first |'));
  assert.ok(!chart.includes('does the third thing'), 'the text of a step of another part is left to its own diagram');
});

test('the page of a flow with parts has a diagram of the parts and a section for each part', () => {
  const lines = drawn(flowWith([early, late]));
  assert.equal(lines.filter((line) => line === '```mermaid').length, 3);
  assert.equal(lines.filter((line) => line === '| | From | When | To |').length, 3);
  assert.deepEqual(lines.filter((line) => line.startsWith('## ')), ['## Early', '## Late']);
  assert.ok(lines.includes('The first two things are done.'));
});

test('every transition of a flow is in the table of exactly one part', () => {
  const parts = change.parts ?? [];
  let inTables = 0;
  for (const part of parts) {
    for (const row of partDiagram(change, part).table.slice(2)) inTables += (row.split(' | ')[2] ?? '').split('<br>').length;
  }
  let inFlow = 0;
  for (const state of Object.values(change.machine.states)) {
    for (const [, list] of state.transitions) inFlow += list.filter((transition) => transition.target !== undefined).length;
  }
  assert.ok(parts.length > 0);
  assert.equal(inTables, inFlow);
});

test('a flow whose parts leave a step out, name it twice or name one it does not have is refused', () => {
  assert.throws(() => defineFlow(flowWith([early])), /"third" is in no part/);
  assert.throws(() => defineFlow(flowWith([early, { ...late, steps: ['third', 'first'] }])), /"first" is in more than one part/);
  assert.throws(() => defineFlow(flowWith([early, { ...late, steps: ['third', 'done'] }])), /"done" of a part is not a step/);
  assert.doesNotThrow(() => defineFlow(flowWith([early, late])));
});
