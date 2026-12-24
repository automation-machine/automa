// Publishing a decision to the host where the work is integrated, such as a
// comment on a pull request. Publishing acts outside the repository, so it
// must not happen twice when a run is interrupted and taken up again. The
// runtime therefore gives every publication a key, and asks the host for that
// key before it publishes.
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';

const Params = z.strictObject({
  candidate: z.string().min(1),
  outcome: z.string().min(1),
  title: z.string().min(1),
  text: z.string(),
});

/** What is published. */
export type Publication = z.infer<typeof Params>;

/** The host as the runtime uses it. `reference` is how the host names a publication, such as a URL. */
export type Host = {
  /** The publication with this key, or null when the host has none. */
  find(key: string): Promise<{ reference: string } | null>;
  publish(key: string, publication: Publication): Promise<{ reference: string }>;
};

/** The fields of the event this effect returns. */
export const decisionPublished = z.strictObject({
  /** The key the publication has at the host. */
  key: z.string(),
  reference: z.string(),
  /** Whether the host already held the publication, from an attempt that was interrupted before it was recorded. */
  found: z.boolean(),
});

/** The effect by which a state asks for a decision to be published. */
export const publishEffect = {
  publish: (_: unknown, _params: Publication): void => {},
};

export function publishDecision(host: Host): Performer {
  return async (params, { key }) => {
    const publication = Params.parse(params);
    const existing = await host.find(key);
    if (existing !== null) return { type: 'decision.published', key, reference: existing.reference, found: true };
    const { reference } = await host.publish(key, publication);
    return { type: 'decision.published', key, reference, found: false };
  };
}
