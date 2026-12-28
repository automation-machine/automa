// The list of the existing specs that the planner of the change flow is given.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerDecision } from '../src/kernel/run.ts';
import { ada, changeScene, fine, goodWork, plan } from './helpers/change-scene.ts';

/** The spec every scene has, as the list names it. */
const exported = { file: 'export.md', title: 'Export', purpose: 'For the accountant.', prefix: 'EXPORT', highest: 'EXPORT-001', problems: [] };

const specOf = (title: string, ...headings: string[]) => `# ${title}\n\nFor whoever needs it.\n\n## Acceptance criteria\n${headings.map((heading) => `\n### ${heading}\n\nIt holds.\n`).join('')}`;

test('CHANGE-041: a planner is given the file, title, purpose, prefix and highest acceptance ID of each spec of the base commit', async () => {
  const scene = changeScene();
  scene.repository.write('docs/specs/import.md', specOf('Import', 'IMPORT-001: A file is read', 'IMPORT-002: A line is a record'));
  scene.repository.commit('A second spec');
  // What is not committed is no part of the base.
  scene.repository.write('docs/specs/export.md', specOf('Changed', 'EXPORT-007: Something else'));
  scene.repository.write('docs/specs/draft.md', specOf('Draft', 'DRAFT-001: Not yet'));

  await scene.steps({ planner: [plan()] });

  assert.deepEqual(scene.tasks[0]?.inputs.specs, [
    exported,
    { file: 'import.md', title: 'Import', purpose: 'For whoever needs it.', prefix: 'IMPORT', highest: 'IMPORT-002', problems: [] },
  ]);
  assert.match(scene.tasks[0]?.objective ?? '', /Choose the spec, the prefix and the number of each criterion from that list/);
});

test('CHANGE-042: the highest acceptance ID counts retired criteria, wherever they stand, and compares numbers as numbers', async () => {
  const scene = changeScene();
  scene.repository.write('docs/specs/many.md', specOf('Many', 'MANY-998: One', 'MANY-1000 (retired): Two', 'MANY-999: Three'));
  scene.repository.commit('A long spec');

  await scene.steps({ planner: [plan()] });

  const listed = scene.tasks[0]?.inputs.specs as { file: string; highest: string }[];
  assert.equal(listed.find(({ file }) => file === 'many.md')?.highest, 'MANY-1000');
});

test('CHANGE-043: a spec that cannot be read in full is listed with what could be read and what is wrong, and the run goes on', async () => {
  const scene = changeScene();
  scene.repository.write('docs/specs/broken.md', '# Broken\n\nNo criteria here.\n');
  scene.repository.write('docs/specs/half.md', specOf('Half', 'HALF-003: One', 'Not a criterion'));
  scene.repository.commit('Specs that break the format');

  await scene.steps({ planner: [plan()] });

  assert.deepEqual(scene.tasks[0]?.inputs.specs, [
    { file: 'broken.md', title: 'Broken', purpose: 'No criteria here.', prefix: null, highest: null, problems: ['docs/specs/broken.md: the spec has no criterion under "## Acceptance criteria"'] },
    exported,
    {
      file: 'half.md', title: 'Half', purpose: 'For whoever needs it.', prefix: 'HALF', highest: 'HALF-003',
      problems: ['docs/specs/half.md, line 11: "Not a criterion" is not a criterion. Expected an acceptance ID and a title, such as "EXPORT-003: An empty list gives an empty file"'],
    },
  ]);
  assert.equal(scene.run.snapshot().value, 'approving');
});

test('CHANGE-044: a project without specs gives the planner an empty list, and the flow runs as usual', async () => {
  const scene = changeScene();
  scene.remove('docs/specs/export.md');
  scene.remove('test/export.test.mjs');
  scene.repository.commit('No specs yet');
  const [criterion] = plan().criteria;

  await scene.steps({ planner: [plan({ criteria: [{ ...criterion, capability: 'Export', purpose: 'For the accountant.' }], refers: [] })] });
  assert.deepEqual(scene.tasks[0]?.inputs.specs, []);
  answerDecision(scene.run, ada('approve'));
  await scene.steps({ implementer: [goodWork], reviewer: [fine] });

  assert.equal(scene.run.snapshot().value, 'integrated');
});

test('CHANGE-045: a planner that is asked again is given the same list of the specs, also after the specs of the base branch changed', async () => {
  const scene = changeScene();
  // A failed attempt, a plan that does not hold, and a plan that does.
  await scene.steps({ planner: [{ title: 'Not a plan' }, plan({ goal: 'world-peace' }), plan()] });
  scene.repository.write('docs/specs/import.md', specOf('Import', 'IMPORT-001: A file is read'));
  scene.repository.commit('A spec that came later');
  answerDecision(scene.run, ada('revise', 'Shorter.'));
  scene.restart();

  await scene.steps({ planner: [plan({ summary: 'Short.' })] });

  assert.equal(scene.tasks.length, 4);
  for (const task of scene.tasks) assert.deepEqual(task.inputs.specs, [exported]);
});
