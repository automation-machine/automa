// The integration check of a push, for Automa's own CI. It is run from a checkout of the commit the push started
// from. The push is split into its changes, one for each version of a log that stands for pushed content, and
// `automa check` is run once for each, with the Automa of the base that the change had. The pushed commits are only read as Git objects,
// except for an Automa that a run accepted. docs/integration-check.md says what fails and what does not.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { flows } from '../src/flows/index.ts';
import { parseLog } from '../src/kernel/log.ts';
import type { LogEntry } from '../src/kernel/log.ts';
import { printable } from '../src/render.ts';
import { COMMIT_HASH, git, resolveCommit } from '../src/runtime/git.ts';
import { contentOf, RUNS_DIRECTORY } from '../src/runtime/runs.ts';

export type PushOptions = {
  repository: string;
  /** The commit the push started from and the commit that was pushed. */
  before: string;
  after: string;
  /** The Automa of the start of the push, with its dependencies installed. */
  start: string;
  /** Installs the Automa of a commit and returns its directory. */
  install(commit: string): string;
};

export type PushReport = { failed: boolean; lines: string[] };

/** What a log says its run was made on. */
type Claim = { base: string; candidate: string; content: string };

/** One version of a log, in a pushed commit that holds it. */
type Held = { commit: string; blob: string; flow: string; run: string; claim: Claim };

type Change = Held & { path: string; checkedBase: string };

/** What makes an Automa: its source and its dependencies. */
const AUTOMA = ['src', 'package.json', 'package-lock.json'];

/** The two reasons of the check that only say that a run did not accept anything. */
const NOT_ACCEPTED = [/^The run has not ended\. It is in state /, /^The run ended as .+, not as ".+"$/];

/**
 * Titles and log texts are untrusted. Each is printed on one line behind words of the script's own, and without the
 * older form of a workflow command, which GitHub reads anywhere in a line.
 */
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replaceAll('##[', '## [');
const annotation = (kind: 'warning' | 'error', text: string) => `::${kind}::${plain(text).replaceAll('%', '%25')}`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function checkPush(options: PushOptions): PushReport {
  const { repository } = options;
  const lines: string[] = [];
  let failed = false;
  const say = (line: string) => lines.push(plain(line));
  const warn = (line: string) => lines.push(annotation('warning', line));
  const fail = (line: string) => {
    failed = true;
    lines.push(annotation('error', line));
  };
  const listed = (args: string[]) => git(repository, args).split('\n').filter(Boolean);

  let before: string;
  let after: string;
  try {
    before = resolveCommit(repository, options.before);
    after = resolveCommit(repository, options.after);
    try {
      git(repository, ['merge-base', '--is-ancestor', before, after]);
    } catch {
      throw new Error(`The pushed commit ${after} does not descend from ${before}, where the push started`);
    }
  } catch (error) {
    fail(`The push cannot be compared with its start. ${messageOf(error)}`);
    return { failed, lines };
  }

  const pushed = listed(['rev-list', '--reverse', '--topo-order', `${before}..${after}`]);
  const position = new Map(pushed.map((commit, index) => [commit, index]));
  const contents = new Map<string, string>();
  const content = (commit: string) => {
    let known = contents.get(commit);
    if (known === undefined) contents.set(commit, (known = contentOf(repository, commit)));
    return known;
  };
  // The commits that change more than logs, which are the ones a run has to have accepted.
  const work = pushed.filter((commit) => {
    const [, parent] = git(repository, ['rev-list', '--parents', '-n', '1', commit]).trim().split(' ');
    return parent === undefined || content(commit) !== content(parent);
  });

  // The versions of logs that the push brings, by path, each with the pushed commits that hold it.
  const logsAt = (commit: string) => git(repository, ['ls-tree', '-r', '-z', commit, '--', `${RUNS_DIRECTORY}/`]).split('\0').filter(Boolean);
  const atStart = new Set(logsAt(before));
  const logs = new Map<string, Held[]>();
  const read = new Map<string, Omit<Held, 'commit'> | null>();
  for (const commit of pushed) {
    for (const line of logsAt(commit)) {
      if (atStart.has(line)) continue;
      const tab = line.indexOf('\t');
      const path = line.slice(tab + 1);
      const [, type, blob = ''] = line.slice(0, tab).split(' ');
      let version = read.get(line);
      if (version === undefined) {
        version = null;
        try {
          if (type !== 'blob' || !/^[^/\u0000-\u001f\u007f]+\.jsonl$/.test(path.slice(RUNS_DIRECTORY.length + 1))) {
            fail(`Refused: ${path} is not a log. Only the logs of runs are kept in ${RUNS_DIRECTORY}/`);
          } else {
            const { entries } = parseLog(git(repository, ['cat-file', 'blob', blob]), path);
            const started = entries[0]?.event;
            if (typeof started?.flow !== 'string') throw new Error(`${path} holds no start of a run`);
            const claim = claimOf(entries);
            if (claim !== null) version = { blob, flow: started.flow, run: String(started.run), claim };
          }
        } catch (error) {
          fail(`Refused: ${path} cannot be read as a log. ${messageOf(error)}`);
        }
        read.set(line, version);
      }
      if (version !== null) logs.set(path, [...(logs.get(path) ?? []), { ...version, commit }]);
    }
  }

  /** The pushed commits between the base and the candidate a log records. */
  const between = ({ base, candidate }: Claim): string[] => {
    if (!COMMIT_HASH.test(base) || !COMMIT_HASH.test(candidate)) return [];
    try {
      return listed(['rev-list', `${base}..${candidate}`]).filter((commit) => position.has(commit));
    } catch {
      return [];
    }
  };
  const covered = new Set<string>();
  const reasons = new Map<string, string>();
  const explain = (claim: Claim, reason: string) => {
    for (const commit of between(claim)) reasons.set(commit, reason);
  };

  const changes: Change[] = [];
  for (const [path, versions] of logs) {
    const beside = versions.filter(({ commit, claim }) => content(commit) === claim.content);
    if (beside.length === 0) {
      const reason = `no pushed commit holds ${path} beside the content its run recorded; a log has to be committed before the next change`;
      say(`Not checked: ${reason}`);
      explain(versions.at(-1)!.claim, reason);
      continue;
    }
    // A later version of a log does not take the place of an earlier one: each is checked, in the first commit that
    // holds it so.
    const first = new Map<string, Held>();
    for (const held of beside) if (!first.has(held.blob)) first.set(held.blob, held);
    for (const held of first.values()) changes.push({ ...held, path, checkedBase: position.has(held.claim.base) ? held.claim.base : before });
  }
  changes.sort((one, other) => position.get(one.commit)! - position.get(other.commit)!);

  const installed = new Map<string, string>();
  const automaAt = (commit: string) => git(repository, ['ls-tree', commit, '--', ...AUTOMA]);
  /** The directory of the Automa of a base, or null while it came in with work that no run was found to accept. */
  const automaOf = (base: string): string | null => {
    if (base === before || automaAt(base) === automaAt(before)) return options.start;
    const upTo = new Set(listed(['rev-list', `${before}..${base}`]));
    if (work.some((commit) => upTo.has(commit) && !covered.has(commit))) return null;
    let directory = installed.get(base);
    if (directory === undefined) installed.set(base, (directory = options.install(base)));
    return directory;
  };

  /** Runs `automa check` for one change and reports what it says of the log of that change. */
  const checkChange = (change: Change, automa: string) => {
    const { path, commit, checkedBase, claim } = change;
    const args = [join(automa, 'src', 'cli.ts'), 'check', '--repository', resolve(repository), '--base', checkedBase, '--candidate', commit];
    const result = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const output = (result.stdout ?? '').trimEnd().split('\n');
    if (!/^The candidate may (not )?be integrated\.$/.test(output.at(-1) ?? '')) {
      fail(`Not checked: the check of ${path} did not run to its end. ${result.stderr ?? ''} ${result.error?.message ?? ''}`);
      return;
    }
    // The command writes some characters of a line as codes, and a path can hold them.
    const shown = printable(path);
    const problems = output.filter((line) => line.startsWith(`${shown}: `)).map((line) => line.slice(shown.length + 2));
    // A log can put lines of its own into the output, but not after the line that says that nothing was accepted.
    const none = output.includes(`No run in ${RUNS_DIRECTORY}/ of ${commit} was accepted for this candidate`);
    const named = output.findLast((line) => /^Accepted by run .*, recorded in .*\.$/.test(line));
    // The check names one accepted run. A log of a flow that accepts, of which it says nothing, holds as well.
    const accepts = Object.hasOwn(flows, change.flow) && flows[change.flow]!.policy !== null;
    if (!none && problems.length === 0 && named !== undefined && (named.endsWith(`, recorded in ${shown}.`) || accepts)) {
      for (const each of between(claim)) covered.add(each);
      say(`Accepted: run ${change.run}, recorded in ${path}, with base ${checkedBase} and candidate ${commit}`);
      return;
    }
    const refused = problems.filter((problem) => !NOT_ACCEPTED.some((pattern) => pattern.test(problem)));
    for (const problem of refused) fail(`Refused: ${path}: ${problem}`);
    if (problems.length > 0) explain(claim, refused.length > 0 ? `${path} was refused` : `${path}: ${problems[0]}`);
  };

  // A change that waits for an Automa is tried again when another change has been found accepted.
  const waiting = new Set(changes);
  let progress = true;
  while (progress) {
    progress = false;
    for (const change of waiting) {
      try {
        const automa = automaOf(change.checkedBase);
        if (automa === null) continue;
        checkChange(change, automa);
      } catch (error) {
        fail(`Not checked: ${change.path} could not be checked with the Automa of ${change.checkedBase}. ${messageOf(error)}`);
      }
      waiting.delete(change);
      progress = true;
    }
  }
  for (const { path, checkedBase, claim } of waiting) {
    const reason = `the Automa of its base ${checkedBase} differs from the one the push started from and came in with work that no run accepted, so it is not run`;
    warn(`Not checked: ${path}, because ${reason}`);
    explain(claim, `${path} was not checked`);
  }

  const unaccepted = work.filter((commit) => !covered.has(commit));
  for (const commit of unaccepted) {
    const title = git(repository, ['log', '-1', '--no-show-signature', '--no-color', '--encoding=UTF-8', '--format=%s', commit]).trim();
    const reason = reasons.get(commit);
    warn(`Accepted by no run: ${commit} ${title}${reason === undefined ? '' : ` (${reason})`}`);
  }
  const everything = unaccepted.length === 0 ? 'Everything that was pushed was accepted by a run.' : 'Not everything that was pushed was accepted by a run.';
  say(failed ? `The check of the push failed. ${everything}` : unaccepted.length === 0 ? everything : `${everything} A job that passes does not say that it was.`);
  return { failed, lines };
}

/** What the run of a log was last recorded to be made on, or null when it recorded no content. */
function claimOf(entries: LogEntry[]): Claim | null {
  for (const { event } of entries.toReversed()) {
    const { type, base, candidate, content } = event;
    if ((type === 'candidate.recorded' || type === 'work.verified') && typeof base === 'string' && typeof candidate === 'string' && typeof content === 'string') {
      return { base, candidate, content };
    }
  }
  return null;
}

function main(args: string[]): number {
  const { values } = parseArgs({ args, options: { repository: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' } } });
  if (values.before === undefined || values.after === undefined) {
    console.error('Usage: node scripts/check-push.ts --before <commit> --after <commit> [--repository <directory>]');
    return 2;
  }
  const repository = resolve(values.repository ?? '.');
  const root = mkdtempSync(join(tmpdir(), 'automa-push-'));
  const worktrees: string[] = [];
  try {
    const report = checkPush({
      repository,
      before: values.before,
      after: values.after,
      start: fileURLToPath(new URL('..', import.meta.url)),
      install(commit) {
        const directory = join(root, commit);
        git(repository, ['worktree', 'add', '--detach', directory, commit]);
        worktrees.push(directory);
        execFileSync('npm', ['ci', '--ignore-scripts'], { cwd: directory, stdio: 'inherit' });
        return directory;
      },
    });
    for (const line of report.lines) console.log(line);
    return report.failed ? 1 : 0;
  } finally {
    for (const directory of worktrees) git(repository, ['worktree', 'remove', '--force', directory]);
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
