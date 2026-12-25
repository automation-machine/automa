---
status: accepted
---
# DR-0002: Automa owns changes and specs, without a change engine

Accepted by an Automa maintainer on December 23, 2026 ("Jeg vil droppe OpenSpec").

## Context

The predecessor ran on OpenSpec as its change engine: OpenSpec owned the format of changes and specs and the order of the planning artifacts, and Automa attached at its hook points. OpenSpec's workflows are skills that an agent runs, which is the control that [DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md) takes away from the agent. Keeping OpenSpec under a runtime would leave two models of status and dependencies and an adapter to maintain for each OpenSpec version.

## Considered options

- **Keep OpenSpec and wrap its commands in the runtime.** Reuses its artifacts. Automa would maintain the same graph in two places and follow every OpenSpec release.
- **Run standalone with an optional OpenSpec adapter.** Keeps a migration path, at the cost of an adapter before any project needs it.
- **Own changes and specs, with no change engine.** Chosen.

## Decision

Automa has no change engine underneath it. It owns the format of what its flows track: changes, specs, acceptance criteria, decisions and evidence.

Spec-driven development with change proposals is one flow that Automa ships. It may take from OpenSpec what works well there: a proposal, spec changes, a design and tasks, and accepted specs kept per capability. Automa does not become a new OpenSpec: that OpenSpec has an artifact is no reason to add it, and a project can use flows that involve no spec at all.

Formats stay readable and documented, so a project's knowledge remains usable without Automa ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)).

## Consequences

- Automa needs no adapter and no minimum OpenSpec version, and it does not have to follow OpenSpec's releases.
- Automa must define and maintain its own formats for changes and specs. They are designed with the change flow, not before it.
- A project that uses OpenSpec today cannot adopt Automa by installing schemas. Importing an OpenSpec project is a migration that is designed when a project needs it.
- The predecessor's hook points, schemas and lifecycle actions have no successor here.
