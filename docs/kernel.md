# How the kernel runs a flow

The kernel is the smallest part of the runtime: it keeps the log of a run, decides from the flow which step is allowed next, hands a worker the task of that step and records what came back. This document describes the kernel as it is built so far. [The kernel and its first trial](kernel-trial.md) lists what is still to come.

## One step

```mermaid
flowchart TB
  S["Runtime: rebuilds the state from the log"] --> E["Runtime: reads the effect the state asks for"]
  E -- "no effect" --> Q(["waits for an event from outside"])
  E -- "a task" --> W["Worker: performs the task and returns a result"]
  W --> V["Runtime: validates the result against the event the task named"]
  V -- "valid" --> R["Runtime: records the event and takes the transition"]
  V -- "not valid, or the worker failed" --> F["Runtime: records task.failed and takes the transition"]
  R --> E
  F --> E
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  class S,E,V,R,F runtime
  class W worker
```

The loop ends when the flow reaches a final state.

## A flow

A flow is a TypeScript file that gives the kernel two things: an XState statechart, and one definition of each event the flow accepts.

- **The statechart** has an identifier and a version. A run records both when it starts and is replayed only against the same ones.
- **An event definition** describes the fields an event has beside its `type`. The kernel validates every event against its definition before it records it, and again in a replay. An event the flow does not define is refused.

A definition is any validator that follows [Standard Schema](https://standardschema.dev), so the kernel depends on no schema library ([DR-0013: The kernel validates events through Standard Schema](decisions/DR-0013-the-kernel-validates-events-through-standard-schema.md)). The same definition gives the TypeScript type of the event, its validation and, where the library supports it, its JSON Schema.

## Effects

A state asks the runtime for work through an effect: an entry action with a name and parameters. The statechart's transition function returns effects as data, and the runner performs them. A state asks for at most one effect.

A flow starts nothing itself. A statechart that uses XState's own actors, delays or messages is refused, because the runtime would not control them and a replay could not compare them.

The kernel performs one effect so far.

| Effect | What the runtime does |
|---|---|
| `task` | Hands the task to the worker that takes its role, and records the result |

A state that asks for nothing waits. The run continues when an event arrives from outside, such as a judge's answer.

## A task

| Field | Meaning |
|---|---|
| `role` | Who the task is for, such as `reviewer`. Configuration maps a role to a worker |
| `objective` | What the worker is to achieve |
| `inputs` | What the worker works from |
| `permissions` | What the worker may do, such as `read` |
| `result` | The event that a valid result becomes |

The worker also receives `form`: the JSON Schema of that event's fields, which is the form its result must have. A worker gets a copy of the task, so it cannot change what the runtime holds.

## A result

A result is data. The runner makes it an event only when it is valid:

- The task names the event. A worker cannot choose another by returning a `type`.
- A result that is not valid by the event's definition is recorded as `task.failed` with reason `invalid-result` and what was wrong.
- A worker that fails is recorded as `task.failed` with reason `worker-failed`.

The flow decides what a failure leads to. It counts failures in its own state and moves to a final state when the attempts are used up, so the limit is visible in the statechart and in the log.

A role without a worker, a task that is not valid, and an effect the runtime cannot perform are faults in the flow or the configuration. The runner stops with an error and records nothing.

## A run

The state of a run is what its log replays to. The only way to change it is to record an event, and an event is recorded only when it is valid and the current state allows it; otherwise it is refused and nothing is written. A run that was interrupted is taken up by replaying its log, and the effect of its current state is performed again.

[The format of a run's log](formats/run-log.md) describes the file.

## A simulated worker

A simulated worker returns what a script says, turn by turn. The tests use it to make a worker misbehave in a known way, so the control rules are proven without a model ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)).

## Where the code is

| File | What it holds |
|---|---|
| `src/kernel/log.ts` | Appending to and reading a log |
| `src/kernel/flow.ts` | A flow, its event definitions, the task and the events of the runtime |
| `src/kernel/replay.ts` | Rebuilding the state and the decisions from a log |
| `src/kernel/run.ts` | Starting and resuming a run, and recording an event |
| `src/kernel/runner.ts` | The step runner |
| `src/kernel/simulated.ts` | The simulated worker |
