// A review that waits for a decision is superseded once a later review has
// decided its candidate: nobody needs to answer it any more. This is computed
// from the logs each time it is asked. Nothing is recorded, so no answer is
// made up on a person's behalf.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { prReview } from '../flows/pr-review.ts';
import { DECISION_ANSWERED } from '../kernel/decision.ts';
import { readLog } from '../kernel/log.ts';
import { pendingDecision, resumeRun } from '../kernel/run.ts';
import { RUNS_DIRECTORY } from './runs.ts';
import { inOrder } from './order.ts';

/** What a review asked its judge about, from the evidence of the request. */
const evidence = z.object({ candidate: z.string(), commits: z.array(z.object({ commit: z.string() })) });
type Asked = z.infer<typeof evidence>;

type Review = {
  /** The name of its log, by which a person names the run. */
  name: string;
  started: string;
  /** What it waits to have decided, or null when it waits for no decision. */
  waits: Asked | null;
  /** What was decided and when, when the run ended through a recorded answer. */
  decided: { asked: Asked; at: string } | null;
};

/**
 * The runs in the working tree that are superseded, each with the run that
 * decided its candidate first. A log that cannot be read supersedes nothing
 * and is not superseded. The logs are only read.
 */
export function supersededRuns(repository: string): Map<string, string> {
  const directory = join(repository, RUNS_DIRECTORY);
  const files = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.jsonl')) : [];
  const reviews = files.flatMap((file) => reviewIn(directory, file.slice(0, -'.jsonl'.length)) ?? []);
  const decided = reviews
    .flatMap(({ name, started, decided }) => (decided === null ? [] : [{ name, started, ...decided }]))
    .sort((one, other) => inOrder(one.at, other.at) || inOrder(one.name, other.name));
  return new Map(
    reviews.flatMap(({ name, started, waits }): [string, string][] => {
      if (waits === null) return [];
      // Of two started in the same millisecond, neither was started before the other. The one that waits is not
      // among the decided, so it cannot supersede itself.
      const by = decided.find((later) => later.started >= started && covers(later.asked, waits));
      return by === undefined ? [] : [[name, by.name]];
    }),
  );
}

/**
 * Says whether a review covered what another was asked about. The names of the
 * candidates are not compared: a name such as HEAD stands for different work
 * each time.
 */
function covers(later: Asked, earlier: Asked): boolean {
  const held = new Set([later.candidate, ...later.commits.map(({ commit }) => commit)]);
  return [earlier.candidate, ...earlier.commits.map(({ commit }) => commit)].every((commit) => held.has(commit));
}

/** The PR review run of a log, or null when the log holds none that can be read. */
function reviewIn(directory: string, name: string): Review | null {
  try {
    const { entries } = readLog(join(directory, `${name}.jsonl`));
    const [first] = entries;
    if (first === undefined || first.event.flow !== prReview.machine.id) return null;
    // The run is replayed from what was read, and nothing can be added to it.
    const run = resumeRun(prReview, {
      entries: () => entries,
      append: () => {
        throw new Error('This run is only read');
      },
    });
    const request = pendingDecision(run);
    const answered = entries.findLastIndex((entry) => entry.event.type === DECISION_ANSWERED);
    const answer = entries[answered];
    const state = run.snapshot().value;
    // An approval of a candidate that changed afterwards is tested again. A run that then fails a check
    // was not ended by the answer.
    const ended =
      (state === 'approved' || state === 'rejected') && !entries.slice(answered + 1).some((entry) => entry.event.type === 'checks.finished');
    return {
      name,
      started: first.at,
      waits: request === null ? null : evidence.parse(request.evidence),
      decided:
        ended && answer !== undefined
          ? { asked: evidence.parse((answer.event.request as { evidence: unknown }).evidence), at: answer.at }
          : null,
    };
  } catch {
    return null;
  }
}
