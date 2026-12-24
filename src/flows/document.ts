// The generated documents of the flows Automa ships: a page for each flow with
// its diagram, and the JSON Schema of its policy. `npm run docs` writes them,
// and a test fails when a file differs from what the code generates.
import { z } from 'zod';
import { diagram } from '../kernel/diagram.ts';
import { POLICY_PATH, policy, prReview } from './pr-review.ts';

export function documents(): Record<string, string> {
  const { machine } = prReview;
  const schema = z.toJSONSchema(policy, { target: 'draft-2020-12' });
  return {
    'docs/flows/pr-review.md': [
      '<!-- Generated from src/flows/pr-review.ts by `npm run docs`. Do not edit. -->',
      '# The PR review flow',
      '',
      `${machine.root.description ?? ''} Flow \`${machine.id}\`, version ${machine.version ?? '(none)'}.`,
      '',
      '```mermaid',
      diagram(prReview),
      '```',
      '',
      `A project sets the policy of this flow in \`${POLICY_PATH}\`. The run reads it from the base, never from the candidate. [pr-review-policy.schema.json](../formats/pr-review-policy.schema.json) describes the file.`,
      '',
    ].join('\n'),
    'docs/formats/pr-review-policy.schema.json': `${JSON.stringify({ title: 'The policy of the PR review flow', ...schema }, null, 2)}\n`,
  };
}
