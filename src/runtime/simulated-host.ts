// A simulated host: it keeps publications in memory and can be told to fail
// at a chosen moment, so a test can interrupt a run exactly between the action
// and its record.
import type { Host, Publication } from './host.ts';

export type SimulatedHost = Host & {
  /** Everything published, in order. */
  publications: { key: string; publication: Publication; reference: string }[];
  /** The next publish fails before the host has stored anything. */
  failBeforePublishing(): void;
  /** The next publish is stored, and then fails as if the process stopped before the answer arrived. */
  failAfterPublishing(): void;
};

export function simulatedHost(): SimulatedHost {
  const publications: SimulatedHost['publications'] = [];
  let failure: 'before' | 'after' | null = null;
  return {
    publications,
    failBeforePublishing: () => void (failure = 'before'),
    failAfterPublishing: () => void (failure = 'after'),
    find: async (key) => publications.find((each) => each.key === key) ?? null,
    async publish(key, publication) {
      const planned = failure;
      failure = null;
      if (planned === 'before') throw new Error('The host could not be reached');
      const reference = `publication-${publications.length + 1}`;
      publications.push({ key, publication, reference });
      if (planned === 'after') throw new Error('The process was interrupted');
      return { reference };
    },
  };
}
