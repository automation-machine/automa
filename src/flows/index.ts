// The flows Automa ships, by identifier, each with the path of its policy.
import type { Flow } from '../kernel/flow.ts';
import { POLICY_PATH, prReview } from './pr-review.ts';

export const flows: Record<string, { flow: Flow; policy: string }> = {
  [prReview.machine.id]: { flow: prReview, policy: POLICY_PATH },
};
