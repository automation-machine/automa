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
| [cliewen/cliewen](https://github.com/cliewen/cliewen) | The capabilities in the table below |
| [OpenSpec](https://openspec.dev/) | Inspiration for the change flow: a proposal, spec changes, a design and tasks, and accepted specs kept per capability. Automa does not become a new OpenSpec |

### Capabilities to cover from Cliewen

Each becomes a step, a check or a record in a flow, at the stage where its flow is built.

| Capability | Where it lands |
|---|---|
| Acceptance bound to the exact candidate and base | Change flow, acceptance control point |
| Evidence with fingerprinted inputs; test reports assessed against the tests committed at a revision | Kernel and change flow |
| Intent review bound to proposal and base revisions | PR review trial, then change flow |
| Merge history checks in CI | Where a refusal is enforced ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)) |
| Vision, goal and use-case chain | Durable documentation, handed to workers and judges by the runtime ([DR-0011: Durable documentation in known places](decisions/DR-0011-durable-documentation-in-known-places.md)) |
| Plans with milestone state and a next-work command | An outer flow that selects the next change |
| Learnings and the inbox | Steps at closure and intake |
| A bounded context slice for a change | Input to a worker's task |
| Typed relationships, unique identifiers and index checks | Checks over the durable documentation |
| Documentation checks | A check step in the change flow |

The list is rechecked against the Go tool before the change flow is called complete.

## What Automa does not do

- It does not adopt an existing workflow framework as its base. Candidates were assessed on December 23, 2026 and none was both mature and a close fit ([DR-0004: Build a thin kernel on XState](decisions/DR-0004-build-a-thin-kernel-on-xstate.md)).
- It does not introduce a YAML format or a DSL for flows. A flow is a TypeScript file ([DR-0005: Native TypeScript on Node](decisions/DR-0005-native-typescript-on-node.md)).
- It does not build a generic framework before its own flows need one.
