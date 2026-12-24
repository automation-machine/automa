---
status: accepted
---
# DR-0004: Build a thin kernel on XState

Accepted by an Automa maintainer on December 23, 2026 ("OK. Vi er enige.").

## Context

[DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md) needs a runtime. An Automa maintainer does not want to build a framework that already exists, and set the bar for adopting one: it is mature, widely used, actively developed and corrected, and a close fit for Automa's use. A project maintained by one person does not qualify as a base.

Candidates were assessed on December 23, 2026 from their documentation and from secondary sources; none was run.

| Candidate | What it is | Why it does not qualify |
|---|---|---|
| [Archon](https://github.com/coleam00/archon) | YAML graphs of deterministic and AI nodes for coding agents | Before version 1, rewritten once, breaking changes between versions; runs on Bun; a YAML format |
| [Attractor](https://factory.strongdm.ai/products/attractor) | A specification for agent pipelines as graphs | A specification without code; the TypeScript port is one person's project |
| [Atomic](https://deepwiki.com/flora131/atomic/12-workflow-sdk) | A TypeScript SDK where each stage is an agent session | Not mature; runs its stages in tmux, which Windows lacks |
| [agent-workflow](https://github.com/carlosmartinezt/agent-workflow) | A small Node runner for code steps and prompt steps | One person's project |
| Temporal, Restate, DBOS | Durable execution | Need a server or Postgres, and do not address agents, evidence or judges |

What none of them covers is Automa's own subject: evidence bound to a candidate, a policy the worker cannot write, judges as control points and decisions that can be replayed.

## Decision

Automa builds its own runtime as a thin kernel, on [XState](https://stately.ai/docs), which meets the bar as a library: it is mature, widely used and maintained by a company.

**A flow is a statechart in XState's machine format.** XState's transition function is pure: a machine, a state and an event give the next state. That is the guarantee of DR-0001.

**The kernel adds three things:** an append-only event log from which the state of a run is rebuilt, a step runner that performs the effect of a state, such as calling a worker or running a check, and returns its result as an event, and the binding of evidence ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)).

**The kernel stays inside Automa.** It becomes a framework of its own only when a second and third flow show which parts are generic. The working name "Fabric" is not used: it is taken by several well-known products.

**One trial proves it before more is built.** The PR review trial in [the strategy](../strategy.md#the-first-trial) is the kernel's acceptance test. If the trial shows that XState does not fit, this record is amended before more flows are written.

**The trial showed that XState fits, used for one thing.** Amended on December 24, 2026. The kernel uses the statechart and its pure transition function, and nothing else of XState. A flow that uses XState's own actors, delays or messages is refused: they put objects in the state that a replay cannot compare, and they would run outside the runtime's control. Whatever takes time or acts outside the statechart is an effect that the runtime performs and returns as an event.

## Consequences

- Automa depends on one mature library for the part where correctness matters most, and writes the rest itself.
- Standard tooling for XState, such as visualizers and model-based testing, works on Automa's flows.
- A flow cannot use everything XState offers. A time limit, for example, is an event the runtime sends, not a delayed transition.
- A candidate framework that later meets the bar is a reason to reopen this record.
