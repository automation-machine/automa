<!-- Generated from src/flows/change.ts by `npm run docs`. Do not edit. -->
# The change flow

Takes a change from a request to an integrated result. Flow `change`, version 18.

```mermaid
flowchart TB
  recording["Runtime: records the base, the policy of the base, the goals, the vision and the strategy the project has, and a list of its specs"]
  taking["Runtime: reads the item the change is for and those that say the same from the logs, and finds out whether they were taken up"]
  staffing["Runtime: checks that the planner, the implementer and each review have a worker"]
  planning["Worker: reads the request and the documentation, and proposes a plan with acceptance criteria"]
  checkingPlan["Runtime: checks the goal, the criteria and what the plan refers to against the project, and writes out what a judge needs"]
  approving{{"Judge: approves the plan, asks for another, or rejects the change"}}
  specifying["Runtime: writes the approved new, reworded and retired criteria into the specs, on the branch of the change"]
  implementing["Worker: implements the plan with its tests, in a directory of its own"]
  verifying["Runtime: verifies the specs of the candidate, that every new and reworded criterion has a test that names it, that changed behavior has a test the base did not have, and that no test names a retired one, records what became of the tests of the reworded and retired ones, and finds what a correction changed"]
  testing["Runtime: runs the required checks on the candidate and records the evidence"]
  probing["Runtime: tries small faults in the changed code on each test the change creates or alters, and records which of them can fail"]
  carrying["Runtime: carries the earlier reviews and acceptance over to the updated candidate, and records why"]
  reviewing["Worker: makes the reviews the policy names of the result or of its correction, one after the other, read-only"]
  accepting{{"Judge: accepts the result, asks for a change, or rejects it"}}
  integrating["Runtime: integrates the candidate that was accepted into the base, and removes the branch of the change"]
  discarding["Runtime: removes the branch of the change"]
  integrated(["integrated"])
  rejected(["rejected"])
  stopped(["stopped"])
  recording -- "recorded, and the change is for an item" --> taking
  recording -- "recorded" --> staffing
  taking -- "taken up" --> staffing
  taking -- "not found, or not taken up" --> stopped
  staffing -- "every role has a worker" --> planning
  planning -- "a plan in the form that was asked for" --> checkingPlan
  planning -- "no valid plan, attempts left" --> planning
  planning -- "no valid plan, attempt limit reached" --> discarding
  checkingPlan -- "in order" --> approving
  checkingPlan -- "not in order, attempts left" --> planning
  checkingPlan -- "not in order, attempt limit reached" --> discarding
  approving -- "approve" --> specifying
  approving -- "revise" --> planning
  approving -- "reject" --> discarding
  specifying -- "written" --> implementing
  implementing -- "the runtime committed the changes" --> verifying
  implementing -- "no valid result, failed rounds left" --> implementing
  implementing -- "no valid result, limit of failed rounds reached" --> discarding
  verifying -- "in order" --> testing
  verifying -- "the specs do not hold" --> discarding
  verifying -- "a criterion without a test, failed rounds left" --> implementing
  verifying -- "a criterion without a test, limit of failed rounds reached" --> discarding
  testing -- "every check passed, and the reviews are carried over" --> carrying
  testing -- "every check passed, and controlled faults are on" --> probing
  testing -- "every check passed" --> reviewing
  testing -- "a check failed, failed rounds left" --> implementing
  testing -- "a check failed, limit of failed rounds reached" --> discarding
  probing -- "no test survived" --> reviewing
  probing -- "a test survived a fault in the code it is about, failed rounds left" --> implementing
  probing -- "a test survived a fault in the code it is about, limit of failed rounds reached" --> reviewing
  carrying -- "carried over" --> integrating
  reviewing -- "the plan review: another review follows" --> reviewing
  reviewing -- "the plan review, the last: no faults" --> accepting
  reviewing -- "the plan review, the last: only repeated faults" --> accepting
  reviewing -- "the plan review, the last: new faults, rounds with faults left" --> implementing
  reviewing -- "the plan review, the last: new faults, limit of rounds with faults reached" --> accepting
  reviewing -- "the code review: another review follows" --> reviewing
  reviewing -- "the code review, the last: no faults" --> accepting
  reviewing -- "the code review, the last: only repeated faults" --> accepting
  reviewing -- "the code review, the last: new faults, rounds with faults left" --> implementing
  reviewing -- "the code review, the last: new faults, limit of rounds with faults reached" --> accepting
  reviewing -- "no valid review, failed rounds left: it is asked for again" --> reviewing
  reviewing -- "no valid review, limit of failed rounds reached" --> discarding
  accepting -- "accept" --> integrating
  accepting -- "change" --> implementing
  accepting -- "reject" --> discarding
  integrating -- "integrated" --> integrated
  integrating -- "the base moved, and its policy changed" --> discarding
  integrating -- "the base moved: the change is brought up to date, and is verified and checked again" --> verifying
  integrating -- "the base moved, and the two cannot be brought together" --> discarding
  discarding -- "a judge rejected it" --> rejected
  discarding -- "the run could not go on" --> stopped
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,taking,staffing,checkingPlan,specifying,verifying,testing,probing,carrying,integrating,discarding runtime
  class planning,implementing,reviewing worker
  class approving,accepting judge
```

[The change flow](../change-flow.md) gives the design and the reasons, and [the spec](../specs/change-flow.md) states the behavior. A project sets the policy of this flow in `.automa/policies/change.json`. The run reads it from the base. [change-policy.schema.json](../formats/change-policy.schema.json) describes the file.
