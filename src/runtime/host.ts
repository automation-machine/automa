// Publishing a decision to the host where the work is integrated, such as a
// comment on a pull request. Publishing acts outside the repository, so it
// must not happen twice when a run is interrupted and taken up again. The
// runtime therefore gives every publication a key, and asks the host for that
// key before it publishes.
import { z } from 'zod';
import type { Performer } from '../kernel/runner.ts';

const Params = z.strictObject({
  /** The name of the host to publish to, as the runtime was given it. */
  host: z.string().min(1),
  candidate: z.string().min(1),
  outcome: z.string().min(1),
  title: z.string().min(1),
  text: z.string(),
});

/** What is published. */
export type Publication = Omit<z.infer<typeof Params>, 'host'>;

/** The host as the runtime uses it. `reference` is how the host names a publication, such as a URL. */
export type Host = {
  /** The publication with this key, or null when the host has none. `publication` says where it would be. */
  find(key: string, publication: Publication): Promise<{ reference: string } | null>;
  publish(key: string, publication: Publication): Promise<{ reference: string }>;
};

/** The fields of the event this effect returns. */
export const decisionPublished = z.strictObject({
  /** The host it was published to, and the key the publication has there. */
  host: z.string(),
  key: z.string(),
  reference: z.string(),
  /** Whether the host already held the publication, from an attempt that was interrupted before it was recorded. */
  found: z.boolean(),
});

/** The effect by which a state asks for a decision to be published. */
export const publishEffect = {
  publish: (_: unknown, _params: z.infer<typeof Params>): void => {},
};

/** `hosts` holds the hosts the runtime can publish to, by the name a policy uses for them. */
export function publishDecision(hosts: Record<string, Host>): Performer {
  return async (params, { key }) => {
    const { host: name, ...publication } = Params.parse(params);
    const host = Object.hasOwn(hosts, name) ? hosts[name] : undefined;
    if (host === undefined) throw new Error(`The policy publishes to the host "${name}", which this runtime does not have`);
    const existing = await host.find(key, publication);
    if (existing !== null) return { type: 'decision.published', host: name, key, reference: existing.reference, found: true };
    const { reference } = await host.publish(key, publication);
    return { type: 'decision.published', host: name, key, reference, found: false };
  };
}
