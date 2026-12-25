---
status: accepted
---
# DR-0003: Flows are the backbone

Accepted by an Automa maintainer on December 23, 2026 ("flows er backbone"). It carries over the predecessor's choice of December 18, 2026.

## Context

A process that exists only as prose cannot be run, checked or changed deliberately. People who discuss Automa need something specific to point at, and a software factory needs a route that is written down and has a version.

## Decision

**Automa is built around its flows.** A flow is a fixed route that everyone can see: its steps, their order and the control points where a judge decides. A change to how Automa works starts as a change to a flow.

**Each flow is defined once, in its own file.** The runtime executes that definition. The diagram and any guidance for a worker are generated from it and never written by hand, so the documentation cannot drift from what runs.

**There are two kinds of flows.**

| Kind | What it describes | Example |
|---|---|---|
| Lifecycle | The states one thing can be in and the transitions allowed between them | A change, a decision request |
| Workflow | What workers and judges do; it moves things through their lifecycles | Delivery, PR review, release |

A workflow can only do what the lifecycles of its things allow.

**Every flow is simple.** A top-level flow shows a few large steps. A step that needs detail is a subflow, a flow of its own. A flow that becomes complicated is split or rethought. Every flow has a start and final states whose names say how it ended, such as `integrated` or `rejected`.

**A project can write its own flows.** Automa ships flows for common ways of working, and a project may add or replace them. A flow has a version, and a run records which version it followed.

## Consequences

- A discussion about Automa becomes a discussion about a step in a flow.
- A feature that is not a flow, such as a documentation check, is described at the step where it acts.
- The format of a flow file is chosen in [DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md).
