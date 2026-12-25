# Automa

Automa is a machine for turning human intent into autonomous, verifiable execution. It runs intellectual work as flows, and software development is one of the first kinds of work it is used for. A flow is a program-controlled route through a piece of work: a runtime decides which step is allowed next, calls an agent or a person for the work inside the step, runs the required checks itself, and records each transition. Agents and models can be replaced without changing the rules of the flow.

**Status.** This repository started from scratch on December 23, 2026. The kernel passed its first trial on December 24, 2026. It holds the foundation documents and the first parts of the kernel: the log of a run, its replay, a step runner, and a PR review flow that runs with a simulated worker and a simulated host from the recorded candidate to a published approval, and survives an interruption at any step. `automa check` reads the logs of runs before a candidate is integrated. Adapters let Claude Code or OpenCode take the reviewer role, and commands start a run and record a person's answer. An approval is published as a comment on a GitHub pull request. There is no release.

## Working on Automa

Automa needs Node 24.12 or newer and has no build step.

```sh
npm install
npm run check
```

`npm run check` runs the type check and the tests. `npm test` runs the tests alone.

## Where to start

| Document | What it tells you |
|---|---|
| [Vision](docs/vision.md) | What Automa is, whom it serves and what is out of scope |
| [Goals](docs/goals/README.md) | The outcomes Automa is built for, each with who wants it and what success looks like |
| [Strategy](docs/strategy.md) | The order of the work and what comes from the predecessors |
| [The software stack](docs/architecture/stack.md) | The language, the dependencies and the tools, each with what it is used for |
| [How the kernel runs a flow](docs/kernel.md) | The kernel as it is built so far: flows, effects, tasks, results and runs |
| [The PR review flow](docs/flows/pr-review.md) | The first flow, as a diagram generated from its code |
| [The commands](docs/commands.md) | What a person types to start a run, answer a decision request and check a candidate |
| [The harness adapters](docs/adapters.md) | How an agent in Claude Code or OpenCode takes a worker role, and what the runtime does around it |
| [The integration check](docs/integration-check.md) | The command a project runs before a candidate is integrated, with an example for GitHub Actions |
| [The change flow](docs/change-flow.md) | The next flow, from a request to an integrated change: the design and how far it is |
| [The kernel and its first trial](docs/kernel-trial.md) | The plan for the first code: what is built, the cases it must pass and the order |
| [Decisions](docs/decisions/README.md) | The choices behind the design, each with its reasons |
| [Glossary](docs/glossary.md) | The words Automa uses, each defined once |

## Predecessors

Automa replaces two earlier attempts. Both stay available as sources of behavior and lessons; nothing is copied from them unchanged ([DR-0006: Start from scratch and cover what Cliewen does](docs/decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)).

- [automation-machine/openspec-schemas](https://github.com/automation-machine/openspec-schemas): Automa as custom schemas and a CLI on top of OpenSpec.
- [cliewen/cliewen](https://github.com/cliewen/cliewen): the Go tool that came first.

## License

MIT. See [LICENSE](LICENSE).
