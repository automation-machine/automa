---
status: accepted
---
# DR-0014: Automa's own flows define their events with Zod

Accepted by an Automa maintainer on December 24, 2026 ("DR-0013 - DR-0016 er accepterede"). It was written with the PR review flow.

## Context

[DR-0013: The kernel validates events through Standard Schema](DR-0013-the-kernel-validates-events-through-standard-schema.md) keeps the kernel free of a schema library and leaves the choice to each flow. The flows Automa ships, and the runtime code that performs their effects, need one.

[DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md) asks that a dependency is mature, widely used, actively maintained and not one person's project. Assessed on December 24, 2026 from their documentation and package pages; the libraries were not compared in use.

| Candidate | Assessment |
|---|---|
| [Zod](https://zod.dev) | The most widely used. Gives TypeScript types, validation and JSON Schema from one definition, and follows Standard Schema. No dependencies of its own. One person publishes it |
| [Valibot](https://valibot.dev) | Smaller and modular, follows Standard Schema. Less widely used, and also led by one person |
| [ArkType](https://arktype.io) | Follows Standard Schema. Definitions are written in its own string syntax. Less widely used |
| Ajv with hand-written JSON Schema | The schema is the source. Types must be derived by another tool, and definitions are verbose to write in a flow |

## Decision

Automa's own flows and the runtime code beside them define their events with Zod. Zod becomes Automa's second dependency, next to XState.

Zod does not fully meet the bar of DR-0004, because one person publishes it. It is accepted because the kernel does not depend on it: replacing it means rewriting the event definitions of Automa's flows, and changes neither the kernel, nor a log, nor a project's own flows.

## Consequences

- A project that writes its own flow may use Zod or any other library that follows Standard Schema.
- Event definitions written with Zod are the place where Automa's flows are tied to the library. They are kept free of features that have no JSON Schema, so the documented format stays complete.
- If Zod stops being maintained, the definitions are rewritten for another library.
