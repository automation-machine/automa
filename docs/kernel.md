# How the kernel runs a flow

The kernel is the smallest part of the runtime: it keeps the log of a run, decides from the flow which step is allowed next, hands a worker the task of that step and records what came back. Around it, the runtime has the code that works in a repository: recording the candidate and running the checks. This document describes both as they are built so far. [The kernel and its first trial](kernel-trial.md#choices-that-are-still-open) lists the choices that are still open.

## One step

```mermaid
flowchart TB
  S["Runtime: rebuilds the state from the log"] --> E["Runtime: reads the effect the state asks for"]
  E -- "a decision the policy may not take" --> Q(["waits for a judge"])
  E -- "a decision the policy may take" --> R
  E -- "work for the runtime" --> P["Runtime: performs it, such as running the checks"]
  P --> R
  E -- "a task" --> W["Worker: performs the task and returns a result"]
  W --> V["Runtime: validates the result against the event the task named"]
  V -- "valid" --> R["Runtime: records the event and takes the transition"]
  V -- "not valid, or the worker failed" --> F["Runtime: records task.failed and takes the transition"]
  R --> E
  F --> E
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  class S,E,P,V,R,F runtime
  class W worker
```

The loop ends when the flow reaches a final state. The diagram of a flow, such as [the PR review flow](flows/pr-review.md), is generated from its statechart, so the two always agree. One diagram holds at most nine steps. A flow with more names its parts, and its page shows how a run moves between the parts and then each part by itself, as [the change flow](flows/change.md) does. A flow with more than nine steps and no parts cannot be drawn, so `npm run docs` and the tests fail until it has them. A part has its title and at most 40 characters in its box, and a flow has at most nine parts. Each line of a diagram has a number and a label of at most 20 characters for every transition it stands for, and a table under the diagram gives the condition in full. A transition whose condition is longer names a shorter label in its `meta`, and cannot be drawn without one. A step is drawn in the same way: its box has its name and at most 40 characters of what it does, from its description or from a label in its `meta`, and a table has the description in full.

## A flow

A flow is a TypeScript file that gives the kernel three things: an XState statechart, a definition of what a run is about, and one definition of each event the flow accepts. `src/flows/pr-review.ts` is the first.

- **The statechart** has an identifier and a version. A run records both when it starts and is replayed only against the same ones.
- **The input definition** describes what a run is about, such as the names of a candidate and its base. A run is not started on an input that is not valid.
- **An event definition** describes the fields an event has beside its `type`. The kernel validates every event against its definition before it records it, and again in a replay. An event the flow does not define is refused.

A definition is any validator that follows [Standard Schema](https://standardschema.dev), so the kernel depends on no schema library ([DR-0013: The kernel validates events through Standard Schema](decisions/DR-0013-the-kernel-validates-events-through-standard-schema.md)). The same definition gives the TypeScript type of the event, its validation and, where the library supports it, its JSON Schema.

## Effects

A state asks the runtime for work through an effect: an entry action with a name and parameters. The statechart's transition function returns effects as data, and the runner performs them. A state asks for at most one effect.

A flow starts nothing itself. A statechart that uses XState's own actors, delays or messages is refused, because the runtime would not control them and a replay could not compare them.

| Effect | Who performs it | What happens |
|---|---|---|
| `task` | A worker | The runner hands the task to the worker that takes its role, and records the result |
| `decision` | A judge | The run waits at a control point until a judge answers the decision request, or the policy answers it |
| `candidate` | The runtime | Records the commits that the names of the candidate and the base stand for, the files the candidate changes, and the policy of the base |
| `checks` | The runtime | Runs the required checks on the candidate and records the evidence |
| `publish` | The runtime | Publishes an approval to the host the policy names, once |
| `question` | The runtime | Publishes the question a run is about to ask a judge to the host the policy names for it, once ([publishing to a host](specs/publishing.md)) |
| `answers` | The runtime | Publishes the answer to a proposal for each place the items of the inbox came from, to the host the policy names, once |
| `candidatePublication` | The runtime | Publishes the candidate that goes on to be decided to the host the policy names for it, once |
| `outcomePublication` | The runtime | Publishes how the run ended to the host the policy names for it, once |
| `intake` | The runtime | Records an item that a person or a program puts into [the inbox](commands.md#the-inbox), after checking its kind, its text and the items it says it repeats, with the reference to where it came from when one is given, which is not looked up |
| `policy` | The runtime | Records the policy of a flow that has a base and no candidate, as the base holds it |
| `item` | The runtime | Reads an item of the inbox and those that say the same from the logs of the repository, for a judge to decide |
| `place` | The runtime | Reads the item a place is proposed for, the milestones of the base and the order as it stands, and records them for a judge, or why no judge is asked |
| `taken` | The runtime | Reads the group of the item a change is started for from the logs, and records its items, or why no change is started |
| `base`, `plan`, `spec`, `verify`, `integrate`, `discard` | The runtime | The runtime's own steps of [the change flow](flows/change.md): recording the base, checking a plan, writing the approved criteria, verifying the work, integrating the accepted result, and removing the branch of a change that is given up |

The kernel knows `task` and `decision`. The other effects are performed by trusted code of the runtime that the runner is given, and each returns one event. More effects are added the same way.

A state that asks for nothing waits for an event from outside.

## A task

| Field | Meaning |
|---|---|
| `role` | Who the task is for, such as `reviewer`. Configuration maps a role to a worker |
| `objective` | What the worker is to achieve |
| `inputs` | What the worker works from |
| `checkOutputs` | For a review, the full output of each check, apart from the inputs. A worker that reads through a harness gets each as [a file](adapters.md#the-output-of-the-checks) |
| `permissions` | What the worker may do: `read`, or `read` and `write` |
| `binding` | The inputs the result is about, such as the candidate. The runtime writes them on the result |
| `timeoutMs` | How long the worker may take, counted while the computer is awake. When the time is up, the runtime tells the worker to stop and records a failed task |
| `result` | The event that a valid result becomes |
| `runtimeFields` | Fields of the result that the runtime states itself, from what it gave the worker |

With the result, the runtime records who performed the task, which models the worker's harness reported for it, or that it reported none, and, when the harness reported it, what the task used: the cost and the tokens.

The worker also receives `form`: the JSON Schema its result must have. It is the definition of that event without the fields of `binding` and of `runtimeFields`, which the runtime fills in. A worker gets a copy of the task, so it cannot change what the runtime holds.

## A result

A result is data. The runner makes it an event only when it is valid:

- The task names the event. A worker cannot choose another by returning a `type`.
- A result that is not valid by the event's definition is recorded as `task.failed` with reason `invalid-result` and what was wrong.
- The runtime writes the task's `binding` on the result, so a worker does not repeat it. A result that states another value was produced from something else. It is recorded as `task.failed` with reason `other-input`, and a review of another revision is rejected this way, however well formed it is.
- An answer that the runtime's own checks refuse, such as one that names an item the task did not list, is `invalid-result` too. A result that states a field of `runtimeFields` is not valid.
- A worker that fails, or does not answer in time, is recorded as `task.failed` with reason `worker-failed`.
- The runtime names the worker on the result: its name, its harness and its model. A worker cannot name another. It also records the models the harness reported, as [`reportedModels`](formats/run-log.md#the-models-a-harness-reported), and an answer that states them is not valid.

The flow decides what a failure leads to. It counts failures in its own state and moves to a final state when the attempts the policy allows are used up, so the limit is visible in the statechart and in the log.

A role without a worker, a task that is not valid, an event definition without a field for what its task is bound to, and an effect the runtime cannot perform are faults in the flow or the configuration. The runner stops with an error and records nothing. When the event definition gives a JSON Schema, a missing field is found before a worker is asked. A flow can ask before any task whether a worker takes each role it needs, as [the change flow](change-flow.md) does.

A worker is also told which run its task belongs to. A task can say that the worker is not to be told of the suggestions made in that run. A task can also say, with `openItems`, that the worker is given the items of the inbox other than suggestions, open and decided, so that a finding can name those it repeats. The code around the harness then states, under the runtime field `repeated`, the name, kind and text of each item the findings named.

## The candidate

A run is given names, such as a branch and the branch it is compared with. Its first step records the commits those names stand for. Every later step refers to the commits, so a branch that moves during the run does not change what was reviewed and tested. The trial takes a candidate from a commit only.

The step also records the candidate's content: an identifier of its files without the logs of runs. Two commits that differ only in their logs have the same content. An approval is bound to the content, so committing the log of a run does not void the approval the log records. The files a candidate changes are listed without the logs for the same reason.

## Checks and evidence

The runtime runs the required checks itself ([DR-0021: A check is a command line in a checkout of the candidate](decisions/DR-0021-a-check-is-a-command-line-in-a-checkout-of-the-candidate.md)). It checks the candidate's commit out in a directory of its own, with the history, and has the shell run each command line there. The result says nothing about files a worker left uncommitted, and the repository's working tree and index are not touched.

The checks run in the order the policy gives, so a project installs its dependencies with the first one. A check after one that failed is not run. The time limit of a check counts only while the computer is awake, like that of a worker.

**A check is not given the environment of the runtime**, which can hold the key of a model or the token of a provider. It is given the common variables, and those the policy of the flow names under `environment`, each with the value the runtime has ([the environment of the checks](specs/check-environment.md), [DR-0035: A policy names what a check may see](decisions/DR-0035-a-policy-names-what-a-check-may-see.md)). The common variables are `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TZ`, `LANG`, `LANGUAGE`, every name that begins with `LC_`, `TMPDIR`, `TEMP`, `TMP`, and those Windows needs, such as `SYSTEMROOT` and `APPDATA`; the spec lists them all. On Windows a name matches whatever its case is. A named variable that the runtime does not have is left out. The commands that prepare the checkout and run a test for the controlled faults are given the same, and the variables the runtime sets for them, which win.

```json
"environment": ["CI", "DATABASE_URL"]
```

The setting holds names and never values, because a policy is committed and recorded in the log. It does not isolate a check: the check runs as the same user as the runtime. On Linux, hostile code can read the environment of the runtime's process through `/proc`, and on every system it can read login files below the home directory.

In the PR review flow, the checks run before the review. The reviewer gets their results, and no agent is asked about a candidate that fails them.

The evidence is the event the checks return. It names the commit, and for each check the command line, the exit code as the command returned it, whether it ran out of time, and the end of its output: the last 4000 characters. Beside these results it holds, under `outputs`, everything each check wrote to its standard output and its standard error. The list follows the results in their order, one output for each result, so the third output belongs to the third result also when two checks have the same name; an event where the two lists differ in length is refused. Of an output above 1,000,000 characters the beginning and the end are kept, together that many, with a line between them that says how many characters were left out ([the output of the checks](specs/checks.md)).

**What a check prints becomes part of the repository.** The log is committed with the branch, so a secret that a check prints anywhere in its recorded output is committed with it, and the logs grow with what the checks write. Keep secrets out of what a check prints.

In the change flow, one check can name a report of its tests. The runtime then reads that report itself, and the event also holds under `evidence` which check it was, what is wrong with the report when it cannot be read, and the tests that name each acceptance criterion with their outcomes. Such a check has passed only when it ended with 0 and the report shows every criterion; the recorded exit code stays what the command returned ([evidence from the tests](change-flow.md#evidence-from-the-tests)).

A check that fails, does not finish in time or was not run has not passed. What a worker says about a result is not evidence: a flow moves on only from the runtime's own event.

The evidence also says whether the commands were isolated from the rest of the machine. They are not yet, and the record says so.

Evidence is kept in the log, so there is one record of a run and a replay reads the same evidence the run acted on.

## The policy

A project chooses the settings of a flow in a policy: a JSON file in the repository ([DR-0015: A policy is a JSON file read from the base](decisions/DR-0015-a-policy-is-a-json-file-read-from-the-base.md)). The runtime reads it from the base commit when it records the candidate, and the content goes into the log. The required checks, the limit on attempts and who may judge all come from there.

A candidate that changes the policy is judged by the policy of the base, and the decision request lists the change as a risk.

## A control point

A control point is a state that asks for a decision. Its decision request is what a judge decides from:

| Field | Meaning |
|---|---|
| `point` | The control point of the flow, such as `approval` |
| `title`, `question` | What is asked, for a reader who knows no identifier |
| `options` | The choices, each with what follows from it, what speaks for it (`for`) and what speaks against it (`against`). A request with an option that lacks either is refused |
| `evidence` | What the run established: for a review, the commits with their titles, the files, the review, the results of the checks with the end of each output, and the policy that was followed. The request names the exact commits, and the runtime reads the changes from Git for whoever decides |
| `risks` | What could be wrong with trusting the evidence, such as a fault the reviewer reports or a candidate that changes the test basis. A remark of the reviewer is evidence and not a risk |
| `recommendation` | One of the options, with the reason, or nothing when the runtime has nothing to recommend from |
| `binding` | What the answer is bound to: the content of the candidate and the policy |
| `mode`, `judges` | From the policy: whether a judge is asked, and who may answer |
| `person` | `verified` when the policy requires that a person who answers was verified. Otherwise the field is left out |

The request is not stored on its own. It is what the current state asks for, so it is rebuilt from the log, and a list of pending requests is the list of runs that wait at a control point.

**The answer is an event that holds the request it answers**, the chosen option, who answered and through what, and the reason. One line of the log therefore shows what a judge saw and what the judge chose. The runtime refuses an answer when:

- its request is not the one the current state asks with, so an answer for an earlier candidate cannot be given again,
- the option is not one of the request's,
- the kind of judge is not one the policy names,
- the request takes only a verified person and the answer of a person is declared, or
- it has no reason.

**The answer of a person says how the person was recognized**, in `by.recognized`. It is `declared`, when nobody checked the name, with where the name came from: Git, `--by` or nowhere. Or it is `verified`, with who verified the person, the right they had there and where the answer is. `automa answer` always records `declared`. Only code around the runtime that has checked a person hands over a verified answer, and Automa has none yet. An answer without the field counts as declared, which is what logs from before the record hold.

**A control point can require a verified person** with `person` set to `verified` in its policy; left out, it is `declared`. The control points are the plan and the acceptance of the change flow, the approval of the PR review flow, and the judges of the inbox and place flows. The runtime refuses a declared answer there when it is recorded and when a log is replayed. The requirement is about persons: an agent the policy names, and the policy in `auto` mode, decide as they would without it. A project that wants only verified people leaves `agent` out of `judges` and uses `ask`.

**Until something can verify a person, nobody can answer as one where this is required.** A run that asks a person there waits, and the printed request says why. A project that requires it at either control point of the change flow, the plan or the acceptance, cannot change its policy back through that flow: such a change is one to the setup, which only a person may answer at that point. It has to edit the file directly on the branch it integrates into.

**The policy answers only in `auto` mode, and only a request that lists no risk.** It takes the recommendation and is recorded like any other judge, as the kind `policy`. A request with a risk waits for a judge in either mode, and so does a request without a recommendation.

**A question is published when a judge is going to be asked,** under a policy that names a host for it: before the run waits, and not when the policy answers by itself. The runner and the flows use one rule for this. Each time a judge is to be asked, such as about a new plan or a new result, is a step of its own with a key of its own.

**A candidate and how a run ended are published** by the change and PR review flows, under a policy that names a host for each. The candidate is published when it goes on to be decided, before the question, also when the policy answers by itself. The ending is the last step before the final state, after the work was integrated or its branch removed.

**An approval is confirmed before it counts.** After an approval, the flow records the candidate again. If the content of the candidate or the policy is no longer what the judge approved, the approval does not apply: the run goes back to the checks and the review with the new candidate, and the log keeps the earlier answer with the request it was given for.

## A run

The state of a run is what its log replays to. The only way to change it is to record an event, and an event is recorded only when it is valid and the current state allows it; otherwise it is refused and nothing is written.

## Taking up an interrupted run

A run can stop at any moment. It is taken up by replaying its log, and the runtime then performs again what the state it stopped in asks for.

- **Work inside the repository is done again.** A review is asked for again and the checks are run again; neither changes anything.
- **A worker that writes goes on from its unfinished work.** It is given the task again, with the files the interrupted attempt left, in a new directory ([unfinished work](change-flow.md#unfinished-work)).
- **A control point still waits.** The decision request is rebuilt from the log and is the same as before.
- **An action at the host is not repeated.** Every step of every run has a key, made from the identifier of the run and the place of the step in its log. A step that publishes several answers makes a key for each from the key of the step. Before the runtime publishes, it asks the host for that key. If the host already holds the publication, from an attempt that stopped before it was recorded, the runtime records it as found and publishes nothing ([DR-0016: An action outside the repository has a key the host is asked for](decisions/DR-0016-an-action-outside-the-repository-has-a-key-the-host-is-asked-for.md)).
- **A failure of the host is a fault.** The run stops with the error and stays in its state, and it publishes when it is taken up. While a question is not published no judge is asked, and while a candidate is not published nothing is decided. An answer that could not be published is recorded already, so the decision counts. A run whose ending could not be published has not ended, although work it integrated stays integrated.

A log has one writer. A writer appends only when the file is as it left it, so a second process that writes to the same run is stopped with an error and records nothing.

The tests use a simulated host that keeps publications in memory and can fail before or after it has stored one.

[The format of a run's log](formats/run-log.md) describes the file.

## Where the log is kept

The log of a run is the file `.automa/runs/<run>.jsonl` in the repository, on the branch the run is about ([DR-0017: A run's log is kept on the branch it is about](decisions/DR-0017-a-runs-log-is-kept-on-the-branch-it-is-about.md)). It is committed like any other file, follows the branch to the host, and stays in the history when the change is integrated. The directory holds nothing but logs, and it is not part of any candidate.

## The integration check

Locally, the runtime gives order and a record. It cannot stop a worker that commits and pushes without it. The refusal is enforced where work is integrated, by a check that reads the logs of runs ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)). [The integration check](integration-check.md) describes the command and how a project uses it.

The check is given the names of the candidate and the base. It reads every log that the candidate's commit holds, and passes over the log of a flow that accepts no candidate, such as a decision about an item, and of the suggestion flow, which Automa no longer has. The candidate may be integrated when one of the others passes all of this:

| What is checked | What it catches |
|---|---|
| The log replays against the flow | A step that was removed or reordered, an event that is not valid, an answer that was changed, a judge the policy does not name, a log of another version of the flow |
| The run ended in the flow's accepted state | A run that still waits, or that ended as rejected or stopped |
| The run was accepted for the content that is integrated | A candidate that changed after the approval |
| The run followed the policy that the base holds now | A run that a worker made against a base of its own with a looser policy, and a policy that changed on the base since the run |
| What the log says about the repository is what the repository says | A log in which the policy or the changed files were rewritten |
| Where the policy of a change names a test report, the recorded evidence agrees with the plan, the policy and the candidate | A log that lacks the evidence, or shows a criterion without a test that passed or that no test file names |

The flow, with its version, is the one of the Automa that runs the check, and no flow is read from the candidate. The check is therefore run with [the Automa of the base](integration-check.md#which-automa-runs-the-check).

A flow names its accepted state and what an accepted run is bound to. For the PR review flow that is `approved`, the content of the candidate and the version of the policy.

A log of an earlier run for an earlier candidate does not count and stays as history. A file in the directory that is not a log is a problem even when a run counts, because nothing there is reviewed or tested.

**The base may move.** A new commit on the base does not void an approval as long as the policy file is unchanged: the review and the checks were about the candidate's own content, which is the same.

**What the check does not show.** It does not run the checks again, so it takes a recorded result as the log gives it. It does not verify who a judge was. It refuses a declared answer where the policy requires a verified person, but it cannot tell whether an answer that says `verified` was verified: whoever can write a log can write that into it. The inbox and the milestones read the decisions about items from their logs without replaying them, so they do not check the requirement again. Whoever can write to the branch can write a log, and a log that is consistent with the flow and the repository in every line passes. Protection against that comes from where the runtime runs and from signing, neither of which is built.

## An agent as a worker

An adapter connects the runtime to an agent harness. [The harness adapters](adapters.md) describes the two that exist, for Claude Code and OpenCode, and what the runtime does around them: the agent reads a copy of the candidate, and the runtime compares the copy with the commit afterwards.

## A simulated worker

A simulated worker returns what a script says, turn by turn. The tests use it to make a worker misbehave in a known way, so the control rules are proven without a model ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)).

## Where the code is

| File | What it holds |
|---|---|
| `src/kernel/log.ts` | Appending to and reading a log |
| `src/kernel/flow.ts` | A flow, its event definitions, the task and the events of the runtime |
| `src/kernel/replay.ts` | Rebuilding the state and the decisions from a log |
| `src/kernel/run.ts` | Starting and resuming a run, and recording an event |
| `src/kernel/decision.ts` | The decision request and the answer |
| `src/kernel/runner.ts` | The step runner |
| `src/kernel/limit.ts` | A time limit that leaves out standby |
| `src/kernel/integration.ts` | Checking a run against a flow and what is integrated |
| `src/kernel/diagram.ts` | Drawing a flow as a diagram, or as a diagram of its parts and one of each part |
| `src/kernel/simulated.ts` | The simulated worker |
| `src/runtime/candidate.ts` | Recording the candidate |
| `src/runtime/order.ts` | Ordering names and times the same way on every computer |
| `src/runtime/checks.ts` | Running the checks |
| `src/runtime/environment.ts` | The environment a command on a candidate is given |
| `src/runtime/host.ts` | Publishing to the host, once for a key: an approval, the question of a run, the answer to a proposal, a candidate and how a run ended |
| `src/runtime/workspace.ts` | A worker that reads a candidate through an agent harness |
| `src/runtime/suggestions.ts` | The suggestions a worker gives with a result, and finding them in a log |
| `src/runtime/inbox.ts` | The items of the inbox and what was decided about them, computed from the logs, recording one that is put in, reading one for a judge, and reading the items a change is started for |
| `src/runtime/milestones.ts` | The milestones of a project, the order of what was taken up as the recorded answers give it, and what comes next. It neither calls Git nor writes |
| `src/runtime/writing.ts` | A worker that writes through an agent harness, and the commit the runtime makes of its changes |
| `src/adapters/` | The adapters for Claude Code, OpenCode and GitHub |
| `src/runtime/runs.ts` | Where the logs are kept, and the content of a candidate |
| `src/runtime/superseded.ts` | Which waiting reviews a later run has decided |
| `src/runtime/integration.ts` | The integration check in a repository |
| `src/runtime/specs.ts` | Reading specs, comparing them and linking them to tests |
| `src/flows/index.ts` | The flows Automa ships |
| `src/runtime/workers.ts` | Which worker takes which role in a repository |
| `src/runtime/local-host.ts` | A host that publishes on this computer only |
| `src/commands.ts` | The commands |
| `src/render.ts` | Writing data as lines a person can read |
| `src/cli.ts` | The command line |
| `src/runtime/simulated-host.ts` | The simulated host |
| `src/flows/pr-review.ts` | The PR review flow and its policy |
| `src/flows/inbox.ts` | The inbox flow |
| `src/flows/intake.ts` | The intake flow |
| `src/flows/place.ts` | The place flow and its policy |
| `src/flows/change.ts` | The change flow and its policy |
| `src/runtime/change.ts` | The runtime's own steps of the change flow |
| `src/flows/document.ts` | The generated documents of the flows |
