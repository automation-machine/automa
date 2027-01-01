# Automa

Automa automates known processes. A known process is written as a flow, and the first scenario is software development, which a software factory executes. A flow is a program-controlled route through a piece of work: a runtime decides which step is allowed next, calls an agent or a person for the work inside the step, runs the required checks itself, and records each transition. Agents and models can be replaced without changing the rules of the flow.

**Status.** This repository started from scratch on December 23, 2026, and there is no release yet. The first flow works: it runs the checks of a project, has an agent in Claude Code or OpenCode review a change, and asks a judge to approve it. A run can be interrupted at any step and taken up again. An approval can be published as a comment on a GitHub pull request, and `automa check` tells whether a change was approved before it is integrated. Automa reviews its own changes with this flow. The next flow, which also plans and makes a change, [is built](docs/change-flow.md): on December 28, 2026 agents planned, made and reviewed a first real change to Automa through it, and a person approved the plan. Every reviewer is asked what would make the process better. Those suggestions, what is put in by hand or by a program and what reviews of integrated changes found are listed in [one inbox](docs/commands.md#the-inbox), where a judge takes each up, drops it or puts it off.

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
| [The change flow, step by step](docs/flows/change.md) | The flow that plans and makes a change, as a diagram generated from its code |
| [The inbox flow](docs/flows/inbox.md) | The flow in which a judge takes up, drops or puts off an item of the inbox |
| [The intake flow](docs/flows/intake.md) | The flow that puts an idea, a task, an issue or a learning into the inbox |
| [The place flow](docs/flows/place.md) | The flow in which a judge gives an item that was taken up its place in the order of the work |
| [The format of the milestones](docs/formats/milestones.md) | How an owner states the milestones, the document that frames the order of the work |
| [Making a change](guide/making-a-change.md) | The guide for a user: from a request to an integrated change, with what you are asked and how you answer |
| [The commands](docs/commands.md) | What a person types to start a run, answer a decision request and check a candidate |
| [The harness adapters](docs/adapters.md) | How an agent in Claude Code or OpenCode takes a worker role, and what the runtime does around it |
| [The integration check](docs/integration-check.md) | The command a project runs before a candidate is integrated, with an example for GitHub Actions |
| [The change flow](docs/change-flow.md) | The next flow, from a request to an integrated change: the design and how far it is |
| [The five tasks of a host](docs/host-tasks.md) | The design for what happens around a flow, on the user's computer and with a provider such as GitHub: not built |
| [The kernel and its first trial](docs/kernel-trial.md) | The plan for the first code and what its trial showed |
| [Decisions](docs/decisions/README.md) | The choices behind the design, each with its reasons |
| [Glossary](docs/glossary.md) | The words Automa uses, each defined once |

## Predecessors

Automa replaces two earlier attempts. Both stay available as sources of behavior and lessons; nothing is copied from them unchanged ([DR-0006: Start from scratch and cover what Cliewen does](docs/decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)).

- [automation-machine/openspec-schemas](https://github.com/automation-machine/openspec-schemas): Automa as custom schemas and a CLI on top of OpenSpec.
- [cliewen/cliewen](https://github.com/cliewen/cliewen): the Go tool that came first.

## License

MIT. See [LICENSE](LICENSE).
