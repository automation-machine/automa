---
status: accepted
---
# DR-0005: Native TypeScript on Node

Accepted by an Automa maintainer on December 23, 2026 ("native TypeScript er bedst når det ikke længere behøves at compile").

## Context

Automa must run on a developer's computer, in the cloud and in GitHub Actions, and a flow should be readable, typed and loadable without a build step. Node runs TypeScript files directly by removing the type annotations; this is stable from Node 24.12 and 25.2.

## Decision

**Automa is written in TypeScript and runs on Node without a compile step.** Development, tests and the runtime run `.ts` files directly.

**A flow is a TypeScript file.** A project's own flow files are loaded by the runtime as they are. Automa introduces no YAML format and no DSL for flows; one is considered only when several real flows show the need.

**The minimum is Node 24.12.**

**Only syntax that can be erased.** The code uses no `enum`, `namespace` or parameter properties, and `tsconfig.json` sets `erasableSyntaxOnly` and `verbatimModuleSyntax` so the compiler reports a violation. The TypeScript compiler is used for type checking only.

**The npm package is published as JavaScript.** Node does not remove types from files under `node_modules`, and its documentation says this will not change. A release therefore has a build step that emits `.js` and `.d.ts` files; nothing else does.

**Existing tools in other languages stay where they work.** A flow step may call a Python script or any other program.

## Consequences

- A flow definition gets types and editor support, and a flow can be tested like any other module.
- A project needs Node 24.12 or newer wherever Automa runs, including its CI.
- A flow file is code, so a flow from an untrusted source must be reviewed like code before it runs.
