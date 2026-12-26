// The flows Automa ships, by identifier, each with the path of its policy.
// A flow that accepts no candidate has no policy the integration check reads.
import type { Flow } from '../kernel/flow.ts';
import { POLICY_PATH, prReview } from './pr-review.ts';
import { suggestion } from './suggestion.ts';

export const flows: Record<string, { flow: Flow; policy: string | null }> = {
  [prReview.machine.id]: { flow: prReview, policy: POLICY_PATH },
  [suggestion.machine.id]: { flow: suggestion, policy: null },
};
