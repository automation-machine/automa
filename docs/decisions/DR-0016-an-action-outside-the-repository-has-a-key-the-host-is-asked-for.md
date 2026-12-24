---
status: accepted
---
# DR-0016: An action outside the repository has a key the host is asked for

Accepted by an Automa maintainer on December 24, 2026 ("DR-0013 - DR-0016 er accepterede"). It was written with the restart step of the kernel trial.

## Context

A run can be interrupted at any moment, and it is taken up again by replaying its log ([DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md)). Work inside the repository can simply be done again. An action at a host cannot: a comment that was posted just before the process stopped, and never recorded, would be posted twice.

## Considered options

- **Record an event before the action and one after it.** A restart sees that an attempt was started. It still does not know whether the action happened, and every such step needs an extra state in its flow.
- **Give the action a key and ask the host for it.** Chosen.

## Decision

**Every step of every run has a key** that is the same each time the run is taken up in that step, and that nothing else has.

**Code that acts outside the repository asks the host for the key before it acts.** When the host already holds the result, the action is not performed again, and the result is recorded as found.

**The host decides whether the action happened.** The runtime keeps no record of its own of an attempt, so there is one source for the answer.

[How the kernel runs a flow](../kernel.md#taking-up-an-interrupted-run) describes the use.

## Consequences

- A restart never repeats an action the host already has, whether the run stopped before or after it.
- Every such action costs one more request to the host.
- A host adapter must be able to find what it published by a key, for example by a marker in the text of a comment. A host that cannot is not supported for that action.
- The log does not show that an attempt was interrupted, only that its result was found.
