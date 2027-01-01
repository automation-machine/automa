---
status: proposed
---
# DR-0035: A policy names what a check may see

Proposed on January 1, 2027, with the change that built it.

## Context

The checks of a candidate, and the commands of the controlled faults, run code that the candidate wrote. They were given the whole environment of the runtime, which on a computer that runs them for a provider holds the key of the model and the token of the provider ([DR-0033: A project chooses who does each of the five tasks of a host](DR-0033-github-is-the-first-host-that-carries-a-whole-flow.md)). With the token of the provider a candidate could go around the steps that are meant to hold it back.

## Considered options

- **The policy names what a check may not see.** No project has to change anything. A key nobody thought of is handed out, and nothing shows it.
- **Each check names its own variables.** A token could go to the install and not to the tests. The separation is weak, since the checks share a checkout and a user, and the names are repeated.
- **Run the checks in a container or as another user.** It closes more, and needs what not every computer has.
- **The runtime gives a short list of common variables, and the policy names the rest.** Chosen.

## Decision

**A command that runs on a candidate is given what is named and nothing else.** The runtime gives the few variables that every program needs, and the policy of the flow names what its commands may see beside them. It does not say what they may not see.

**A policy holds names and never values**, because it is committed and recorded in the log.

[The spec of the environment of the checks](../specs/check-environment.md) and [How the kernel runs a flow](../kernel.md#checks-and-evidence) say which variables are common and how a name is matched.

## Consequences

- A key that nobody named is not handed to a candidate.
- A project whose checks need another variable sees them fail until its policy names it. A run follows the policy of its base, so the name has to be on the base before the check can pass.
- A candidate can read what the policy names, and what a check prints of it is committed with the log.
- **This does not isolate a check.** It runs as the same user as the runtime. On Linux, hostile code can read the environment of the runtime's process through `/proc`, and on every system it can read login files below the home directory. Checking a stranger's code where a key is also needs another user, a container, or a job without the keys.
