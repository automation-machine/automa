// The commands of Automa, as functions that a command line or a test calls.
// Each takes the repository and its arguments, writes what a person should
// read, and returns the exit code: 0 when it did what was asked, 1 when the
// answer is no or something failed, 2 when it was called wrongly.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gitHub } from './adapters/github.ts';
import { flows } from './flows/index.ts';
import type { DecisionRequest } from './kernel/decision.ts';
import { openLog, readLog } from './kernel/log.ts';
import { answerDecision, pendingDecision, resumeRun, startRun } from './kernel/run.ts';
import type { Run } from './kernel/run.ts';
import { runSteps } from './kernel/runner.ts';
import { milestonesSourceAt } from './runtime/change.ts';
import { git, resolveCommit } from './runtime/git.ts';
import { MILESTONES_PATH, nextOf, planOf, statedIn, stateOfWork } from './runtime/milestones.ts';
import type { Milestone, Passed, Plan } from './runtime/milestones.ts';
import { CHOSEN, inboxIn } from './runtime/inbox.ts';
import type { Group, Item, StartedChange } from './runtime/inbox.ts';
import { checkIntegration } from './runtime/integration.ts';
import { localHost } from './runtime/local-host.ts';
import { oneLine, quoted, render } from './render.ts';
import { performers } from './runtime/performers.ts';
import { diffCommand, diffOf, newRunLog, RUNS_DIRECTORY } from './runtime/runs.ts';
import { supersededRuns } from './runtime/superseded.ts';
import { loadWorkers, WORKERS_PATH } from './runtime/workers.ts';

/** The identifier Git gives a commit. */
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** A person is shown this many lines of the changes, and the command that shows them all. */
const MOST_CHANGED_LINES = 200;

export type Context = {
  repository: string;
  /** Writes a line a person should read. */
  print(line: string): void;
};

/** Options as the command line gives them: `--name value`. */
export type Options = Record<string, string | undefined>;

/** A mistake in how a command was called. */
export class UsageError extends Error {
  override name = 'UsageError';
}

/** Starts a run of a flow. The options are what the run is about. */
export async function start(context: Context, flowId: string | undefined, input: Options): Promise<number> {
  const known = flowId !== undefined && Object.hasOwn(flows, flowId) ? flows[flowId] : undefined;
  if (known === undefined) throw new UsageError(`Name a flow to start. Automa has: ${Object.keys(flows).join(', ')}.`);
  const { id, file } = newRunLog(context.repository);
  const run = startRun(known.flow, openLog(file), input, id);
  context.print(`Started run ${id} of the flow ${flowId}.`);
  return advance(context, run);
}

/** Takes up a run that waits or was interrupted. */
export async function resume(context: Context, name: string | undefined): Promise<number> {
  return advance(context, open(context, name));
}

/** Records a person's answer to the decision request a run waits on, and goes on. */
export async function answer(context: Context, name: string | undefined, options: Options): Promise<number> {
  const run = open(context, name);
  if (pendingDecision(run) === null) throw new UsageError(`Run ${run.id} waits on no decision.`);
  const { option, reason } = options;
  if (option === undefined || reason === undefined) throw new UsageError('Give the answer with --option and the reason with --reason.');
  // The command checks no name, so it records a declared one whatever it is given.
  const configured = options.by === undefined ? gitConfig(context.repository, 'user.name') : '';
  const from = options.by !== undefined ? 'by' : configured !== '' ? 'git' : 'nowhere';
  const by = options.by ?? (configured || 'unknown');
  answerDecision(run, { option, reason, by: { kind: 'person', name: by, recognized: { how: 'declared', from } }, through: 'automa answer' });
  context.print(`Recorded the answer "${option}" by ${by}. The name is declared and not verified.`);
  return advance(context, run);
}

/** Shows the decision request a run waits on. */
export function show(context: Context, name: string | undefined): number {
  const run = open(context, name);
  const request = pendingDecision(run);
  if (request === null) {
    context.print(`Run ${run.id} is in state ${JSON.stringify(run.snapshot().value)} and waits on no decision.`);
    return 0;
  }
  printRequest(context, run, request);
  return 0;
}

/** Lists the runs in the working tree with where each one stands. */
export function runs(context: Context): number {
  const names = logNames(context.repository);
  if (names.length === 0) context.print(`There are no runs in ${RUNS_DIRECTORY}/.`);
  const superseded = supersededRuns(context.repository);
  for (const name of names) {
    try {
      const run = openRun(context.repository, name);
      const request = pendingDecision(run);
      const by = superseded.get(name);
      // The log does not tell whether a process works on the run now, so the command does not claim it.
      const standing =
        by !== undefined ? `superseded by the run ${by}`
        : request !== null ? `waits for a decision: ${request.title}`
        : run.snapshot().status === 'done' ? 'ended'
        : `has not ended, last event recorded ${lastEventAt(context.repository, name)}`;
      context.print(`${run.id}  ${run.flow.machine.id}  ${JSON.stringify(run.snapshot().value)}  ${standing}${costOf(context.repository, name)}`);
    } catch (error) {
      context.print(`${name}  cannot be read: ${messageOf(error)}`);
    }
  }
  return 0;
}

/** Lists everything that waits for a decision on whether it becomes work, or with `--decided` what was decided, oldest first. */
export function inbox(context: Context, options: Options = {}): number {
  const { open, decided, unread } = inboxIn(context.repository);
  const chosen = options.decided !== undefined;
  const listed = chosen ? decided : open;
  if (listed.length === 0) context.print(chosen ? `Nothing in ${RUNS_DIRECTORY}/ has been taken up or dropped.` : `Nothing in ${RUNS_DIRECTORY}/ waits for a decision.`);
  for (const group of listed) {
    printGroup(context, group);
    if (chosen) printDecision(context, group);
    else printStanding(context, group);
    context.print('');
  }
  if (unread.length > 0) context.print(`${unread.length} ${unread.length === 1 ? 'log' : 'logs'} could not be read: ${unread.map((run) => oneLine(run)).join(', ')}.`);
  return 0;
}

const day = (at: string) => new Date(at).toLocaleDateString('sv-SE');

// What another wrote is kept apart from what the runtime says: a title, a file or a name on one line, and a mark
// in front of every other line.
function printQuoted(context: Context, text: string): void {
  for (const line of quoted(text, '  ')) context.print(line);
}

/** A group under the name of its earliest item, with every item of it, oldest first. */
function printGroup(context: Context, { members }: Group): void {
  const [first, ...later] = members;
  context.print(headingOf(first));
  printItem(context, first);
  if (later.length === 0) return;
  context.print(`  Made ${members.length} times, last ${day(members.at(-1)?.at ?? first.at)}.`);
  for (const item of later) {
    // The name comes from a file, so words of the runtime stand before it.
    context.print(`  Also ${headingOf(item)}`);
    printItem(context, item);
  }
}

/** The name of an item, its kind and, for a suggestion, its title, on one line. */
const headingOf = ({ id, kind, title }: Item) => `${id}  ${kind}${title === undefined ? '' : `  ${oneLine(title)}`}`;

/** The text of an item and where it came from. */
function printItem(context: Context, item: Item): void {
  printQuoted(context, item.text);
  if (item.notCorrected !== undefined) {
    context.print('  Answered as not corrected, with the reason:');
    printQuoted(context, item.notCorrected);
  }
  if (item.reference !== undefined) {
    context.print('  The reference to where it came from:');
    printQuoted(context, item.reference);
  }
  context.print(`  ${originOf(item)}`);
}

/** Where an item came from, on one line. */
function originOf({ run, at, by, flow, role, review, file, line }: Item): string {
  if (flow !== undefined) return `From ${role == null ? 'a worker' : `the ${oneLine(role)}`} of a ${oneLine(flow)} run, ${day(at)}, in the run ${oneLine(run)}.`;
  if (by !== undefined) return `Put in by ${oneLine(by)}, ${day(at)}, in the run ${oneLine(run)}.`;
  const where = file === undefined ? '' : `, at ${oneLine(file)}${line === undefined ? '' : `:${line}`}`;
  return `From the ${oneLine(review ?? '')} review of a change run, ${day(at)}, in the run ${oneLine(run)}${where}.`;
}

/** Whether the run waits on a request that `automa answer` cannot answer, as far as its log can be read. */
function takesVerifiedOnly(repository: string, name: string): boolean {
  try {
    return pendingDecision(openRun(repository, name))?.person === 'verified';
  } catch {
    return false;
  }
}

/** What an open group waits for. */
function printStanding(context: Context, { id, waiting, unpublished, answers }: Group): void {
  const putOff = answers.findLast(({ choice }) => choice === 'put-off');
  if (putOff !== undefined) {
    context.print(`  Put off by ${oneLine(putOff.by)}, ${day(putOff.at)}, with the reason:`);
    printQuoted(context, putOff.reason);
  }
  if (waiting === null) {
    context.print(`  Not decided. Ask a judge with: automa start inbox --item ${typed(id)} --base <branch>`);
    return;
  }
  const run = /^[0-9A-Za-z-]+$/.test(waiting) ? waiting.slice(0, 8) : '<run>';
  if (unpublished) {
    context.print(`  The run ${waiting} has still to publish its question. Take it up with: automa resume ${run}`);
    return;
  }
  if (takesVerifiedOnly(context.repository, waiting)) {
    context.print(`  Waits for a judge in the run ${waiting}. A person who answers has to be verified there. See the request with: automa show ${run}`);
    return;
  }
  context.print(`  Waits for a judge in the run ${waiting}. Answer with: automa answer ${run} --option <take-up|drop|put-off> --reason "<why>"`);
}

/**
 * The name of an item as it goes into a command that a person copies. The name starts with that of a file, as the
 * name of a run does, so one that could be read as something else is left to be typed.
 */
const typed = (name: string) => (/^[0-9A-Za-z-]+:\d+\.\d+$/.test(name) ? name : '<item>');

const HOW_IT_STANDS: Record<StartedChange['state'], string> = { integrated: 'integrated', ended: 'ended without being integrated', 'not ended': 'has not ended' };

/** The changes that were started for a group that was taken up, or the command that starts one. */
function printChanges(context: Context, { id, changes }: Group): void {
  if (changes.length === 0) {
    context.print(`  No change was started for it. Start one with: automa start change --item ${typed(id)} --base <branch>`);
    return;
  }
  context.print('  Changes started for it:');
  for (const { run, state } of changes) context.print(`    In the run ${oneLine(run)}: ${HOW_IT_STANDS[state]}.`);
}

/** What was decided about a group, by whom and why. */
function printDecision(context: Context, group: Group): void {
  const { members, decided, otherwise, since } = group;
  if (decided === null) return;
  if (members.length === 1) context.print('  Made once.');
  context.print(`  ${capital(CHOSEN[decided.choice])} by ${oneLine(decided.by)}, with the reason:`);
  printQuoted(context, decided.reason);
  for (const other of otherwise) context.print(`  Another run decided otherwise: ${CHOSEN[other.choice]} by ${oneLine(other.by)}, in the run ${oneLine(other.run)}.`);
  if (since > 0) context.print(`  ${since} ${since === 1 ? 'item' : 'items'} joined since that decision.`);
  if (decided.choice === 'take-up') printChanges(context, group);
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** A branch name as it goes into a command that a person copies. */
const branch = (name: string) => (/^[0-9A-Za-z_][0-9A-Za-z._/-]*$/.test(name) ? name : '<branch>');

const placing = (item: string, milestone: string, base: string) => `automa start place --item ${typed(item)} --milestone ${milestone} --base ${branch(base)}`;

/** The plan of the repository against the milestones of a base, or null when its document is not in order, which is said. */
function planFor(context: Context, options: Options): { plan: Plan; base: string } | null {
  const { base } = options;
  if (base === undefined) throw new UsageError('Name the branch whose milestones count with --base.');
  const stated = statedIn(milestonesSourceAt(context.repository, resolveCommit(context.repository, base)));
  if (stated.problems.length > 0) {
    context.print(`${MILESTONES_PATH} on ${oneLine(base)} is not in order:`);
    for (const problem of stated.problems) context.print(`  ${problem}`);
    return null;
  }
  return { plan: planOf(context.repository, stated.milestones), base };
}

function printUnread(context: Context, { unread }: Plan): void {
  if (unread.length === 0) return;
  context.print(`${unread.length} ${unread.length === 1 ? 'log' : 'logs'} could not be read: ${unread.join(', ')}. A log that cannot be read may hold a decision or a change that would alter this answer.`);
}

/** Each change of a group that ended without being integrated, with why. */
function printEnded(context: Context, { changes }: Group): void {
  for (const { run, standing, why } of changes) {
    if (standing !== 'stopped' && standing !== 'rejected') continue;
    context.print(`  In the run ${oneLine(run)}: ${standing}, with the reason:`);
    printQuoted(context, why);
  }
}

function printWork(context: Context, group: Group): void {
  printGroup(context, group);
  context.print(`  State: ${stateOfWork(group)}.`);
  printEnded(context, group);
}

/** Shows the milestones of a base in order, with their items and state, and then what is taken up without a milestone. */
export function milestones(context: Context, options: Options = {}): number {
  const read = planFor(context, options);
  if (read === null) return 1;
  const { plan, base } = read;
  if (plan.milestones.length === 0) context.print(`The project has stated no milestones in ${MILESTONES_PATH} on ${oneLine(base)}.`);
  for (const { name, title, outcome, goal, groups } of plan.milestones) {
    context.print(`${name}  ${oneLine(title)}`);
    printQuoted(context, outcome);
    context.print(`  Goal: ${oneLine(goal.id)}  ${oneLine(goal.title)}`);
    const states = groups.map(stateOfWork);
    const count = (state: string) => states.filter((each) => each === state).length;
    context.print(`  Integrated: ${count('integrated')}, under way: ${count('under way')}, without a change: ${count('without a change')}.`);
    if (groups.length === 0) context.print('  No item is in this milestone.');
    else if (count('integrated') === groups.length) context.print('  Every item of it is integrated. That does not say that its outcome was achieved.');
    context.print('');
    for (const group of groups) {
      printWork(context, group);
      context.print('');
    }
  }
  if (plan.unplaced.length === 0) context.print('Nothing that was taken up is without a milestone.');
  else {
    context.print('Taken up without a milestone, oldest first:');
    context.print('');
  }
  for (const { group, gone } of plan.unplaced) {
    printWork(context, group);
    if (gone !== null) context.print(`  It was placed in the milestone "${gone}", which the document no longer has.`);
    context.print(`  Propose a place with: ${placing(group.id, '<milestone>', base)}`);
    context.print('');
  }
  printUnread(context, plan);
  return 0;
}

function printPassed(context: Context, passed: Passed[], base: string): void {
  for (const { milestone, group, why, changes } of passed) {
    context.print(`Passed over: ${group.id} in the milestone ${milestone.name}.`);
    for (const { run, why: reason } of changes) {
      if (why === 'under way') context.print(`  A change is under way in the run ${oneLine(run)}.`);
      else {
        context.print(`  A change was rejected in the run ${oneLine(run)}, with the reason:`);
        printQuoted(context, reason);
      }
    }
    if (why === 'rejected') context.print(`  It waits until a judge places it again: ${placing(group.id, milestone.name, base)}`);
  }
}

const heading = ({ name, title }: Milestone) => `${name}  ${oneLine(title)}`;

/** Names the one item that comes next, with the command that starts its change. */
export function next(context: Context, options: Options = {}): number {
  const read = planFor(context, options);
  if (read === null) return 1;
  const { plan, base } = read;
  const { next: found, passed } = nextOf(plan);
  if (found === null) {
    context.print('There is no next work: no placed item can be started.');
    if (plan.milestones.length === 0) context.print(`The project has stated no milestones in ${MILESTONES_PATH} on ${oneLine(base)}.`);
    const count = plan.unplaced.length;
    context.print(`${count} ${count === 1 ? 'group is' : 'groups are'} taken up without a milestone. List them with: automa milestones --base ${branch(base)}`);
  } else {
    context.print(`Next, in the milestone ${heading(found.milestone)}:`);
    printGroup(context, found.group);
    printEnded(context, found.group);
    context.print(`Start its change with: automa start change --item ${typed(found.group.id)} --base ${branch(base)}`);
  }
  if (passed.length > 0) context.print('');
  printPassed(context, passed, base);
  printUnread(context, plan);
  return found === null ? 1 : 0;
}

/** Runs the integration check. */
export function check(context: Context, options: Options): number {
  if (options.base === undefined) throw new UsageError('Name what the candidate is integrated into with --base.');
  const result = checkIntegration({ repository: context.repository, flows, candidate: options.candidate ?? 'HEAD', base: options.base });
  for (const { path, problems } of result.logs) {
    if (path !== result.accepted?.log) for (const problem of problems) context.print(`${path}: ${problem}`);
  }
  if (result.accepted !== null) context.print(`Accepted by run ${result.accepted.run}, recorded in ${result.accepted.log}.`);
  for (const problem of result.problems) context.print(problem);
  context.print(result.problems.length === 0 ? 'The candidate may be integrated.' : 'The candidate may not be integrated.');
  return result.problems.length === 0 ? 0 : 1;
}

/** Takes steps until the run ends or waits, and says where it stands. */
async function advance(context: Context, run: Run): Promise<number> {
  const { repository } = context;
  try {
    await runSteps(run, { workers: () => loadWorkers(repository), performers: performers(repository, { local: localHost(repository), github: gitHub(repository) }) });
  } catch (error) {
    context.print(`The run stopped with a fault in state ${JSON.stringify(run.snapshot().value)}: ${messageOf(error)}`);
    if (/^No worker takes the role/.test(messageOf(error))) context.print(`Say which agent takes each role that is named, in ${WORKERS_PATH}.`);
    context.print(`When the fault is gone, take the run up with: automa resume ${run.id}`);
    return 1;
  }
  const request = pendingDecision(run);
  if (request !== null) {
    printRequest(context, run, request);
    return 0;
  }
  const state = String(run.snapshot().value);
  context.print(`The run ended as ${state}.`);
  // What was published is passed over: the closing lines are those of the event that led there.
  const publications = ['answers.published', 'candidate.published', 'outcome.published'];
  const last = readLog(join(repository, RUNS_DIRECTORY, `${run.id}.jsonl`)).entries.findLast((entry) => !publications.includes(entry.event.type))?.event;
  // A run that could not do what it was started for says why in its last event.
  if (last?.type === 'task.failed' && Array.isArray(last.issues)) {
    // The reason of a failed task is a code. What went wrong is in its issues.
    for (const issue of last.issues) context.print(`The last task failed: ${String(issue)}`);
  } else if (last !== undefined && last.type !== 'decision.answered' && typeof last.reason === 'string' && last.reason !== '') {
    context.print(last.reason);
  }
  const accepts = flows[run.flow.machine.id]?.policy != null;
  if (state === run.flow.accepted.state && accepts) {
    // The check reads the logs of the commit that is integrated, so the log belongs on that branch.
    context.print(`Commit ${RUNS_DIRECTORY}/${run.id}.jsonl on the branch the work is integrated into, so the integration check can read it.`);
    if (run.flow.machine.id === 'change') context.print('The check of an integrated change names the base as it was before, and is run with the Automa of the base, which matters when the change altered a flow. The documentation of the integration check says how, under "Which Automa runs the check". The command is: automa check --base origin/main --candidate main');
  } else if (last?.type === 'item.recorded') {
    context.print(`It is in the inbox as ${run.id.slice(0, 8)}:${readLog(join(repository, RUNS_DIRECTORY, `${run.id}.jsonl`)).entries.at(-1)?.seq}.1.`);
    context.print(`Commit ${RUNS_DIRECTORY}/${run.id}.jsonl so the item is kept with the repository.`);
  } else if (!accepts && last?.type === 'decision.answered') {
    context.print(`Commit ${RUNS_DIRECTORY}/${run.id}.jsonl so the decision is kept with the repository.`);
    if (run.flow.machine.id === 'inbox' && state === 'taken-up') {
      const item = readLog(join(repository, RUNS_DIRECTORY, `${run.id}.jsonl`)).entries.find((entry) => entry.event.type === 'item.read')?.event.item;
      context.print(`Give it a place in the order of the work with: ${placing(String(item), '<milestone>', '<branch>')}`);
    }
  }
  return state === run.flow.accepted.state ? 0 : 1;
}

function printRequest(context: Context, run: Run, request: DecisionRequest): void {
  const { print } = context;
  print('');
  print(`Decision needed: ${request.title}`);
  print(request.question);
  print('');
  print('Evidence:');
  for (const line of render(request.evidence, '  ')) print(line);
  for (const line of changesIn(context.repository, request)) print(line);
  print('');
  print(request.risks.length === 0 ? 'Risks: none listed.' : 'Risks:');
  for (const risk of request.risks) print(`  - ${risk}`);
  print('');
  print(request.recommendation === null ? 'Recommendation: none. The runtime has nothing to recommend from.' : `Recommendation: ${request.recommendation.option}. ${request.recommendation.reason}`);
  print('');
  print('Options:');
  for (const option of request.options) {
    print(`  ${option.id}: ${option.effect}`);
    for (const reason of option.for) print(`    + ${reason}`);
    for (const reason of option.against) print(`    - ${reason}`);
  }
  print('');
  if (request.person === 'verified') {
    print('A person who answers has to be verified here. `automa answer` cannot give such an answer, because it does not verify who you are.');
    if (request.judges.includes('agent')) print('An agent the policy names may still answer, and `automa answer` records the answer of a person only.');
    return;
  }
  // The identifier of a run comes from its log as well.
  print(`Answer with: automa answer ${/^[0-9A-Za-z-]+$/.test(run.id) ? run.id : '<run>'} --option <${request.options.map((option) => option.id).join('|')}> --reason "<why>"`);
}

/**
 * The changes a decision is about, when its evidence names a candidate and a
 * base. They are read from Git and not kept in the log, which names the exact
 * commits.
 */
function changesIn(repository: string, { evidence }: DecisionRequest): string[] {
  const { candidate, base } = evidence;
  if (typeof candidate !== 'string' || typeof base !== 'string') return [];
  // A person copies the command that is printed. The names come from a log, so only the identifiers of commits
  // go into it: anything else could be text that a shell reads as a command of its own.
  if (!COMMIT.test(candidate) || !COMMIT.test(base)) return ['', 'Changes: the log names the candidate and the base by something else than commits, so no command is shown for them.'];
  const command = diffCommand(base, candidate);
  let lines: string[];
  try {
    lines = diffOf(repository, base, candidate).trimEnd().split('\n');
  } catch {
    return ['', `Changes: this repository does not have the commits. Read them where it does, with: ${command}`];
  }
  const shown = lines.slice(0, MOST_CHANGED_LINES).map((line) => `  ${line}`.trimEnd());
  const left = lines.length - shown.length;
  return ['', 'Changes:', ...shown, ...(left > 0 ? [`  [${left} more lines. Read them all with: ${command}]`] : [])];
}

/**
 * Opens the run a name stands for: an identifier, the start of one, or nothing
 * when there is one run that has not ended and is not superseded.
 */
function open(context: Context, name: string | undefined): Run {
  const names = logNames(context.repository);
  if (name !== undefined) {
    const matching = names.filter((each) => each.startsWith(name));
    if (matching.length === 1) return openRun(context.repository, matching[0] ?? '');
    throw new UsageError(matching.length === 0 ? `No run starts with "${name}".` : `More than one run starts with "${name}".`);
  }
  const superseded = supersededRuns(context.repository);
  const active = names.flatMap((each) => {
    if (superseded.has(each)) return [];
    try {
      const run = openRun(context.repository, each);
      return run.snapshot().status === 'done' ? [] : [run];
    } catch {
      return [];
    }
  });
  if (active.length === 1 && active[0] !== undefined) return active[0];
  throw new UsageError(active.length === 0 ? 'No run is waiting. Name a run.' : 'More than one run has not ended. Name one; `automa runs` lists them.');
}

function openRun(repository: string, name: string): Run {
  const file = join(repository, RUNS_DIRECTORY, `${name}.jsonl`);
  const flowId = String(readLog(file).entries[0]?.event.flow);
  const known = Object.hasOwn(flows, flowId) ? flows[flowId] : undefined;
  if (known === undefined) throw new Error(`the run follows the flow "${flowId}", which Automa does not have`);
  return resumeRun(known.flow, openLog(file));
}

/** What the harnesses reported that the tasks of a run cost, when any reported it. */
function costOf(repository: string, name: string): string {
  // Every result of a task names its worker. Not every one has a cost: a harness may report none, and a task
  // that ran out of time records nothing.
  const tasks = readLog(join(repository, RUNS_DIRECTORY, `${name}.jsonl`)).entries.filter((entry) => entry.event.worker !== undefined);
  const costs = tasks.flatMap((entry) => {
    const cost = (entry.event.usage as { cost?: unknown } | undefined)?.cost;
    return typeof cost === 'number' ? [cost] : [];
  });
  if (costs.length === 0) return '';
  const partial = costs.length < tasks.length ? ` for ${costs.length} of ${tasks.length} tasks` : '';
  return `  reported cost $${shown(costs.reduce((sum, cost) => sum + cost, 0))}${partial}`;
}

/** An amount of dollars with two decimals, or with more when it is less than a cent. */
function shown(amount: number): string {
  return amount > 0 && amount < 0.01 ? amount.toFixed(4) : amount.toFixed(2);
}

/** When the last event of a run was recorded, in the time of this computer. */
function lastEventAt(repository: string, name: string): string {
  const at = readLog(join(repository, RUNS_DIRECTORY, `${name}.jsonl`)).entries.at(-1)?.at;
  return at === undefined ? 'never' : new Date(at).toLocaleString('sv-SE');
}

function logNames(repository: string): string[] {
  const directory = join(repository, RUNS_DIRECTORY);
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((file) => file.endsWith('.jsonl'))
    .map((file) => file.slice(0, -'.jsonl'.length))
    .sort();
}

function gitConfig(repository: string, key: string): string {
  try {
    return git(repository, ['config', '--get', key]).trim();
  } catch {
    return '';
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
