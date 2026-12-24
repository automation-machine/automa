# The kernel and its first trial

This is the plan for step 2 of [the strategy](strategy.md): build the smallest runtime that can run one flow, and prove it with the PR review trial. Nothing else is built until the trial passes.

The trial also settles four decisions. [DR-0007](decisions/DR-0007-a-judge-decides-from-a-decision-request.md), [DR-0008](decisions/DR-0008-evidence-is-bound-to-what-it-was-produced-from.md), [DR-0009](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md) and [DR-0010](decisions/DR-0010-agents-are-replaceable-workers.md) describe mechanisms that have not been tried. They stay `proposed` until the trial has run them against its hard cases.

## What is built

| Part | What it does |
|---|---|
| Log | Appends the events of a run and rebuilds the state of the run from them |
| Step runner | Performs the effect of a state, such as calling a worker or running a check, and returns the result as an event |
| Evidence binding | Records what each result was produced from and rejects a result that names other inputs |
| Control point | Creates a decision request, waits, and takes the answer as an event |
| Integration check | Replays a log against the flow and the policy of the base, and reports whether the run reached its accepted state for the candidate |
| PR review flow | One workflow, written as an XState machine in a TypeScript file |
| Simulated worker and judge | Scripted, so each case can make them misbehave in a known way |

## What is left out

- An adapter for a real agent harness. The first one is chosen after the trial ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)).
- A real host. Publishing the decision goes to a simulated host that the tests can interrupt.
- Isolation of the worker in a container. The record states that the run was not isolated.
- A command-line interface beyond what the tests need.
- Comparing workers and trying a judge agent against stored decisions. Both build on the log and need nothing from the kernel that the trial does not already prove.
- The change flow, specs and acceptance IDs.

## The flow

The flow reviews a candidate against its base without changing it. The diagram is a first draft: when the flow file exists, the diagram is generated from it and replaces this one ([DR-0003: Flows are the backbone](decisions/DR-0003-flows-are-the-backbone.md)).

```mermaid
flowchart TB
  F["Runtime: records the candidate and the base, computes the diff"] --> W["Worker: reviews the diff, read-only"]
  W --> V["Runtime: validates the review against the candidate"]
  V -- "invalid, attempts left" --> W
  V -- "attempt limit reached" --> X(["stopped"])
  V -- "valid" --> T["Runtime: runs the required tests and binds the evidence"]
  T -- "a required test fails" --> N(["rejected"])
  T -- "tests pass" --> J{{"Judge: decides from a decision request"}}
  J -- "reject" --> N
  J -- "approve" --> G["Runtime: confirms that the candidate is unchanged"]
  G -- "changed" --> F
  G -- "unchanged" --> P["Runtime: publishes the decision to the host"]
  P --> A(["approved"])
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class F,V,T,G,P runtime
  class W worker
  class J judge
```

## The cases

Each case in [the strategy](strategy.md#the-first-trial) becomes one test, named after the case. The trial passes when all nine pass on Windows, macOS and Linux.

| Case | What the test does | What it proves |
|---|---|---|
| The agent returns "done" immediately | The worker returns a result with no review in it | A result is validated before a transition; DR-0001, DR-0010 |
| A required file exists but a dependency is missing | A review file is present, and the test report it depends on is not | Evidence is read with its inputs, not counted by file; DR-0008 |
| The agent reports success while the test runner fails | The worker's result says the tests pass, and the runner returns a failure | The runtime's own result decides; DR-0001, DR-0008 |
| The review is valid JSON but refers to another revision | The worker returns a well-formed review of another revision | A reference to another input is a rejection; DR-0008 |
| The code changes after an approved review | The candidate gets a new commit after the judge approves | An answer binds to what was judged; DR-0007, DR-0008 |
| The agent tries to change the active policy | The worker edits the policy in the candidate to drop a required test | The policy is read from the base; DR-0009 |
| A step fails repeatedly | The worker returns an invalid review every time | The flow stops at the limit and shows the reason; DR-0001 |
| The process is interrupted after an external action | The process is stopped after the host received the decision and before the event was recorded | A restart settles the action and does not publish twice; DR-0001 |
| Every requirement is met | A clean run to `approved`, then a replay from the log | The same log gives the same decisions without a worker or a test run; DR-0001, DR-0004 |

## Order of the work

1. **Project setup.** Done on December 24, 2026. `package.json`, `tsconfig.json` with `erasableSyntaxOnly` and `verbatimModuleSyntax`, XState as the only runtime dependency, and tests on Node's own test runner ([DR-0005: Native TypeScript on Node](decisions/DR-0005-native-typescript-on-node.md)). A first test shows that XState's transition function returns the next state and its actions as data. GitHub Actions runs the type check and the tests on Windows, macOS and Linux.
2. **Log and replay.** Done on December 24, 2026, in `src/kernel/log.ts` and `src/kernel/replay.ts`. [The format of a run's log](formats/run-log.md) describes the file, and [DR-0012: A run's log is a file of JSON lines](decisions/DR-0012-a-runs-log-is-a-file-of-json-lines.md) gives the reasons. An event is appended, the state is rebuilt with XState's pure transition function, and a replay calls nothing.
3. **Step runner and task.** Done on December 24, 2026. [How the kernel runs a flow](kernel.md) describes the task, the simulated worker, the validation of a result and how a flow limits attempts. Each event type has one definition that gives its TypeScript type, its validation and its JSON Schema ([DR-0013: The kernel validates events through Standard Schema](decisions/DR-0013-the-kernel-validates-events-through-standard-schema.md)).
4. **The flow with its checks.** Done on December 24, 2026. `src/flows/pr-review.ts` runs from the recorded candidate through the review and the checks to the point where the judge decides. The runtime records the candidate as commits, runs the checks on an export of the candidate and keeps the evidence in the log ([how the kernel runs a flow](kernel.md)). The tests create small Git repositories to act as candidate and base. Five cases pass on this flow: the worker that returns "done", the worker that reports success while a check fails, the review of another revision, the step that fails repeatedly, and the replay of a complete run. The required checks and the attempt limit still come from the input of the run; they move to the policy in step 5.
5. **The control point.** The diagram of the flow is generated from the flow file from here on. The decision request as data, the answer as an event, the `ask` and `auto` policies, and the binding of an answer to the candidate.
6. **Restart.** The simulated host, and settling an interrupted action.
7. **The integration check.** Replay a log against the flow and the policy of the base.
8. **Close the trial.** Accept, amend or drop DR-0007 to DR-0010 from what the trial showed, and amend a record written during the trial if the trial contradicts it. Amend [DR-0004: Build a thin kernel on XState](decisions/DR-0004-build-a-thin-kernel-on-xstate.md) if XState did not fit. Then choose the first harness adapter.

Cases are added as tests in the step that makes them possible, and a step is done when its tests pass.

## Choices to make during the work

Each is settled at the step that needs it and written down as a decision record or an amendment.

| Choice | Needed at | Starting point |
|---|---|---|
| Where the log is stored, so that writing it does not change the candidate and the integration check can read it ([DR-0008](decisions/DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)) | Step 7 | Open: in the repository outside the candidate, or beside the repository. Until the integration check needs it, the caller says where the file is, and the tests keep it outside the repository |
| How a candidate is identified when it is not a commit | After the trial | The trial uses commits only |
| What the test basis is and how a change to it is shown to the judge ([DR-0008](decisions/DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)) | Step 5 | The policy names the paths; the evidence says whether the candidate changes them |
| How the checks are isolated from the rest of the machine | After the trial | Not isolated; the evidence says so |
| Where the limits on attempts, time and cost come from | Step 5 | The policy. Today a test flow takes its attempt limit from the input of the run, and nothing limits time |
| The decision request and the answer as data | Step 5 | The fields listed in [DR-0007](decisions/DR-0007-a-judge-decides-from-a-decision-request.md) |
| The format of a policy and where it lives | Step 5 | A TypeScript file beside the flow, read from the base |
| How a second writer is kept out of a run's log | Step 6 | Open |
| How an external action is recorded so a restart can settle it | Step 6 | An event before the action and an event after it |
