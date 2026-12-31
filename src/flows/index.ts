// The flows Automa ships, by identifier, each with the path of its policy.
// A flow that accepts no candidate has no policy the integration check reads.
import type { Flow } from '../kernel/flow.ts';
import { change, POLICY_PATH as CHANGE_POLICY_PATH } from './change.ts';
import { inbox } from './inbox.ts';
import { intake } from './intake.ts';
import { place } from './place.ts';
import { POLICY_PATH, prReview } from './pr-review.ts';

export const flows: Record<string, { flow: Flow; policy: string | null }> = {
  [prReview.machine.id]: { flow: prReview, policy: POLICY_PATH },
  [change.machine.id]: { flow: change, policy: CHANGE_POLICY_PATH },
  // The inbox flow reads a policy of its own and accepts no candidate.
  [inbox.machine.id]: { flow: inbox, policy: null },
  [intake.machine.id]: { flow: intake, policy: null },
  // The place flow reads a policy of its own and accepts no candidate.
  [place.machine.id]: { flow: place, policy: null },
};
