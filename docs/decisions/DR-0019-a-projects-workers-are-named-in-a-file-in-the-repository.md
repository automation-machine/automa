---
status: accepted
---
# DR-0019: A project's workers are named in a file in the repository

Accepted by an Automa maintainer on December 24, 2026 ("ja til begge"), after a review had been run from the command line with a real agent. It was written with the commands that start and answer a run.

## Context

A flow names a role, and configuration maps the role to a harness and a model ([DR-0010: Agents are replaceable workers](DR-0010-agents-are-replaceable-workers.md)). A project needs a place to say which harness and model it uses, where a team can see it and change it like anything else it agrees on.

## Considered options

- **In the policy.** One file for a flow. The policy is read from the base because a candidate must not loosen the rules it is judged by; who does the work is not such a rule.
- **In a file on each user's computer.** Fits that agents and keys are installed per computer. The project then cannot say or see what reviews its changes.
- **In a file in the repository, read from the working tree.** Chosen.

## Decision

**A project names the worker of each role in one JSON file in the repository**, described by a JSON Schema generated from the code.

**The file is read from the working tree, not from the base.** A worker is never trusted: the runtime validates every result and verifies what the worker was allowed to do, whoever it was. A candidate that changes the file therefore cannot pass anything the policy would stop.

**The log records which worker performed each task**, so the file does not have to be kept to explain a run.

[The commands](../commands.md) names the file and shows an example.

## Consequences

- Changing the agent or the model of a role is a change to one file, with no change to a flow or a policy.
- Everyone who runs a flow in the project needs the named harness installed. A file on the user's computer that overrides a role is a later addition if a team needs it.
- A role the file does not name is a fault when a run reaches it. The run stays in its state and is taken up when the file names the role.
- Amended on December 28, 2026 for the change flow: it checks before the planning that every role it needs has a worker, and the fault names all that are missing. A role without a worker is so found before any work is done, not when the run reaches it.
