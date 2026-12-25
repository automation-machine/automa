---
status: accepted
---
# DR-0022: The change flow asks a person for the plan

Accepted by an Automa maintainer on December 25, 2026 ("ja, enig i det hele"), before the flow was built. The flow is tried on hard cases and on Automa itself, and this record is amended if they show something else.

## Context

The change flow takes a change from a request to an integrated result. In the predecessors a person approved both the plan and the result of every change, small changes went around the process when it cost too much, and each change wrote files that were moved or deleted when it was done.

## Considered options

- **Ask a person for the plan and for the result.** A person sees everything, and every change waits for a person twice.
- **Ask a person only for the result.** A wrong direction is found after the work is done.
- **Ask a person for the plan, and let the policy accept a result without risks.** Chosen.

## Decision

**A person approves the plan, and the policy accepts the result** when the checks pass, the reviewer reports no fault and no risk is listed. A project can change either point in its policy.

**A change that alters accepted behavior takes the change flow.** Other changes are made directly and take the PR review flow. Whoever starts the work chooses.

**A change leaves no folder.** What remains is the spec it changed, with its acceptance criteria, and the log of its run.

**The runtime integrates an accepted result into the local base branch and does not push.**

[The change flow](../change-flow.md) describes the flow.

## Consequences

- A person reads a short plan with acceptance criteria and does not have to read every result.
- A weak plan is the largest risk, because the result is accepted against it.
- The policy can accept a result that the reviewer judged wrongly. The log shows what it was accepted from.
- Pushing stays with the person until the flow has been used on real changes.
