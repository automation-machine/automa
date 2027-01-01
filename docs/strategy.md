# Strategy

How Automa gets from an empty repository to [the vision](vision.md). The strategy gives the order of the work, and it changes when a trial shows that something does not hold.

The vision is to automate known processes, and Automa is the general engine for it. The strategy reaches it through one scenario first: Automa is built and proven on software development, and the first product it is used on is Automa itself. What is specific to software development goes into its flows and stays out of the kernel, and nothing is built for a scenario that has no flow yet. A second flow or a second scenario shows which parts are generic (step 5).

## Why this repository exists

The predecessor built Automa on top of OpenSpec: an agent ran OpenSpec's workflow, and Automa attached instructions and records at OpenSpec's hook points. A step reached the agent as an instruction, so the agent could skip it, and Automa could only report the gap afterwards. In a trial on December 23, 2026, an agent read the guidance to check an approval, did not run the check and continued on an edited plan.

Better instructions would not have helped, because the agent held the control. In this repository the runtime holds it ([DR-0001: A runtime in code controls every flow](decisions/DR-0001-a-runtime-in-code-controls-every-flow.md)).

## Order of the work

```mermaid
flowchart TB
  A["1. Foundation: vision, strategy, decisions, glossary"] --> B["2. Kernel, proven by the PR review trial"]
  B --> C["3. The change flow, covering what Cliewen does"]
  C --> D["4. More flows: discovery, release, a project's own"]
  D --> E["5. Extract a framework when two flows show what is generic"]
```

1. **Foundation.** The owner confirmed the vision on December 23, 2026 and widened it from software development to any known process on December 26, 2026. The owner confirmed the first five of [the goals](goals/README.md) on December 24, 2026 and the sixth on December 26, 2026. A `proposed` decision that describes a mechanism stays `proposed` until a trial has run it against hard cases: DR-0007 to DR-0010 were accepted on December 24, 2026, when the PR review trial closed. [DR-0011: Durable documentation in known places](decisions/DR-0011-durable-documentation-in-known-places.md) describes no mechanism and was accepted on December 24, 2026.
2. **Kernel, proven by one trial.** Done on December 24, 2026; [the kernel and its first trial](kernel-trial.md#what-the-trial-showed) says what the trial showed. The kernel is the smallest runtime that can run one flow: a statechart, an append-only event log and a step runner ([DR-0004: Build a thin kernel on XState](decisions/DR-0004-build-a-thin-kernel-on-xstate.md)). Its first flow is a read-only PR review with a simulated agent, so the control rules are tested without model access. The cases below are its acceptance test, and [the kernel and its first trial](kernel-trial.md) plans the work.
3. **The change flow.** It runs from intent to an accepted and integrated change, with plan approval and acceptance as control points. This is where Automa covers Cliewen. [The change flow](change-flow.md) describes the design and how far it is. Automa is developed with its own flows as soon as they can be used, so its maintainers are also its first users.
4. **More flows.** The next flows are discovery that ends without a delivery, release, and a flow that a project writes itself.
5. **A framework, if the flows show a need for one.** The kernel stays a module inside Automa until a second and third flow show which parts are generic. Only then is it extracted under its own name.

### The first trial

| Case | Expected behavior |
|---|---|
| The agent returns "done" immediately | No required step is skipped |
| A required file exists but a dependency is missing | The delivery is not approved on file status alone |
| The agent reports success while the test runner fails | The failure blocks approval |
| The review is valid JSON but refers to another revision | The result is rejected |
| The code changes after an approved review | The earlier approval does not apply |
| The agent tries to change the active policy | The trusted policy stays unchanged |
| A step fails repeatedly | The flow stops at the configured limit, with the reason visible |
| The process is interrupted after an external action | A restart settles the status of the action before trying again |
| Every requirement is met | The right candidate is approved, and the decision can be replayed |

All nine cases pass as tests. Real agents followed on December 24, 2026, through [the harness adapters](adapters.md), because a simulated worker cannot prove every part of DR-0009 and DR-0010. A correction after a review is a separate step with its own permissions, and after it the runtime computes the diff again and repeats every check on the changed candidate.

## What comes from the predecessors

Nothing is copied unchanged. Each source is read for behavior and lessons, and what is kept is rewritten for a runtime that holds the control ([DR-0006: Start from scratch and cover what Cliewen does](decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)).

| Source | What it gives |
|---|---|
| [openspec-schemas](https://github.com/automation-machine/openspec-schemas) | The vision and goals, flows as the backbone, the judge and the decision request, acceptance bound to a candidate, the design of the trace, acceptance IDs, the rules for writing a flow, and the lessons from its agent trials |
| [cliewen/cliewen](https://github.com/cliewen/cliewen) | The capabilities in the first table below |
| [OpenSpec](https://openspec.dev/) | Inspiration for the change flow: a proposal, spec changes, a design and tasks, and accepted specs kept per capability. Automa does not become a new OpenSpec |

### Capabilities to cover from the predecessors

Each becomes a step, a check or a record in a flow, at the stage where its flow is built. Both tables were checked against the code of the predecessors on December 29, 2026, and the status says how far Automa was on that day. They are checked again before the change flow is called complete.

Everything a predecessor did lands in a flow. None of it becomes a command that stands beside the flows or an instruction to an agent, because only a step of a flow is something the runtime can require ([DR-0003: Flows are the backbone](decisions/DR-0003-flows-are-the-backbone.md)). A project configures each flow in its policy, as a project of openspec-schemas configured each facility in its settings: whether a step runs, whether what it finds only advises or stops the work, who judges, and what counts as a risk. A flow is fixed, and that is what makes it safe to share with others, so the settings are how a shared flow is fitted to a project. The runtime reads and applies them, and an agent never does: the same flow, the same policy and the same events still give the same next step. The policy is read from the base, so a candidate cannot loosen the rules it is judged by. A project that needs another order of steps writes a flow of its own. [DR-0026: A flow declares what a project can configure](decisions/DR-0026-a-flow-declares-what-a-project-can-configure.md) gives the choice.

Two things are left out on purpose: anything that is an OpenSpec schema or depends on OpenSpec, and flow control that works by instructing an agent.

#### From Cliewen

| Capability | Where it lands | Status |
|---|---|---|
| Acceptance bound to the exact candidate and base | Change flow, acceptance control point | Built |
| Intent review bound to proposal and base revisions | Change flow: the plan review gives a verdict for each criterion | Built |
| A test linked to each acceptance criterion | The runtime verifies that a test names every criterion | Built |
| Test results assessed for the exact revision: the linked test ran and passed, and a skipped or missing test does not count | Change flow, after the checks | Partly. Where the policy names a test report, the tests of each new and reworded criterion have to have run and passed. Where it turns on [controlled faults](change-flow.md#controlled-faults), each new and altered test also has to be able to fail. Criteria the change leaves alone are not checked |
| A test type for a criterion, with a positive and a negative test | The spec format and the check of the link to tests | Not built |
| Fingerprints of the inputs of the evidence | Kernel and change flow | Partly. Evidence names the commit it was produced from, and no file is hashed on its own |
| Merge history checks in CI | Where a refusal is enforced ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)) | Partly. Automa's own CI [checks every push to `main`](integration-check.md#the-check-of-a-push) after the fact. Work that no run accepted is reported and does not fail, and nothing is refused before it is integrated |
| Vision, goal and use-case chain | Durable documentation, handed to workers and judges by the runtime ([DR-0011: Durable documentation in known places](decisions/DR-0011-durable-documentation-in-known-places.md)) | Partly. The vision, the goals, the strategy and the decisions are handed over, and there are no use cases |
| Plans with milestone state and a next-work command | An outer flow that selects the next change | Partly. The owner [states the milestones](formats/milestones.md), a judge places each item, and [two commands](commands.md#the-order-of-the-work) show the state and name what comes next. No flow starts that change by itself |
| Learnings and the inbox | Steps at closure and intake | Partly. What is put in, what reviews of integrated changes found and what workers suggest is listed in [one inbox](commands.md#the-inbox), and [every item can be decided](commands.md#deciding-an-item). [A change can be started](commands.md#a-change-for-an-item) for one that was taken up |
| A bounded context slice for a change | Input to a worker's task | Partly. The planner gets the list of the specs, and a reviewer gets what the plan refers to |
| Typed relationships, unique identifiers and index checks | Checks over the durable documentation | Partly. Acceptance IDs and specs are checked. Decisions, goals and their indexes are not |
| Documentation checks | A check step in the change flow | Partly. Encoding, line endings, generated documents and the spec format are checked, and links are not |
| Identifiers allocated across people who write at the same time | Where several people or computers add criteria | Not built |

#### From openspec-schemas

| Capability | Where it lands | Status |
|---|---|---|
| An evidence report for a run: one result for each test, with its criterion, its test type and its outcome | Change flow, after the checks | Partly. The log holds the tests of each new and reworded criterion with their outcomes, without a test type |
| The rules around that report: a failing test without a criterion still blocks, an old report cannot stand in for a new run, and a result a person observed is never automated proof | Change flow, after the checks | Partly. A failing check blocks, the runtime runs the checks itself on the commit, and only a report that the check wrote counts. No result of a person is taken as automated proof |
| Controlled faults: a test counts only when it was seen to fail on a fault in the behavior. A failure in its setup shows nothing | Mutation testing, run by the runtime on a test that a change creates or alters, to show that the test can find a fault | Partly. Built for [JavaScript and TypeScript](change-flow.md#controlled-faults), with five kinds of fault, where the policy turns it on |
| What happens to a test when its criterion is reworded or retired: kept, updated, moved or removed | Change flow, verification of the work | Built. The runtime records what became of each test of a reworded or retired criterion, and a rewording that changes behavior needs a new or altered test. Tests are told apart one by one in JavaScript and TypeScript, and by file elsewhere |
| Cleanup of worktrees and branches that removes only what loses nothing | Runtime | Partly. The runtime removes what it made, and what an interrupted run left is removed by hand |
| Checks of links, metadata and diagrams in the documentation | A check step in the change flow | Not built |
| Comparing workers on faults that were put in on purpose | A flow of its own ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)) | Not built |
| Learnings with a status, a scope and a time to retire them | What the runtime hands to a worker | Not built |
| An inbox: one list of ideas, tasks, learnings and issues, each taken up or dropped | Intake | Partly. The way in, [the list](commands.md#the-inbox) and [the decision](commands.md#deciding-an-item) are built: every item can be taken up, dropped or put off, and [a change can be started](commands.md#a-change-for-an-item) for one that was taken up. An item is not closed when its change is integrated |
| Observing that something works, accepting it, and authorizing a release as three separate acts | Release flow | Not built |
| A setting for each check: off, advisory or enforced | The policy of each flow | Partly. A policy names the checks, the reviews, the judges and what counts as a risk. A step cannot be set to advise only |

Its agent trials also left lessons that the flows of Automa are to respect. The first is met only where [controlled faults](change-flow.md#controlled-faults) are turned on, and only for the tests a change creates or alters:

- A passing test can lack the assertion that matters, so a test gets credit only for a fault it was seen to find.
- A reviewer can be wrong, and a review without findings does not show that a review took place.
- An agent writes new decisions into the approved plan, and the approval then no longer covers the plan.
- What may change after an acceptance is decided before the acceptance.

## What Automa does not do

- It does not adopt an existing workflow framework as its base. Candidates were assessed on December 23, 2026 and none was both mature and a close fit ([DR-0004: Build a thin kernel on XState](decisions/DR-0004-build-a-thin-kernel-on-xstate.md)).
- It does not introduce a YAML format or a DSL for flows. A flow is a TypeScript file ([DR-0005: Native TypeScript on Node](decisions/DR-0005-native-typescript-on-node.md)).
- It does not build a generic framework before its own flows need one.
