---
status: accepted
---
# DR-0005: Native TypeScript on Node

Accepted by an Automa maintainer on December 23, 2026 ("native TypeScript er bedst når det ikke længere behøves at compile").

## Context

Automa must run on a developer's computer, in the cloud and in GitHub Actions, and a flow should be readable, typed and loadable without a build step. Node runs TypeScript files directly by removing the type annotations; this is stable from Node 24.12 and 25.2.

Python was considered as the alternative on December 24, 2026, because it is the more common language where the maintainer works. The comparison was made from knowledge of the two ecosystems; nothing was built in Python.

| Concern | TypeScript on Node | Python |
|---|---|---|
| A typed flow | States and events become types the editor checks, inferred from the event schemas | Validation at run time is as good, but static checking of a flow definition is weaker |
| The kernel | Built on XState ([DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md)) | No statechart library of the same maturity, so the kernel would be written by hand or rest on a weaker dependency |
| GitHub | An action runs directly on the runner's Node on every operating system, and GitHub's own libraries are TypeScript | An action needs a container, which runs on Linux only, or a setup and install step first |
| Build step | None; Node runs `.ts` files directly | None |
| Speed | Not a factor: a flow waits on agents, git and GitHub | Not a factor |
| Security | The same: neither language can run an untrusted flow safely, and both package registries have had compromised packages | The same |

The maintainer also prefers a strongly typed language, and has from personal experience seen Python code become hard to keep in order as a framework grows.

The cost of the choice is that a project writes its own flows in TypeScript, even when its team works in Python.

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
