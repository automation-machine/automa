# The change flow

**Status: agreed, not built.** An Automa maintainer agreed to the design on December 25, 2026 ([DR-0022: The change flow asks a person for the plan](decisions/DR-0022-the-change-flow-asks-a-person-for-the-plan.md)). [Order of the work](#order-of-the-work) says how far it is.

The change flow takes a change from a request to an integrated result. The PR review flow judges work that already exists. This flow also plans the work and has an agent do it. It is step 3 of [the strategy](strategy.md).

## The flow

```mermaid
flowchart TB
  P["Worker: reads the request and the documentation, and proposes a plan with acceptance criteria"] --> A{{"Judge: approves the plan"}}
  A -- "revise" --> P
  A -- "reject" --> X(["rejected"])
  A -- "approve" --> S["Runtime: writes the approved criteria into the spec, on a branch of its own"]
  S --> I["Worker: implements the plan with its tests"]
  I --> C["Runtime: verifies what the worker changed, commits it and runs the checks"]
  C -- "not in order, attempts left" --> I
  C -- "in order" --> R["Worker: another agent reviews the result against the plan"]
  R -- "faults, attempts left" --> I
  R -- "no faults, or no attempts left" --> J{{"Judge: accepts the result"}}
  C -- "attempt limit reached" --> T(["stopped"])
  J -- "change" --> I
  J -- "reject" --> X
  J -- "accept" --> G["Runtime: integrates the candidate that was accepted"]
  G --> D(["integrated"])
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class S,C,G runtime
  class P,I,R worker
  class A,J judge
```

The agents correct faults between themselves. A judge sees the result when the reviewer has no faults left to report, or when the attempts are used up.

## The choices

### 1. Where a person is asked

The predecessor asked a person twice in every change: to approve the plan and to accept the result. In practice that makes a person the bottleneck.

**Chosen:** a person approves the plan, and the policy accepts the result when the checks pass, the reviewer reports no fault and no risk is listed. The plan is short to read, and a wrong direction is cheapest to correct there. A project can set either point to `ask` or `auto`.

### 2. What happens to small changes

Both predecessors ended with two routes, because a full plan for a typo made people go around the process. One question separated them: does the change alter accepted behavior?

**Chosen:** keep the question, and add no third flow. A change that alters accepted behavior takes the change flow. A correction, a refactoring or an edit of a text is made directly and takes the PR review flow that exists. Whoever starts the work chooses, and the choice is not recorded as a decision.

### 3. What a change leaves in the repository

OpenSpec keeps a folder for each change with a proposal, a design, tasks and a copy of the spec changes, which are merged into the specs afterwards. Cliewen wrote such a folder and deleted it again. In a sample from its first user, the two full changes wrote 144 lines of it for 76 lines of lasting documentation.

**Chosen:** no folder. Two things remain after a change:

- **The spec**, one Markdown file for each capability under `docs/specs/`, with its acceptance criteria. The change edits it on its branch, and Git shows the difference.
- **The log of the run**, which already holds the plan, the answers, the review and the evidence.

An acceptance criterion has an ID, such as `EXPORT-003`, that is never reused. The name of a test that shows the criterion contains the ID.

### 4. How far the runtime goes when a result is accepted

**Chosen:** the runtime moves the local base branch to the accepted candidate and does not push. If the base has moved in the meantime, the candidate is brought up to date, and the checks and the review run again. Pushing stays with the person until the flow has been used on real changes. The alternative was to stop at an accepted branch that a person merges.

## The frame around a change

A project's vision, goals and strategy set the frame for its changes, in Automa's own repository and in a project that uses Automa ([DR-0011: Durable documentation in known places](decisions/DR-0011-durable-documentation-in-known-places.md)). The flow uses them in three places:

- **The planner** gets the vision, the goals and the strategy from the runtime. Its plan names the goal it serves, or says that it serves none.
- **The judge** sees that goal in the decision request, and where the plan goes outside the vision or the order of the strategy.
- **The reviewer** gets the plan with its goal, so the result is held against the purpose as well as the criteria.

An agent that finds one of these documents out of date proposes a new text. A change to the vision or the goals always asks the owner, also when the policy is `auto`, because an agent that could change a goal could make any change look right.

A project without these documents can still use the flow. The decision request then says that there was nothing to hold the plan against.

## What comes from OpenSpec and Cliewen

The behavior is taken over and written again ([DR-0006: Start from scratch and cover what Cliewen does](decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)). The files and the commands are not, so a project cannot run its OpenSpec or Cliewen setup in Automa.

| Kept | From | Here |
|---|---|---|
| Agree on the change before the code is written | Both | The plan and its approval |
| Accepted specs, one for each capability | Both | `docs/specs/` |
| Acceptance criteria with lasting IDs that tests name | Cliewen | The spec, and the runtime's check of the link |
| Small changes go around the plan | Both | The PR review flow |
| An agent review that repeats until the faults are corrected | Cliewen | The way back from the reviewer to the implementer |
| Acceptance of exactly one candidate | Cliewen | The approval is bound to the content |

| Left out | Why |
|---|---|
| A folder for each change, and the archive | The branch and the log of the run hold the same |
| A separate design document for each change | A lasting choice goes into a decision record, and the rest is in the plan |
| Instructions that tell an agent which step comes next | The runtime decides that |

## What the runtime enforces

- **The implementer cannot change what it is measured by.** The runtime writes the approved criteria itself. A result that edits a spec, a policy or a log is refused.
- **The implementer works in a checkout of its own.** The runtime commits the result. The user's working tree is not touched until the accepted change is integrated.
- **Every new criterion has a test that names it.** The runtime checks the link. Whether the test shows the behavior is a question for the reviewer.
- **A judge gets the whole basis for a decision.** The runtime writes out the goal, the criteria and the decisions that a plan refers to, with their titles and text. A plan that had alternatives gives the arguments for and against each ([DR-0007: A judge decides from a decision request](decisions/DR-0007-a-judge-decides-from-a-decision-request.md)).
- **The reviewer is another worker than the implementer** and gets the plan together with the changes.

## Hard cases

Each becomes a test with simulated workers before a real agent runs the flow. The cases of [the first trial](strategy.md#the-first-trial) also apply.

| Case | Expected behavior |
|---|---|
| The implementer starts before the plan is approved | Not possible: the flow gives out no such task |
| The implementer loosens an acceptance criterion | The result is refused |
| The implementer changes the policy or writes a log | The result is refused |
| A new criterion has no test that names it | The result goes back to the implementer |
| The implementer and the reviewer never agree | The flow stops trying at the limit and asks a person |
| The plan is revised after an approval | The earlier approval does not apply |
| Two changes use the same acceptance ID | The second is refused before it is integrated |
| The base moves while the change is under way | The checks and the review run again on the updated candidate |
| The process stops while an agent writes | The unfinished work is discarded, and the task is given again |
| A change edits the vision or a goal under an `auto` policy | The owner is asked |
| A plan names a goal that does not exist | The plan is refused before a judge is asked |
| A plan refers to a criterion or a decision that does not exist | The plan is refused before a judge is asked |
| A decision request has an option without arguments for and against | The request is refused |
| The project has no vision or goals | The flow runs, and the decision request says so |
| The user has uncommitted work | It is left as it is, and the integration waits |

## Left out of the first version

- Plans across several changes, and selecting the next piece of work.
- Investigations that end without a delivery.
- A choice between several workers for the same role. `.automa/workers.json` names one worker for each role, so the planner, the implementer and the reviewer can already be different agents.
- Evidence for each criterion from a test report. The first version knows that a test names the criterion and that all the checks passed.
- Help to write a first vision and first goals. An agent can ask and suggest, and only the owner can state them.
- Isolation of the implementer from the rest of the computer. An agent that writes and runs commands can do more harm than one that reads, so this has to be settled before the flow is recommended to others.

## Order of the work

1. The format of a spec and its acceptance criteria. Done on December 25, 2026: [the format of a spec](formats/spec.md), tried on two capabilities of Automa in `docs/specs/`.
2. The whole basis in a decision request. Done on December 25, 2026 for the PR review flow: arguments for and against each option, the titles of the commits, the policy and the changes. The reviewer now gets the results of the checks. The runtime writes out what a plan refers to when there is a plan, in step 4.
3. A worker that writes: a checkout of its own, what it may change, and the commit by the runtime.
4. The flow with simulated workers and the hard cases.
5. Writing with the adapters for OpenCode and Claude Code.
6. A small real change to Automa, made through the flow. From then on, a change to Automa's accepted behavior takes the flow, and what is awkward in use is corrected before more is built.
