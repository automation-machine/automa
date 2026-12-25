---
status: accepted
---
# DR-0001: A runtime in code controls every flow

Accepted by an Automa maintainer on December 23, 2026 ("OK. Vi er enige.").

## Context

The predecessor delivered each step of a flow to an agent as an instruction. The agent chose the next action, so it could skip a step, and Automa could only report the gap afterwards. In a trial on December 23, 2026, an agent read the guidance to check an approval, did not run the check and continued on an edited plan. Better instructions and more records do not change this, because an agent that holds the control can still skip a required step.

## Considered options

- **Keep the agent in control and check afterwards.** This needs the least new code, but a skipped step is found late, and nothing prevents it.
- **Let a runtime control execution and keep OpenSpec underneath.** Two models of status and dependencies would have to agree, and OpenSpec's workflows are skills that an agent runs.
- **Let a runtime in code control every flow.** Chosen.

## Decision

**The runtime decides which step is allowed next.** It reads the flow and the recorded events, selects the next allowed transition, and calls a worker for the bounded task inside a step.

**Only the runtime authorizes and records a transition.** A worker may propose an action, ask for clarification and plan its own work inside a step. It may also fetch its next task from a queue; whether the worker fetches or the runtime starts a process is a separate design choice. Neither changes who authorizes.

**The decision is deterministic.** Given the same version of the flow and its policy, the same recorded state and the same ordered events, the runtime makes the same decision. A model's answer, a test result, a timeout and an external event are inputs that may differ between runs. A decision can be replayed from the record without calling a model.

**The runtime runs the required checks itself.** A required test is run by trusted code, and its result is recorded independently of what the worker says.

**Attempts, time and cost are bounded.** When the attempts are used up, the flow stops and shows the reason and the evidence that is missing. Missing, invalid or outdated evidence never leads to approval.

A time limit counts only while the computer is awake, so a review does not fail because a laptop was put on standby. By the clock on the wall, a run can therefore last longer than its limits say. Added on December 25, 2026.

**A restart is safe.** Attempts are recorded, and an interrupted external action is settled before it is tried again, so a resumed run does not open the same pull request or post the same comment twice.

## Consequences

- A required step cannot be skipped inside the runtime. What the runtime cannot prevent outside itself is the subject of [DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md).
- Automa enforces that a step ran on the relevant input and that its result met a machine-checkable rule. Whether a judgment was correct stays a judge's call ([DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md)).
- The trace is written by the runtime as it takes each step, so it is not reconstructed from what an agent left behind.
- Automa now starts or serves workers, which the predecessor left to the user's agent host ([DR-0010: Agents are replaceable workers](DR-0010-agents-are-replaceable-workers.md)).
