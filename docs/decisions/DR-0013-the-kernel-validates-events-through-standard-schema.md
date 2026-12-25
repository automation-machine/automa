---
status: accepted
---
# DR-0013: The kernel validates events through Standard Schema

Accepted by an Automa maintainer on December 24, 2026 ("DR-0013 - DR-0016 er accepterede"). It was written with the step runner.

## Context

A worker's result comes back as data that the runtime validates ([DR-0010: Agents are replaceable workers](DR-0010-agents-are-replaceable-workers.md)), and a valid result becomes an event in the log. Each event type therefore needs a precise definition. Three things describe an event: its TypeScript type in the flow, its validation in the runtime and its JSON Schema as the documented format ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)). Written separately, they drift apart.

XState is the kernel's only dependency, and [DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md) sets a high bar for adding one. The widely used schema libraries each have one main maintainer.

## Considered options

- **Write three descriptions of each event by hand.** No dependency. They drift.
- **Make one schema library a dependency of the kernel.** One definition gives all three. Every project that writes a flow must use that library, and the kernel rests on it.
- **Write a validator in the kernel.** No dependency. Automa would build what already exists.
- **Accept any validator that follows Standard Schema.** Chosen.

## Decision

**Each event type has one definition, given by the flow.** The type, the validation and the JSON Schema of the event all come from it.

**The kernel reads a definition through the [Standard Schema](https://standardschema.dev) interface.** It depends on no schema library. A flow uses the library its authors choose, and that library is a dependency of the flow.

**The events of the runtime itself are validated by the kernel's own code** and described by the schema of the log format, with a test that keeps the two in agreement.

[How the kernel runs a flow](../kernel.md) describes the use.

## Consequences

- XState stays the kernel's only dependency.
- A flow can change its schema library without a change to the kernel or to the log.
- Automa's own flows must still choose a library. That choice is made with the PR review flow and can be changed later at the cost of rewriting the definitions.
- A definition that validates asynchronously is refused, because a replay computes without waiting.
- An event that a task is bound to must declare a field for each bound input. Where a definition gives a JSON Schema, the kernel refuses one that leaves the field out, even if it would let unknown fields through, because the documented format must say what a result is about.
- A JSON Schema is available only where the chosen library provides one through the interface.
