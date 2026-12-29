# The software stack

What Automa is built with: the language, the dependencies, the tools it calls and the tools used to develop it. Each entry says what it is used for and where; the decision records give the reasons. A test fails when `package.json` holds a dependency this document does not list.

## The layers

```mermaid
flowchart TB
  F["Flows: src/flows"] --> R["Runtime: src/runtime"]
  F --> K["Kernel: src/kernel"]
  R --> K
  K --> X["XState"]
  F --> Z["Zod"]
  R --> Z
  R --> G["Git"]
  X --> N["Node"]
  Z --> N
```

| Layer | What it holds | What it may depend on |
|---|---|---|
| Kernel | The log, the replay, the run and the step runner ([how the kernel runs a flow](../kernel.md)) | XState and Node |
| Runtime | The code that performs effects in a repository, such as recording the candidate and running the checks | The kernel, Zod, Git and Node |
| Adapters | The code that connects the runtime to one agent harness or one host ([the harness adapters](../adapters.md)) | The runtime, Node and what it connects to |
| Flows | The flows Automa ships | The kernel, the runtime and Zod |

The kernel never imports from the runtime, an adapter or a flow, and a flow never imports from an adapter.

## Language and platform

| Technology | Used for | Reason |
|---|---|---|
| TypeScript | All code, including flows | [DR-0005: Native TypeScript on Node](../decisions/DR-0005-native-typescript-on-node.md) |
| Node 24.12 or newer | Runs the `.ts` files directly, without a build step. Its own test runner runs the tests | [DR-0005: Native TypeScript on Node](../decisions/DR-0005-native-typescript-on-node.md) |

## Dependencies

A dependency is something Automa needs when it runs. The bar for adding one is set in [DR-0004: Build a thin kernel on XState](../decisions/DR-0004-build-a-thin-kernel-on-xstate.md): mature, widely used, actively maintained, a close fit, and not one person's project. `package.json` holds the versions.

| Package | Used for | Used by | Reason |
|---|---|---|---|
| `xstate` | The statechart of a flow and its pure transition function | Kernel, flows | [DR-0004: Build a thin kernel on XState](../decisions/DR-0004-build-a-thin-kernel-on-xstate.md) |
| `zod` | The definitions of events, inputs and effect parameters, which give types, validation and JSON Schema | Runtime, flows | [DR-0014: Automa's own flows define their events with Zod](../decisions/DR-0014-automas-own-flows-define-their-events-with-zod.md) |

The kernel reads event definitions through the Standard Schema interface, which is a convention and not a package ([DR-0013: The kernel validates events through Standard Schema](../decisions/DR-0013-the-kernel-validates-events-through-standard-schema.md)).

## Tools Automa calls

A tool is a program that must be installed where Automa runs.

| Tool | Used for | Used by |
|---|---|---|
| `git` 2.41 or newer | Resolving names to commits, comparing a candidate with its base, and exporting the files of a commit. In the change flow also writing: the commits of the approved criteria and of a worker's changes, the branch of a change under `automa/`, bringing a change up to date with its base, and moving the base branch to an accepted change in the working tree that has it checked out | Runtime |
| `claude` | Claude Code, as an agent in a worker role. Needed only when a role is given to it | The Claude Code adapter |
| `opencode` | OpenCode, as an agent in a worker role. Needed only when a role is given to it | The OpenCode adapter |
| `gh` | The GitHub command line, for publishing an approval as a comment on a pull request. Needed only when a policy publishes to GitHub | The GitHub adapter |
| `powershell.exe` and `taskkill` on Windows, `ps` and `sysctl` on macOS | Finding and stopping the processes of a check or of an earlier attempt of a worker that writes. They come with the system. Linux needs none, because the runtime reads `/proc` | Runtime |

## Development dependencies

These are needed to work on Automa. A user of Automa does not need them.

| Package | Used for |
|---|---|
| `typescript` | Type checking only; it emits nothing during development |
| `@types/node` | The types of Node's own modules |
| `ajv` | Validating against JSON Schema in the tests that keep a documented format and the code in agreement |

## Development tools

| Tool | Used for |
|---|---|
| npm | Installing dependencies and running `npm run check` |
| GitHub Actions | Running the type check and the tests on Node 24 and 26: on Linux at every push and pull request, and on Windows and macOS only when the workflow is started by hand |

## Adding or replacing something

A new dependency or tool is a choice that the bar above applies to. It gets a decision record when it is a dependency of what Automa runs with, and a row in this document in every case.
