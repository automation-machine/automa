# The format of a run's log

A run's log is the ordered record of everything the run acted on. The state of the run is rebuilt from it, and a check can replay it without calling a worker. This document describes format 2 of the file. [DR-0012: A run's log is a file of JSON lines](../decisions/DR-0012-a-runs-log-is-a-file-of-json-lines.md) gives the reasons for the choice.

[How the kernel runs a flow](../kernel.md) describes how the log is used. A line is described by [run-log.schema.json](run-log.schema.json), a JSON Schema that any tool can validate against. A test keeps the schema, the example below and the code in agreement.

## The file

One file holds one run. It is kept in the repository as `.automa/runs/<run>.jsonl`, named after the identifier of the run. The text is UTF-8, and each line is one JSON object followed by a line feed.

```json
{"seq":0,"at":"2026-12-24T10:00:00.000Z","event":{"type":"run.started","format":2,"run":"5f0c2a8e-1c0b-4c57-9d53-2f4a1c7e9b10","flow":"review","version":"1","input":{"candidate":"abc123"}}}
{"seq":1,"at":"2026-12-24T10:00:07.412Z","event":{"type":"review.returned","candidate":"abc123"}}
```

| Field | Meaning |
|---|---|
| `seq` | The place of the event in the order of the run, counted from 0 |
| `at` | When the event was recorded, in UTC with milliseconds. It is recorded once and never read again from a clock |
| `event` | The event. `type` names it, and its other fields depend on the type |

A line has no other fields.

## The first event

The first line starts the run, and no later line does.

| Field of `run.started` | Meaning |
|---|---|
| `format` | The version of this format, `2` |
| `run` | The identifier of the run. Nothing else has it |
| `flow` | The identifier of the flow the run follows |
| `version` | The version of that flow, or `null` when the flow states none |
| `input` | What the run is about, as the flow defines it, or `null` |

## Events of the change flow about the inbox

The events of a flow are defined in its code. Two things are worth knowing when a log of the change flow is read:

- A run that was started for an item has `item` in the input of `run.started`, and `items.read` or `items.unavailable` after `base.recorded`. `items.read` holds the group and every item of it, and the reason it was taken up. An item that was put in with a reference to where it came from has it as `reference`, on one line, as `item.read` of the inbox flow and `place.read` of the place flow do. The field is left out otherwise, and logs of earlier runs have none.
- The result of a review may have `repeated`: the name, kind and text of each item its findings name under `repeats`. The runtime writes it. It is left out when they name none, and logs of earlier versions have none.

## A failed task

The runtime records `task.failed` when a worker's task gave no valid result.

| Field of `task.failed` | Meaning |
|---|---|
| `worker` | Who was given the task; see below |
| `role` | The role the task was for |
| `reason` | `invalid-result` when the worker returned a result that was not valid, `other-input` when the result named other inputs than the task gave, `worker-failed` when the worker returned none |
| `issues` | What was wrong, as a list of texts |

## The worker

The result of a task, and a failed task, carry `worker`: who performed it. The runtime sets the field; a flow cannot define it and a worker cannot state it.

| Field of `worker` | Meaning |
|---|---|
| `name` | The name the configuration gives the worker |
| `harness` | What runs it, such as `claude-code`, `opencode` or `simulated` |
| `model` | The model the configuration names for it, or `null` when it names none |

## The models a harness reported

The result of a task, and a failed task, carry `reportedModels` beside `worker`: the names of the models the harness reported for that task, as it wrote them, or `null` when the runtime received no report. `worker.model` stays what the configuration names, so a line shows what was asked for and what was reported. The runtime sets the field; a flow cannot define it and a worker cannot state it.

It is a list because one session can use more than one model, such as a small one for side work, and the log does not guess which of them did the work. It is `null` when the harness reports no model, when the task was stopped or ran out of time before a report, and when the worker has no harness. The names are not verified, and [the harness adapters](../adapters.md#the-models-a-harness-reports) says what each harness reports and what a name can show.

Added on January 1, 2027 within format 2. A line without the field stays valid and is replayed as before. It means that nothing was recorded, which is not the same as `null`. An earlier runtime refuses an event with the field, so no reader misreads it.

## What a task used

The result of a task, and a failed task, can carry `usage`: what the harness of the worker reported that the task used. The runtime sets the field when the harness reports anything; a flow cannot define it. A task that was stopped or ran out of time has none. It is there so that a project can see what its runs cost and compare workers ([the goal of measuring a setup](../goals/a-project-can-measure-and-improve-its-setup.md)).

| Field of `usage` | Meaning |
|---|---|
| `cost` | The cost in US dollars, or `null` when the harness reported none |
| `input` | The tokens that were read and not taken from a cache, or `null` |
| `output` | The tokens that were written, with those of the reasoning, or `null` |
| `cached` | The tokens that were read from a cache, or `null` |

The numbers are what the harness says and are not verified. Under a subscription the cost is what the same use would cost by the token, not what was paid. Added on December 27, 2026 within format 2: an earlier runtime refuses an event with the field, so no reader misreads it.

## A judge's answer

The runtime records `decision.answered` when a judge, or the policy, answers a decision request.

| Field of `decision.answered` | Meaning |
|---|---|
| `request` | The decision request that was answered, in full. [How the kernel runs a flow](../kernel.md#a-control-point) describes its fields |
| `option` | The id of the option that was chosen |
| `by` | Who answered: a `kind`, which is `person`, `agent` or `policy`, a `name`, and for a person `recognized` |
| `through` | How the answer arrived, such as a command or a policy |
| `reason` | Why the option was chosen |

`by.recognized` says how a person was recognized. An agent and a policy do not have it. A person's answer without it counts as declared.

| `how` | Other fields of `recognized` |
|---|---|
| `declared` | `from`: where the name came from, which is `git`, `by` (given with `--by`) or `nowhere` (the name is then `unknown`) |
| `verified` | `verifier`: who verified the person. `right`: the right they had there. `where`: where the answer is |

A request whose policy requires a verified person has `person` set to `verified`, and a declared answer to it makes the log invalid ([a control point](../kernel.md#a-control-point)). A reader cannot tell whether a `verified` answer was verified.

Both fields were added on January 1, 2027 within format 2: they are left out where they are not used, and an earlier runtime refuses an event that has one.

## Other events

Every other event is defined by the flow, which gives each event type one definition of its fields. An event the flow does not define is not recorded.

## Writing

- An event is recorded only when it is valid by its definition and the flow allows it in the current state.
- An event is recorded when its line is complete. The writer appends the line with its line feed and asks the operating system to store it before the runtime acts on the event.
- An event holds only what JSON can record. A value that would be lost or changed when written, such as `undefined`, a date object or `NaN`, is refused before anything is written.
- A log has one writer at a time. A writer appends only when the file is as it left it, and stops with an error otherwise.

## Reading

- A final line without a line feed was interrupted and was never recorded. A reader ignores it, and the next writer removes it.
- Everything else that is wrong makes the log invalid: a line that is not JSON, a line that does not match the schema, and a `seq` that is not the next number. The reader names the line. Nothing is skipped or repaired.

## Replaying

A replay takes the flow and the lines and returns the state of the run and, for each event, the transition it caused and the effects the new state asked for. It performs none of them.

A replay refuses a log when:

- the format is not one the runtime reads,
- the flow or its version is not the one the run started on,
- an event is not valid by its definition,
- an answer is not for the decision request of the state it arrives in,
- an event is one that the flow does not allow in the state it arrives in, or
- an event follows a final state.

## What the schema does not state

The schema describes one line and the three events of the runtime. It cannot state that `seq` counts up without a gap, or that the flow allows each event; the reader and the replay check those. The fields of a flow's own events are described by that flow's definitions.

## Changing the format

Format 2 is from December 25, 2026: each option of a decision request says what speaks for and against it. A log in format 1 can still be read as text, and it is not replayed.

A change that an existing reader would misread gets a new format number. A runtime refuses a format it does not read, so an old log is never read by the wrong rules.

Since December 26, 2026 a decision request may have no recommendation (`null`). The format number is unchanged, because no reader can misread it: an earlier runtime refuses such an event, and it only meets one in the log of the inbox flow, of the place flow, or of the suggestion flow that came before them, each of which it refuses as a flow it does not have.
