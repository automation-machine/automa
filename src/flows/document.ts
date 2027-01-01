// The generated documents: a page for each flow Automa ships with its diagram,
// the JSON Schema of its policy, and the JSON Schema of a project's workers. `npm run docs` writes them,
// and a test fails when a file differs from what the code generates.
import { z } from 'zod';
import { drawn } from '../kernel/diagram.ts';
import { workers } from '../runtime/workers.ts';
import { change, POLICY_PATH as CHANGE_POLICY_PATH, policy as changePolicy } from './change.ts';
import { inbox, POLICY_PATH as INBOX_POLICY_PATH, policy as inboxPolicy } from './inbox.ts';
import { intake } from './intake.ts';
import { place, POLICY_PATH as PLACE_POLICY_PATH, policy as placePolicy } from './place.ts';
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
      ...drawn(prReview),
      '',
      'The reviewer reports findings. A finding is a fault, when something is wrong and should be corrected before the candidate is integrated, or a remark, for anything else worth saying. Only a fault is a risk: it turns the recommendation to reject and keeps the policy from deciding. Remarks are shown to the judge and change nothing.',
      '',
      'A policy that names a host under `questionHost` has the question published before a judge is asked, one under `candidateHost` the candidate before it is decided, and one under `outcomeHost` how the run ended as the last step. Where the approval goes is said by `host`. [Publishing to a host](../specs/publishing.md) states the behavior.',
      '',
      `A project sets the policy of this flow in \`${POLICY_PATH}\`. The run reads it from the base, never from the candidate. [pr-review-policy.schema.json](../formats/pr-review-policy.schema.json) describes the file.`,
      '',
    ].join('\n'),
    'docs/flows/inbox.md': [
      '<!-- Generated from src/flows/inbox.ts by `npm run docs`. Do not edit. -->',
      '# The inbox flow',
      '',
      `${inbox.machine.root.description ?? ''} Flow \`${inbox.machine.id}\`, version ${inbox.machine.version ?? '(none)'}.`,
      '',
      ...drawn(inbox),
      '',
      `The judge takes a group of items up, drops it or puts it off. The runtime recommends nothing, because it cannot tell what is worth doing, so a judge is always asked. A project says who may answer in \`${INBOX_POLICY_PATH}\`, which the run reads from the base. [inbox-policy.schema.json](../formats/inbox-policy.schema.json) describes the file. [The commands](../commands.md#deciding-an-item) shows the use, and [The inbox](../specs/inbox.md) states the behavior.`,
      '',
      'A policy that names a host has the question about an item published before the judge is asked, and the answer published for each place the items came from. Without a host both steps are passed over. [Publishing to a host](../specs/publishing.md) states the behavior.',
      '',
    ].join('\n'),
    'docs/flows/intake.md': [
      '<!-- Generated from src/flows/intake.ts by `npm run docs`. Do not edit. -->',
      '# The intake flow',
      '',
      `${intake.machine.root.description ?? ''} Flow \`${intake.machine.id}\`, version ${intake.machine.version ?? '(none)'}.`,
      '',
      ...drawn(intake),
      '',
      'A person or a program puts in an idea, a task, an issue or a learning. No judge is asked and no worker takes part, so the flow has no policy. [The commands](../commands.md#the-inbox) shows the use, and [The inbox](../specs/inbox.md) states the behavior.',
      '',
    ].join('\n'),
    'docs/flows/place.md': [
      '<!-- Generated from src/flows/place.ts by `npm run docs`. Do not edit. -->',
      '# The place flow',
      '',
      `${place.machine.root.description ?? ''} Flow \`${place.machine.id}\`, version ${place.machine.version ?? '(none)'}.`,
      '',
      ...drawn(place),
      '',
      `The judge places the item as proposed or leaves it as it is. The runtime recommends nothing, because it cannot tell what comes first, so a judge is always asked. A project says who may answer in \`${PLACE_POLICY_PATH}\`, which the run reads from the base. [place-policy.schema.json](../formats/place-policy.schema.json) describes the file. [The commands](../commands.md#the-order-of-the-work) shows the use, and [Milestones and the next work](../specs/milestones.md) states the behavior.`,
      '',
      'A policy that names a host has the question about a place published before the judge is asked. [Publishing to a host](../specs/publishing.md) states the behavior.',
      '',
    ].join('\n'),
    'docs/flows/change.md': [
      '<!-- Generated from src/flows/change.ts by `npm run docs`. Do not edit. -->',
      '# The change flow',
      '',
      `${change.machine.root.description ?? ''} Flow \`${change.machine.id}\`, version ${change.machine.version ?? '(none)'}.`,
      '',
      ...drawn(change),
      '',
      `[The change flow](../change-flow.md) gives the design and the reasons, and [the spec](../specs/change-flow.md) states the behavior. A project sets the policy of this flow in \`${CHANGE_POLICY_PATH}\`. The run reads it from the base. [change-policy.schema.json](../formats/change-policy.schema.json) describes the file.`,
      '',
      'A policy that names a host under `host` has the question about a plan and about a result published before a judge is asked, one under `candidateHost` the candidate before it is decided, and one under `outcomeHost` how the run ended as the last step. [Publishing to a host](../specs/publishing.md) states the behavior.',
      '',
    ].join('\n'),
    'docs/formats/change-policy.schema.json': `${JSON.stringify({ title: 'The policy of the change flow', ...z.toJSONSchema(changePolicy, { target: 'draft-2020-12' }) }, null, 2)}\n`,
    'docs/formats/inbox-policy.schema.json': `${JSON.stringify({ title: 'The policy of the inbox', ...z.toJSONSchema(inboxPolicy, { target: 'draft-2020-12' }) }, null, 2)}\n`,
    'docs/formats/place-policy.schema.json': `${JSON.stringify({ title: 'The policy of the place flow', ...z.toJSONSchema(placePolicy, { target: 'draft-2020-12' }) }, null, 2)}\n`,
    'docs/formats/pr-review-policy.schema.json': `${JSON.stringify({ title: 'The policy of the PR review flow', ...schema }, null, 2)}\n`,
    'docs/formats/workers.schema.json': `${JSON.stringify({ title: 'The workers of a project', ...z.toJSONSchema(workers, { target: 'draft-2020-12' }) }, null, 2)}\n`,
  };
}
