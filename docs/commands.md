# The commands

What a person types to run a flow in a repository: start a run, read what it waits on, answer, and check a candidate before it is integrated. Automa is not published yet; in a clone of Automa, `automa` is `node src/cli.ts`.

```text
automa start <flow> --<input> <value> ...
automa runs
automa show [<run>]
automa answer [<run>] --option <id> --reason <text> [--by <name>]
automa resume [<run>]
automa inbox [--decided]
automa check --base <name> [--candidate <name>]
```

Every command works in the current directory unless `--repository <directory>` names another. A run is named by its identifier or the start of it, and the name may be left out when one run has not ended. [A superseded review](#superseded-reviews) is not counted.

| Exit code | Meaning |
|---|---|
| 0 | The command did what was asked, and the answer is yes: the run waits or was accepted, the candidate may be integrated |
| 1 | The answer is no, or something failed: the run ended as rejected or stopped, an answer was refused, a fault stopped the run |
| 2 | The command was called wrongly |

## What a project needs first

Two files, both committed:

- **The policy of the flow**, on the base. For the PR review flow that is `.automa/policies/pr-review.json` ([the PR review flow](flows/pr-review.md)). Its `host` says where an approval is published: `github` writes a comment on the pull request of the candidate, and `local` keeps a file in the repository's Git directory on this computer.
- **A host for the questions**, when a project wants them published. It is optional, and `local` is the only value now. The policies of the change, inbox and place flows name it under `host`. The policy of the PR review flow names it under `questionHost`, because its `host` says where an approval goes. The question, which is the decision request with the name of its run, is then published each time a judge is about to be asked, and not when the policy answers by itself. Until it is published no judge is asked and an answer is refused; `automa resume` takes up a run that stopped there. The terminal shows the same questions, outcomes and exit codes as without a host. A run follows the policy it recorded, so runs that wait or are under way are not affected. Adding the setting to the policy of the change flow is a change to that policy: change runs under way stop when they come to integrate after the base has it ([publishing to a host](specs/publishing.md)).
- **A host for candidates and for how a run ended**, when a project wants them published. The policies of the change and PR review flows name them under `candidateHost` and `outcomeHost`. Each is optional and works without the others, and `local` is the only value now. A candidate is published when it goes on to be accepted or approved, before the question, also when the policy then decides by itself. How the run ended is published as the last step. While the candidate cannot be published nothing is decided. While the ending cannot be published the run has not ended, so the integration check does not accept its log, although integrated work stays on the base. `automa resume` takes up either run. The terminal shows the same as without them ([publishing to a host](specs/publishing.md)).
- **The workers**, in `.automa/workers.json`: which agent takes each role ([DR-0019: A project's workers are named in a file in the repository](decisions/DR-0019-a-projects-workers-are-named-in-a-file-in-the-repository.md)). [workers.schema.json](formats/workers.schema.json) describes the file.

```json
{
  "format": 1,
  "roles": {
    "reviewer": { "harness": "opencode", "model": "openrouter/z-ai/glm-5.3", "name": "glm-reviewer" }
  }
}
```

The harness is `claude-code` or `opencode` ([the harness adapters](adapters.md)), and it must be installed where the run is started.

The checks, and the commands of the controlled faults, are not given the whole environment of the shell that starts the run. They get common variables such as `PATH` and `HOME`, and those the policy of the flow names under `environment` ([checks and evidence](kernel.md#checks-and-evidence)).

To decide an item of the inbox, the base needs `.automa/policies/inbox.json` ([deciding an item](#deciding-an-item)). To place an item in the order of the work, it needs `.automa/policies/place.json` and `docs/milestones.md` ([the order of the work](#the-order-of-the-work)).

For the change flow the policy is `.automa/policies/change.json` ([the change flow](flows/change.md)). It must list the reviews of a result under `reviews`, each with its `kind`, `plan` or `code`, and the role that does it ([the reviews](change-flow.md#the-reviews)). A policy without the list is not valid, so an existing policy has to get one before the next run. It must also give three limits, each a whole number of at least one: `attempts` for plans, `checkRounds` for failed rounds and `reviewRounds` for rounds in which the reviews report a fault ([rounds and their limits](change-flow.md#rounds-and-their-limits)). A policy without them is not valid either. `.automa/workers.json` has to name a worker for `planner`, for `implementer` and for each of those roles. The run checks this before the planning starts, and stops with a fault that names every role that is missing. A run recorded under an earlier version of the flow cannot be taken up or replayed.

## A review from start to integration

```text
$ automa start pr-review --candidate change --base main
Started run f6542f5c-79ed-4cfc-9740-d1d7179c61a0 of the flow pr-review.

Decision needed: Approve the review of change
Do the review and the checks show that change is acceptable against main?

Evidence:
  files: greet.mjs
  review:
    summary: The candidate adds a default value to the name that greet() takes. ...
    findings:
      - severity: remark
        file: greet.mjs
        line: 1
        text: The new default is not covered by a test. ...
  checks:
    isolated: false
    results:
      - name: test
        run: node check.mjs
        exitCode: 0
        timedOut: false
        output: ok

Changes:
  ...
  -export function greet(name) {
  +export function greet(name = "world") {

Risks: none listed.

Recommendation: approve. The review reports no faults and 1 remark, and every required check passed.

Options:
  approve: The run ends as approved for this candidate. A later change to the candidate needs a new review.
    + Every required check passed: test.
    + The reviewer found nothing that must be corrected.
    - One reviewer has read the changes, and that judgment can be wrong.
  reject: The run ends as rejected.
    + The remarks can be followed before the candidate is integrated.
    - The work waits for a new candidate, which needs a run of its own.

Answer with: automa answer f6542f5c-79ed-4cfc-9740-d1d7179c61a0 --option <approve|reject> --reason "<why>"

$ automa answer --option approve --reason "The change does what it says."
Recorded the answer "approve" by Ada Lovelace. The name is declared and not verified.
The run ended as approved.
Commit .automa/runs/f6542f5c-79ed-4cfc-9740-d1d7179c61a0.jsonl on the branch the work is integrated into, so the integration check can read it.

$ git add .automa/runs && git commit -m "Record the run"
$ automa check --base main
Accepted by run f6542f5c-79ed-4cfc-9740-d1d7179c61a0, recorded in .automa/runs/f6542f5c-79ed-4cfc-9740-d1d7179c61a0.jsonl.
The candidate may be integrated.
```

This sequence was run on December 24 and 25, 2026 with OpenCode and GLM 5.3 as the reviewer. The evidence is shortened here.

## Automa reviews its own changes

The Automa repository has its own policy and workers file. The policy requires `npm ci` and `npm run check`. It approves a change by itself when the reviewer reports no fault and both checks pass. It asks a person when there is a fault, or when the change touches the policy, `package.json`, `package-lock.json`, `tsconfig.json` or a CI workflow. A change to a test does not ask a person, because nearly every change has one, so a weakened test is found only if the reviewer sees it. Changes go directly to `main` while Automa is in draft, so there is no pull request to comment on, and the approval stays on the computer that ran the flow. Commit a change, then review it against what is already pushed:

```sh
node src/cli.ts start pr-review --candidate main --base origin/main
```

## Automa changes itself through the change flow

The repository also has a policy for the change flow, `.automa/policies/change.json`, and names four workers in `.automa/workers.json`. The policy asks for two reviews: a plan review by the role `reviewer`, Claude Code with Opus 5.6, and a code review by the role `code-reviewer`, OpenCode with `openrouter/deepseek/deepseek-v4.1-flash-1214`. The planner is Claude Code with Opus 5.6 and the implementer Claude Code with Sonnet 5.6, so no review is made by the worker that did the work. Whoever starts the flow here needs both harnesses, and OpenCode with access to that model. A person approves each plan, and the policy accepts a result without a risk. Unlike the PR review flow, the change flow lists it as a risk when a change alters or removes a test the base already had, so a person is then asked; a test the change adds is no risk. The flows of Automa under `src/flows/` count as its setup, so a change to one has to say so in its plan and is accepted by a person.

The policy also turns [controlled faults](change-flow.md#controlled-faults) on. `node scripts/test.ts --one` runs the one test that `AUTOMA_TEST_FILE` and `AUTOMA_TEST_NAME` name. Faults are made in `src/`, except in the files the policy lists under `except`: `src/cli.ts`, `src/commands.ts`, `src/adapters/` and the files of `src/runtime/` that remove files, stop processes, call Git or drive these, and `suggestions.ts`, which finds the suggestions in a log. These runs are not isolated, so a new test that runs only changed code in those files is not decided, and a person is asked. The request lists all such tests as one risk that names the files. A new file under `src/` is given faults at once, unless it is in `src/adapters/`, so one in which a fault could do harm has to be excepted before the change that adds it. A test that still survives when no failed round is left does not stop the run: a person is asked, with one risk for each such test. A test the base had that names at least one accepted criterion is not sent back when it survives and the plan changes none of the criteria it names: it is not decided, and a person is asked about it too ([what a test is about](change-flow.md#what-a-test-is-about)).

```sh
node src/cli.ts start change --request "<what is wanted>" --base main
```

## What each command does

| Command | What happens |
|---|---|
| `start` | Starts a run of a flow and takes steps until the run ends or waits. The options are what the run is about; the flow defines them. For `pr-review`: `--candidate` and `--base`. For `inbox`: `--item` and `--base` ([deciding an item](#deciding-an-item)). For `intake`: `--kind`, `--text`, and optionally `--repeats` and `--by` ([the inbox](#the-inbox)). For `place`: `--item`, `--base`, and `--milestone` with an optional `--before` ([the order of the work](#the-order-of-the-work)). For `change`: `--base`, the branch it is integrated into, and `--request`, the change that is wanted in your own words, `--item`, the name of an item that was taken up ([a change for an item](#a-change-for-an-item)), or both. |
| `runs` | Lists the runs in `.automa/runs/` of the working tree: the identifier, the flow, the state, what a waiting run waits for or [which run superseded it](#superseded-reviews), and what the harnesses reported that its tasks cost, when any did. When some of the tasks reported no cost, the line says how many the sum covers. For a run that has not ended and waits for no decision, it shows when the last event was recorded. The log does not tell whether a process is working on that run or was interrupted |
| `show` | Prints the decision request a run waits on: the question, the evidence, the changes, the risks, the recommendation, and the options with what speaks for (`+`) and against (`-`) each. Of the changes it prints the first 200 lines and the command that shows them all. Characters that could hide or reorder text in a terminal are printed as codes, such as `<U+001B>`. The evidence is written as indented lines, one field on each, whatever the flow put there. Text of more than twelve lines, such as the output of a check, is shortened in the middle; the log has all that was recorded |
| `answer` | Records a person's answer and goes on. The name is `--by`, or the `user.name` of Git, or `unknown` when there is neither. It is recorded as declared, with where it came from, and the command says that it is not verified; no option records a verified person. The runtime refuses an option the request does not have, an answer from a person where the policy names none, and any answer of this command where the policy [requires a verified person](kernel.md#a-control-point). The printed request then says so and does not show the command |
| `resume` | Takes up a run that was interrupted or stopped with a fault. A worker that writes [goes on from its unfinished work](change-flow.md#unfinished-work) |
| `inbox` | Lists [what waits for a decision](#the-inbox) on whether it becomes work, oldest first. With `--decided`, lists what was taken up or dropped, by whom and why, and the changes started for what was taken up |
| `milestones` | Shows [the milestones](#the-order-of-the-work) of the branch `--base` names, with their items and state, then what is taken up without a milestone |
| `next` | Names [the item that comes next](#what-comes-next) by the milestones of `--base`, with the command that starts its change |
| `check` | Runs [the integration check](integration-check.md). Run it with [the Automa of the base](integration-check.md#which-automa-runs-the-check) |

A fault, such as a role without a worker or a workers file that is not valid, stops the command and leaves the run in its state. Nothing is recorded for that step, and `resume` takes the run up when the fault is gone. A harness that is not installed or a model that cannot be reached is not such a fault: the task has failed, which is recorded and counts against the attempts or rounds the policy allows.

## Superseded reviews

When a review reports faults and a corrected candidate is reviewed in a new run, the old run would wait forever. Once the new run is decided, `automa runs` shows the old one as superseded and names the run that decided it:

```text
f6542f5c-79ed-4cfc-9740-d1d7179c61a0  pr-review  "deciding"  superseded by the run 9b0c2a47-5d1e-4f0a-8c3b-2e6a71d4f913
```

`show`, `answer` and `resume` leave a superseded run out when no run is named. It can still be named, shown and answered. [The list of runs](specs/runs.md) states the behavior.

A PR review that waits for a decision is superseded when another PR review meets all of this:

- It was started after the waiting one, or in the same millisecond.
- It ended as approved or rejected through a recorded answer, from a person, an agent or the policy. A rejection counts as a decision too. A run that stopped, that failed a check before anyone decided or that is still open decides nothing.
- It covered the old candidate: the old candidate commit, and every commit the old run was asked about, are its candidate or among the commits it recorded.

When several runs qualify, the one that was decided first is named. The names given as candidate are not compared, because a name such as `HEAD` stands for different work each time. So a correction made by amending or rebasing gives new commits, and the old run stays waiting. Runs of the change flow and the inbox flow are never shown as superseded.

This is computed from the logs in the working tree each time. Nothing is recorded, and no answer is made up for the old run. A log that cannot be read, such as one of an earlier version of the flow, supersedes nothing.

## What is not there yet

- **An answer from a judge agent.** `answer` records a person.
- **A command that writes a first policy and workers file.**

## The inbox

The inbox is one list of everything that waits for a decision on whether it becomes work. It is computed from the logs in `.automa/runs/`, and no second record is kept. [The inbox](specs/inbox.md) states the behavior.

A person or a program puts in an idea, a task, an issue or a learning with [the intake flow](flows/intake.md). It asks no judge and needs no policy and no worker:

```text
$ automa start intake --kind idea --text "Export a whole year at once."
Started run 7d0e41b2-... of the flow intake.
The run ended as recorded.
It is in the inbox as 7d0e41b2:1.1.
Commit .automa/runs/7d0e41b2-....jsonl so the item is kept with the repository.
```

`--reference` says where the item came from, such as the address of an issue or the key of a ticket:

```text
$ automa start intake --kind issue --text "The export of a year fails." --reference https://example.org/issues/12
```

It is a text on one line, and the log holds it as it was given. An empty one, or one with a line break, is refused. The runtime does not look it up, does not check that it is an address and asks no provider, so one that leads nowhere is accepted. Two items with the same reference are not one group: only `--repeats` makes them one. The lists and the request about the item or its place show it with its item, on a line of its own after a line that says what it is.

`--by` says who puts it in, and is the `user.name` of Git when it is left out. `--repeats` names one or more earlier items that say the same, with spaces or commas between them. An item that names items of two groups joins the two. An item of any kind can be named, a suggestion too.

Other items come in by themselves:

- **Remarks and faults**, when a change run is integrated: the remarks in the request on which the result was last accepted, and the faults it was accepted with. A fault that was corrected does not come in. A review of the change flow is given the items, open and decided, and a finding can name those it repeats.
- **Suggestions**, every one in the logs ([suggestions](#suggestions)).

Items that repeat each other are one group. It is listed once, under the name of its earliest item, with every item of it, oldest first, and decided as one. Each later item follows after the word `Also`, with its name, kind, text and origin. A group that was made very often is long in the list; a reviewer is given the text of its earliest item only. A name is the start of the item's run, the number of the event in its log, and its place in that event.

**The order of items.** An item comes after every item it repeats, also when the logs give it the same time or an earlier one, as after a clock was set back. Otherwise the order is that of the times, then of the names of the runs, then of the places in a log. Groups are listed by the time of their earliest item. Where items name each other in a circle, the times decide. In the same way, an answer that the judge of another answer was shown is the earlier of the two, which settles who put a group off last.

```text
$ automa inbox
de891fd8:3.1  suggestion  Give the reviewer the full output of the checks
  > The check output in the inputs is cut off at the front, so the earliest test names are missing.
  From the reviewer of a pr-review run, 2026-12-26, in the run de891fd8-....
  Made 2 times, last 2026-12-27.
  Also 5b21c09a:3.1  suggestion  Show the whole output of the checks
  > I could not see which tests ran.
  From the reviewer of a pr-review run, 2026-12-27, in the run 5b21c09a-....
  Not decided. Ask a judge with: automa start inbox --item de891fd8:3.1 --base <branch>

7d0e41b2:1.1  idea
  > Export a whole year at once.
  Put in by Ada, 2026-12-31, in the run 7d0e41b2-....
  Put off by Ada, 2026-12-31, with the reason:
  > After the release.
  Not decided. Ask a judge with: automa start inbox --item 7d0e41b2:1.1 --base <branch>
```

A group that waits for a judge says so, with the run and the command that answers it. A group whose run stopped before its question was published ([publishing](#deciding-an-item)) is shown with that run and `automa resume`, which takes it up. Where a person who answers has to be verified, which `automa answer` cannot do, it says that and names the command that shows the request instead. Every line of what another wrote has `>` in front of it. `automa inbox --decided` lists the groups that were taken up or dropped, with every item, how often each was made, who decided and why. Under a group that was taken up it shows each change run started for any of its items, oldest first, and whether it was integrated, ended without being integrated or has not ended. Without such a run it shows the command that starts one ([a change for an item](#a-change-for-an-item)).

An item is seen only when its log is in the working tree, so one whose log is on another branch is not listed.

**Older runs are not brought in.** Remarks and faults come in only from runs of version 17 of the change flow or later. A project that wants older ones writes a small program that reads the logs it chooses and calls `automa start intake` for each remark, with the run and the file in the text. Suggestions of older runs are listed, and [the answers of the earlier suggestion flow](specs/inbox.md) still count.

### Deciding an item

A judge decides an item, with those that say the same, in [the inbox flow](flows/inbox.md). The judge takes it up, drops it or puts it off:

```text
$ automa start inbox --item de891fd8:3.1 --base main
Started run 4c1f0a52-... of the flow inbox.

Decision needed: Decide the suggestion: Give the reviewer the full output of the checks
Should this become work? It was made 2 times, in 2 runs, and whoever made these items said that they repeat each other.

de891fd8:3.1  suggestion, from the reviewer of a pr-review run, in the run de891fd8-..., 2026-12-26: Give the reviewer the full output of the checks
> The check output in the inputs is cut off at the front, so the earliest test names are missing.
...
Recommendation: none. The runtime has nothing to recommend from.
...
$ automa answer 4c1f --option take-up --reason "A reviewer should see which tests ran."
Recorded the answer "take-up" by Ada. The name is declared and not verified.
The run ended as taken-up.
Commit .automa/runs/4c1f0a52-....jsonl so the decision is kept with the repository.
```

- **The policy of the inbox says who may decide.** It is `.automa/policies/inbox.json`, read from the base that `--base` names, and described by [inbox-policy.schema.json](formats/inbox-policy.schema.json). Without a valid one there the run stops with a fault. A policy can name a person, an agent or both, and never decides by itself. `automa answer` records a person, and there is no command yet that records the answer of a judge agent. With `"person": "verified"` a person who decides has to be verified, and an answer of `automa answer` is refused. An agent the policy names still decides, so leave `agent` out of `judges` when only verified people shall decide. The same holds for the policy of the place flow.

  ```json
  { "format": 1, "judges": ["person"] }
  ```

- **The policy can name a host** with `"host": "local"`, the only value now. The question about an item, which is the decision request with the name of its run, is then published before a judge is asked. The answer is published for each different [reference](#the-inbox) of the group, with the choice, the reason, who decided and the names of the items that came from there. An item without a reference gets no answer. `local` keeps each publication as a file in `automa/publications/` in the repository's Git directory. The terminal shows the same as without a host. Left out, nothing is published. An older Automa refuses a policy that has the setting ([publishing to a host](specs/publishing.md)).
- **A publication that fails stops the run with a fault,** and `automa resume` takes it up. Before the question is published no judge is asked and an answer is refused. An answer that could not be published is recorded already and counts.

- **The request holds every item of the group in full**, however long, each with where it came from and its reference when it has one, and every earlier answer about one of them. It does not name the workers. A judge can so see when two items were put together that do not say the same.
- **The runtime recommends nothing**, because it cannot tell what is worth doing.
- **The answer is recorded with what the judge saw and the reason**, as every decision is. A project can later try a judge agent against these answers before it lets one decide ([the goal of a judge agent taking over a control point](goals/a-judge-agent-can-take-over-a-control-point.md)).
- **A group that was put off stays open** and a judge can be asked again. A group that was taken up or dropped, that a run waits to decide, or whose question a run has still to publish, is not asked about: a second run ends as stopped and says which run holds the decision.
- **A decision covers what the judge was given and what repeats it.** A later item that only repeats what was decided is counted, and nobody is asked again. When an item joins a decided group with one that no judge has seen, the whole group is open again, so a worker that names two items cannot close one unseen. The same holds when an item joins two groups that were each decided on their own, also when both were dropped: neither answer covers the whole group, so it is open again.
- **Two branches can decide the same group each.** When they are merged, the earliest take up or drop that covers the whole group counts, and the list of what was decided shows one that went the other way. A log that cannot be read may hide a decision, so the request lists it as a risk.
- **Taking up changes nothing by itself.** Doing the work is a change of its own, which a person starts.
- **A decision cannot be changed.** An item that was decided by mistake is put in again without naming the old one.

The exit code of `answer` is 0 for take up and 1 for drop and put off.

### A change for an item

A change is started for an item that was taken up by naming it, or any item of its group:

```sh
automa start change --item de891fd8:3.1 --base main
automa start change --item de891fd8:3.1 --base main --request "<how much of it is wanted>"
```

Without `--request`, the text of the named item is the request. The run records every item of the group, with why the judge took it up, and gives them to the planner and to the judges of the plan and of the result. The [reference](#the-inbox) of an item is recorded with it and given to them as a field of that item under `items`; the runtime puts it neither in the objective of a task nor in the request. When no log holds the name, or the group was dropped or is open, the run ends as stopped and says why, before any task and without a branch. Several changes can be started for one group, because a change can be stopped, rejected or cover only a part.

**Not built:**

- An item is not closed when its change is integrated. The list only shows that it was.
- One change for several groups.
- Priorities beside [the order of the work](#the-order-of-the-work), and starting the next change by itself.
- Linking changes that were started without an item.
- Seeing an item, a decision or a run whose log is only on another branch.
- The integration check does not hold the recorded items to the logs they came from, because those logs need not be in the candidate.

## The order of the work

The inbox decides whether something becomes work. A place decides when. The owner states [the milestones](formats/milestones.md), a judge gives each item that was taken up its place in one of them, and the runtime computes the rest. [Milestones and the next work](specs/milestones.md) states the behavior.

### Placing an item

```sh
automa start place --item de891fd8:3.1 --milestone first-export --base main
automa start place --item de891fd8:3.1 --milestone first-export --before 7d0e41b2:1.1 --base main
automa start place --item de891fd8:3.1 --base main
```

The first proposes the item as the last of the milestone, the second puts it before another, and the third takes it out of its milestone. The judge places it or leaves it as it is, in [the place flow](flows/place.md), and answers with `automa answer --option <place|leave> --reason "<why>"`. The judge who takes an item up can place it straight afterwards: the output of the take up shows the command.

- **The policy is `.automa/policies/place.json`**, read from the base and described by [place-policy.schema.json](formats/place-policy.schema.json). It names who may decide, as the policy of the inbox does, and never decides by itself.
- **The latest answer counts**, unlike in the inbox, because an order has to be able to change.
- **A place holds for the whole group.** While a group is open again it is not listed under a milestone, and it has its place back when it is taken up. When two placed groups become one, the joined group stands where the place decided last put it. A group that was taken out of its milestone takes no place from the one it is joined with.
- **A place that cannot be given ends the run as stopped**, before any judge is asked, and the run says why.

The exit code of `answer` is 0 for place and 1 for leave.

### The milestones

`automa milestones --base main` shows each milestone in order, with its outcome, its goal, how many of its items are integrated, under way and without a change, and each item with its state. After them comes what was taken up and has no milestone, with the command that proposes a place. It only reads.

An item is **under way** when a change started for it has not ended, **integrated** when one of its changes was integrated, and otherwise **without a change**. A run that follows an earlier version of the change flow cannot go on, so it counts as stopped.

### What comes next

`automa next --base main` names one item and prints the command that starts its change. It goes through the milestones in the order of the document, and the items of each in their decided order:

- An item with an integrated change or one under way is passed over. An earlier milestone does not have to be finished first.
- An item whose change was **stopped** keeps its turn and is named again, with the run and the reason.
- An item whose change was **rejected** is passed over until a judge places it again, also in the place it had. A rejection the judge was shown when the item was last placed is before that place, whatever times the logs give. Any other rejection is after it when its time is the same or later.
- An item without a milestone is never named.

When there is no item to name, the command says so, counts the items without a milestone and ends with 1.

## Suggestions

A reviewer answers one more question with every review: what would have made the review go better? The planner and the implementer of the change flow are asked the same about their work. The answer is about the process, such as an input the reviewer missed or work that was wasted, and it does not count against the candidate. A policy approves as before, and a judge who is asked sees the suggestions with the review. [Suggestions](specs/suggestions.md) states the behavior.

A suggestion is an item of [the inbox](#the-inbox) like any other. It is listed there with its title, and a judge [decides it](#deciding-an-item). The worker that makes a suggestion is given the groups that hold one, decided ones too, and says which of them a new one repeats. A review of the change flow is not given those of its own run ([the reviews](change-flow.md#the-reviews)). The list a worker is given grows with the runs; nothing shortens it yet. Nothing waits for a number of suggestions. A judge can decide after the first, and how often a suggestion came is an argument the judge is given.

Good and poor suggestions are kept alike. In the lists of the inbox and in the request of the inbox flow, what a worker or a judge wrote has `>` in front of every line, so none of it can pass for a line that the runtime wrote. The review that a request of the PR review flow shows as evidence is not marked this way.
