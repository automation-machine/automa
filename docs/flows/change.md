<!-- Generated from src/flows/change.ts by `npm run docs`. Do not edit. -->
# The change flow

Takes a change from a request to an integrated result. Flow `change`, version 21.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

The flow has 5 parts. The first diagram shows how a run moves between them and where it ends. Each part then has a diagram of its steps, in which a gray box is a step of another part.

```mermaid
flowchart TB
  part1["Start<br>finds the item and the workers"]
  part2["Plan<br>a plan is made and approved"]
  part3["Build<br>the plan is implemented and checked"]
  part4["Review<br>the result is reviewed and accepted"]
  part5["Integrate<br>integrates the result, or ends the run"]
  integrated(["integrated"])
  rejected(["rejected"])
  stopped(["stopped"])
  part1 -- "1: workers found" --> part2
  part1 -- "2: not taken up" --> part5
  part2 -- "3: approve" --> part3
  part2 -- "4: no plan, limit<br>not in order, limit<br>reject" --> part5
  part3 -- "5: every check passed<br>no test survived<br>survived, limit" --> part4
  part3 -- "6: no result, limit<br>specs do not hold<br>no test, limit<br>passed, carried over<br>failed, limit" --> part5
  part4 -- "7: no review, limit<br>accept<br>reject" --> part5
  part4 -- "8: new faults, again<br>change" --> part3
  part5 -- "9: base moved" --> part3
  part1 -- "10: not taken up" --> stopped
  part5 -- "11: integrated" --> integrated
  part5 -- "12: a judge rejected it<br>rejected" --> rejected
  part5 -- "13: could not go on<br>stopped" --> stopped
  classDef elsewhere fill:#e5e7eb,color:#000
  class part1,part2,part3,part4,part5 elsewhere
```

| Part | What happens in it |
|---|---|
| Start | The runtime finds out what the change is about and who does the work. |
| Plan | A worker proposes a plan, the runtime checks it against the project, and a judge approves it. |
| Build | The runtime writes the plan into the specs, a worker implements it, and the runtime verifies and checks the result. |
| Review | Workers review the result, and a judge accepts it. |
| Integrate | The runtime integrates the accepted result into the base, or removes the branch of a change that ended. |

| | From | When | To |
|---|---|---|---|
| 1 | Start | every role has a worker | Plan |
| 2 | Start | not found, or not taken up, and the policy names a host for how a run ended | Integrate |
| 3 | Plan | approve | Build |
| 4 | Plan | no valid plan, attempt limit reached<br>not in order, attempt limit reached<br>reject | Integrate |
| 5 | Build | every check passed<br>no test survived<br>a test survived a fault in the code it is about, limit of failed rounds reached | Review |
| 6 | Build | no valid result, limit of failed rounds reached<br>the specs do not hold<br>a criterion without a test, limit of failed rounds reached<br>every check passed, and the reviews are carried over<br>a check failed, limit of failed rounds reached | Integrate |
| 7 | Review | no valid review, limit of failed rounds reached<br>accept<br>reject | Integrate |
| 8 | Review | the plan review, the last: new faults, rounds with faults left<br>the code review, the last: new faults, rounds with faults left<br>change | Build |
| 9 | Integrate | the base moved: the change is brought up to date, and is verified and checked again | Build |
| 10 | Start | not found, or not taken up | stopped |
| 11 | Integrate | integrated<br>published, integrated | integrated |
| 12 | Integrate | a judge rejected it<br>published, rejected | rejected |
| 13 | Integrate | the run could not go on<br>published, stopped | stopped |

## Start

The runtime finds out what the change is about and who does the work.

```mermaid
flowchart TB
  recording["recording<br>Runtime: records the base and the project"]
  taking["taking<br>Runtime: reads the item the change is for"]
  staffing["staffing<br>Runtime: checks that every role has a worker"]
  publishingOutcome[["Integrate: publishingOutcome"]]
  stopped(["stopped"])
  planning[["Plan: planning"]]
  recording -- "1: for an item" --> taking
  recording -- "2: recorded" --> staffing
  taking -- "3: taken up" --> staffing
  taking -- "4: not taken up" --> publishingOutcome
  taking -- "5: not taken up" --> stopped
  staffing -- "6: workers found" --> planning
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,taking,staffing runtime
  classDef elsewhere fill:#e5e7eb,color:#000
  class publishingOutcome,planning elsewhere
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | records the base, the policy of the base, the goals, the vision and the strategy the project has, and a list of its specs |
| taking | Runtime | reads the item the change is for and those that say the same from the logs, and finds out whether they were taken up |
| staffing | Runtime | checks that the planner, the implementer and each review have a worker |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded, and the change is for an item | taking |
| 2 | recording | recorded | staffing |
| 3 | taking | taken up | staffing |
| 4 | taking | not found, or not taken up, and the policy names a host for how a run ended | Integrate: publishingOutcome |
| 5 | taking | not found, or not taken up | stopped |
| 6 | staffing | every role has a worker | Plan: planning |

## Plan

A worker proposes a plan, the runtime checks it against the project, and a judge approves it.

```mermaid
flowchart TB
  planning["planning<br>Worker: proposes a plan with acceptance criteria"]
  checkingPlan["checkingPlan<br>Runtime: checks the plan against the project"]
  publishingPlan["publishingPlan<br>Runtime: publishes the question about the plan"]
  approving{{"approving<br>Judge: approves the plan"}}
  discarding[["Integrate: discarding"]]
  specifying[["Build: specifying"]]
  planning -- "1: a plan" --> checkingPlan
  planning -- "2: no plan, again" --> planning
  planning -- "3: no plan, limit" --> discarding
  checkingPlan -- "4: to publish" --> publishingPlan
  checkingPlan -- "5: in order" --> approving
  checkingPlan -- "6: not in order, again" --> planning
  checkingPlan -- "7: not in order, limit" --> discarding
  publishingPlan -- "8: published" --> approving
  approving -- "9: approve" --> specifying
  approving -- "10: revise" --> planning
  approving -- "11: reject" --> discarding
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class checkingPlan,publishingPlan runtime
  class planning worker
  class approving judge
  classDef elsewhere fill:#e5e7eb,color:#000
  class discarding,specifying elsewhere
```

| Step | Who | What it does |
|---|---|---|
| planning | Worker | reads the request and the documentation, and proposes a plan with acceptance criteria |
| checkingPlan | Runtime | checks the goal, the criteria and what the plan refers to against the project, and writes out what a judge needs |
| publishingPlan | Runtime | publishes the question about the plan to the host, once |
| approving | Judge | approves the plan, asks for another, or rejects the change |

| | From | When | To |
|---|---|---|---|
| 1 | planning | a plan in the form that was asked for | checkingPlan |
| 2 | planning | no valid plan, attempts left | planning |
| 3 | planning | no valid plan, attempt limit reached | Integrate: discarding |
| 4 | checkingPlan | in order, a judge is to be asked, and the policy names a host | publishingPlan |
| 5 | checkingPlan | in order | approving |
| 6 | checkingPlan | not in order, attempts left | planning |
| 7 | checkingPlan | not in order, attempt limit reached | Integrate: discarding |
| 8 | publishingPlan | published | approving |
| 9 | approving | approve | Build: specifying |
| 10 | approving | revise | planning |
| 11 | approving | reject | Integrate: discarding |

## Build

The runtime writes the plan into the specs, a worker implements it, and the runtime verifies and checks the result.

```mermaid
flowchart TB
  specifying["specifying<br>Runtime: writes the criteria into the specs"]
  implementing["implementing<br>Worker: implements the plan with its tests"]
  verifying["verifying<br>Runtime: verifies the specs and the tests"]
  testing["testing<br>Runtime: runs the required checks"]
  probing["probing<br>Runtime: tries small faults on the new tests"]
  discarding[["Integrate: discarding"]]
  carrying[["Integrate: carrying"]]
  reviewing[["Review: reviewing"]]
  specifying -- "1: written" --> implementing
  implementing -- "2: committed" --> verifying
  implementing -- "3: no result, again" --> implementing
  implementing -- "4: no result, limit" --> discarding
  verifying -- "5: in order" --> testing
  verifying -- "6: specs do not hold<br>no test, limit" --> discarding
  verifying -- "7: no test, again" --> implementing
  testing -- "8: passed, carried over" --> carrying
  testing -- "9: passed, faults on" --> probing
  testing -- "10: every check passed" --> reviewing
  testing -- "11: failed, again" --> implementing
  testing -- "12: failed, limit" --> discarding
  probing -- "13: no test survived<br>survived, limit" --> reviewing
  probing -- "14: survived, again" --> implementing
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class specifying,verifying,testing,probing runtime
  class implementing worker
  classDef elsewhere fill:#e5e7eb,color:#000
  class discarding,carrying,reviewing elsewhere
```

| Step | Who | What it does |
|---|---|---|
| specifying | Runtime | writes the approved new, reworded and retired criteria into the specs, on the branch of the change |
| implementing | Worker | implements the plan with its tests, in a directory of its own |
| verifying | Runtime | verifies the specs of the candidate, that every new and reworded criterion has a test that names it, that changed behavior has a test the base did not have, and that no test names a retired one, records what became of the tests of the reworded and retired ones, and finds what a correction changed |
| testing | Runtime | runs the required checks on the candidate and records the evidence |
| probing | Runtime | tries small faults in the changed code on each test the change creates or alters, and records which of them can fail |

| | From | When | To |
|---|---|---|---|
| 1 | specifying | written | implementing |
| 2 | implementing | the runtime committed the changes | verifying |
| 3 | implementing | no valid result, failed rounds left | implementing |
| 4 | implementing | no valid result, limit of failed rounds reached | Integrate: discarding |
| 5 | verifying | in order | testing |
| 6 | verifying | the specs do not hold<br>a criterion without a test, limit of failed rounds reached | Integrate: discarding |
| 7 | verifying | a criterion without a test, failed rounds left | implementing |
| 8 | testing | every check passed, and the reviews are carried over | Integrate: carrying |
| 9 | testing | every check passed, and controlled faults are on | probing |
| 10 | testing | every check passed | Review: reviewing |
| 11 | testing | a check failed, failed rounds left | implementing |
| 12 | testing | a check failed, limit of failed rounds reached | Integrate: discarding |
| 13 | probing | no test survived<br>a test survived a fault in the code it is about, limit of failed rounds reached | Review: reviewing |
| 14 | probing | a test survived a fault in the code it is about, failed rounds left | implementing |

## Review

Workers review the result, and a judge accepts it.

```mermaid
flowchart TB
  reviewing["reviewing<br>Worker: makes the reviews the policy names"]
  publishingCandidate["publishingCandidate<br>Runtime: publishes the candidate"]
  publishingAcceptance["publishingAcceptance<br>Runtime: publishes the question"]
  accepting{{"accepting<br>Judge: accepts the result"}}
  implementing[["Build: implementing"]]
  discarding[["Integrate: discarding"]]
  integrating[["Integrate: integrating"]]
  reviewing -- "1: next review<br>no review, again" --> reviewing
  reviewing -- "2: show candidate" --> publishingCandidate
  reviewing -- "3: to publish" --> publishingAcceptance
  reviewing -- "4: no faults<br>repeated faults<br>new faults, limit" --> accepting
  reviewing -- "5: new faults, again" --> implementing
  reviewing -- "6: no review, limit" --> discarding
  publishingCandidate -- "7: to publish" --> publishingAcceptance
  publishingCandidate -- "8: published" --> accepting
  publishingAcceptance -- "9: published" --> accepting
  accepting -- "10: accept" --> integrating
  accepting -- "11: change" --> implementing
  accepting -- "12: reject" --> discarding
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class publishingCandidate,publishingAcceptance runtime
  class reviewing worker
  class accepting judge
  classDef elsewhere fill:#e5e7eb,color:#000
  class implementing,discarding,integrating elsewhere
```

| Step | Who | What it does |
|---|---|---|
| reviewing | Worker | makes the reviews the policy names of the result or of its correction, one after the other, read-only |
| publishingCandidate | Runtime | publishes the candidate to the host, once |
| publishingAcceptance | Runtime | publishes the question about the result to the host, once |
| accepting | Judge | accepts the result, asks for a change, or rejects it |

| | From | When | To |
|---|---|---|---|
| 1 | reviewing | the plan review: another review follows<br>the code review: another review follows<br>no valid review, failed rounds left: it is asked for again | reviewing |
| 2 | reviewing | the plan review, the last: the result is to be decided, and the policy names a host for candidates<br>the code review, the last: the result is to be decided, and the policy names a host for candidates | publishingCandidate |
| 3 | reviewing | the plan review, the last: a judge is to be asked, and the policy names a host<br>the code review, the last: a judge is to be asked, and the policy names a host | publishingAcceptance |
| 4 | reviewing | the plan review, the last: no faults<br>the plan review, the last: only repeated faults<br>the plan review, the last: new faults, limit of rounds with faults reached<br>the code review, the last: no faults<br>the code review, the last: only repeated faults<br>the code review, the last: new faults, limit of rounds with faults reached | accepting |
| 5 | reviewing | the plan review, the last: new faults, rounds with faults left<br>the code review, the last: new faults, rounds with faults left | Build: implementing |
| 6 | reviewing | no valid review, limit of failed rounds reached | Integrate: discarding |
| 7 | publishingCandidate | published, a judge is to be asked, and the policy names a host | publishingAcceptance |
| 8 | publishingCandidate | published | accepting |
| 9 | publishingAcceptance | published | accepting |
| 10 | accepting | accept | Integrate: integrating |
| 11 | accepting | change | Build: implementing |
| 12 | accepting | reject | Integrate: discarding |

## Integrate

The runtime integrates the accepted result into the base, or removes the branch of a change that ended.

```mermaid
flowchart TB
  carrying["carrying<br>Runtime: carries the reviews over"]
  integrating["integrating<br>Runtime: integrates the accepted candidate"]
  discarding["discarding<br>Runtime: removes the branch of the change"]
  publishingOutcome["publishingOutcome<br>Runtime: publishes how the run ended"]
  integrated(["integrated"])
  verifying[["Build: verifying"]]
  rejected(["rejected"])
  stopped(["stopped"])
  carrying -- "1: carried over" --> integrating
  integrating -- "2: to publish" --> publishingOutcome
  integrating -- "3: integrated" --> integrated
  integrating -- "4: policy changed<br>cannot be joined" --> discarding
  integrating -- "5: base moved" --> verifying
  discarding -- "6: to publish" --> publishingOutcome
  discarding -- "7: a judge rejected it" --> rejected
  discarding -- "8: could not go on" --> stopped
  publishingOutcome -- "9: integrated" --> integrated
  publishingOutcome -- "10: rejected" --> rejected
  publishingOutcome -- "11: stopped" --> stopped
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class carrying,integrating,discarding,publishingOutcome runtime
  classDef elsewhere fill:#e5e7eb,color:#000
  class verifying elsewhere
```

| Step | Who | What it does |
|---|---|---|
| carrying | Runtime | carries the earlier reviews and acceptance over to the updated candidate, and records why |
| integrating | Runtime | integrates the candidate that was accepted into the base, and removes the branch of the change |
| discarding | Runtime | removes the branch of the change |
| publishingOutcome | Runtime | publishes how the run ended to the host, once |

| | From | When | To |
|---|---|---|---|
| 1 | carrying | carried over | integrating |
| 2 | integrating | integrated, and the policy names a host for how a run ended | publishingOutcome |
| 3 | integrating | integrated | integrated |
| 4 | integrating | the base moved, and its policy changed<br>the base moved, and the two cannot be brought together | discarding |
| 5 | integrating | the base moved: the change is brought up to date, and is verified and checked again | Build: verifying |
| 6 | discarding | the branch is removed, and the policy names a host for how a run ended | publishingOutcome |
| 7 | discarding | a judge rejected it | rejected |
| 8 | discarding | the run could not go on | stopped |
| 9 | publishingOutcome | published, integrated | integrated |
| 10 | publishingOutcome | published, rejected | rejected |
| 11 | publishingOutcome | published, stopped | stopped |

[The change flow](../change-flow.md) gives the design and the reasons, and [the spec](../specs/change-flow.md) states the behavior. A project sets the policy of this flow in `.automa/policies/change.json`. The run reads it from the base. [change-policy.schema.json](../formats/change-policy.schema.json) describes the file.

A policy that names a host under `host` has the question about a plan and about a result published before a judge is asked, one under `candidateHost` the candidate before it is decided, and one under `outcomeHost` how the run ended as the last step. [Publishing to a host](../specs/publishing.md) states the behavior.
