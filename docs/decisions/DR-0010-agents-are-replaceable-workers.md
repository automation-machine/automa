---
status: accepted
---
# DR-0010: Agents are replaceable workers

Accepted by an Automa maintainer on December 24, 2026 ("Jeg accepterer DR-0007 - 0010"), after the PR review trial; the parts the trial did not prove are named under the consequences. Proposed on December 23, 2026. It rewrites the predecessor's Decision 060, under which Automa did not know who did the work.

## Context

The predecessor did not know who did the work. It saw only what its commands recorded and what was left in the repository, and the user's agent host drove the work. With [DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md), the runtime hands out the tasks, so it must be able to reach a worker. The aim behind the old record still holds: agents and models are replaced often, and the rules of a flow must not change when they are.

## Decision

**A worker is whoever performs the task inside a step:** a person, an agent in any harness, or a program.

**The runtime talks to a worker through one contract.** A task tells the worker what to achieve, from what, with which permissions and in which form to answer. The result comes back as data that the runtime validates, including its references to the input it was given. [How the kernel runs a flow](../kernel.md#a-task) describes the task.

**A flow names a role, not a product.** A step asks for a reviewer or an implementer. Configuration maps the role to a harness and a model, such as Claude Code, Codex CLI or a person. Changing the mapping does not change the flow or its policy. The run's log records which worker performed each task, including the harness and model of an agent.

**A project can compare workers.** A suite of workers does the same work in separate runs of the same flow version, from the same base and inputs, with a different role mapping in each. The runs are compared on their check results, their judges' decisions, time and cost. At most one of the candidates is integrated.

**A judge in a comparison does not see who did the work.** The decision requests of the compared runs leave out the worker, its harness and its model, so a judge cannot favor a known name. The log of each run still records the worker, and the comparison joins the two after the judges have answered.

**Harness adapters are thin and outside the kernel.** An adapter starts a harness or serves it a task and returns the result. No flow, check or decision depends on a feature that only one harness has.

**A simulated worker is a first-class worker.** Flows are tested with scripted workers, so the control rules are proven without model access.

**A check never assumes that a worker followed its instructions.** The runtime looks at the result and at the evidence it produced itself.

## Consequences

- A project can change its agent or model and keep its flows, policies and records.
- Automa must maintain an adapter for each harness it supports. The first two are for Claude Code and OpenCode.
- Comparing workers needs no mechanism of its own in the kernel beyond a decision request that can leave out the worker, but each run adds cost. A candidate can still reveal its worker through its style, so the blinding reduces bias without removing it. Agents vary from run to run, so one run per worker does not show which is better.
- A person can take any worker role, so a flow runs before any agent is connected.
- Whether the runtime starts a worker or a worker fetches a task from a queue is left to the adapter.
- The PR review trial proved the contract, the role, the validation of a result and the simulated worker ([the kernel and its first trial](../kernel-trial.md#what-the-trial-showed)). Adapters for Claude Code and OpenCode then proved the adapter and the worker recorded in the log with its harness and model ([the harness adapters](../adapters.md)). The mapping of a role to a harness is a file in the repository ([DR-0019: A project's workers are named in a file in the repository](DR-0019-a-projects-workers-are-named-in-a-file-in-the-repository.md)). Two parts are decided and not yet proven: a comparison of workers with judges who do not see who did the work, and a person in a worker role.
