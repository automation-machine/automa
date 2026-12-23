# The format of a run's log

A run's log is the ordered record of everything the run acted on. The state of the run is rebuilt from it, and a check can replay it without calling a worker. This document describes format 1 of the file. [DR-0012: A run's log is a file of JSON lines](../decisions/DR-0012-a-runs-log-is-a-file-of-json-lines.md) gives the reasons for the choice.

The code is in `src/kernel/log.ts` and `src/kernel/replay.ts`. A line is described by [run-log.schema.json](run-log.schema.json), a JSON Schema that any tool can validate against. A test keeps the schema, the example below and the code in agreement.

## The file

One file holds one run. The text is UTF-8, and each line is one JSON object followed by a line feed.

```json
{"seq":0,"at":"2026-12-24T10:00:00.000Z","event":{"type":"run.started","format":1,"flow":"review","version":"1","input":{"candidate":"abc123"}}}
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
| `format` | The version of this format, `1` |
| `flow` | The identifier of the flow the run follows |
| `version` | The version of that flow, or `null` when the flow states none |
| `input` | What the run is about, as the flow defines it, or `null` |

## Writing

- An event is recorded when its line is complete. The writer appends the line with its line feed and asks the operating system to store it before the runtime acts on the event.
- An event holds only what JSON can record. A value that would be lost or changed when written, such as `undefined`, a date object or `NaN`, is refused before anything is written.
- A log has one writer at a time.

## Reading

- A final line without a line feed was interrupted and was never recorded. A reader ignores it, and the next writer removes it.
- Everything else that is wrong makes the log invalid: a line that is not JSON, a line that does not match the schema, and a `seq` that is not the next number. The reader names the line. Nothing is skipped or repaired.

## Replaying

A replay takes the flow and the lines and returns the state of the run and, for each event, the transition it caused and the names of the effects the new state asked for. It performs none of them.

A replay refuses a log when:

- the format is not one the runtime reads,
- the flow or its version is not the one the run started on,
- an event is one that the flow does not allow in the state it arrives in, or
- an event follows a final state.

## What the schema does not state

The schema describes one line. It cannot state that `seq` counts up without a gap, or that the flow allows each event; the reader and the replay check those.

The fields of each event type other than `run.started` are not described yet. Each event type gets one definition when the kernel has a worker to return results ([the kernel and its first trial](../kernel-trial.md), step 3).

## Changing the format

A change that an existing reader would misread gets a new format number. A runtime refuses a format it does not read, so an old log is never read by the wrong rules.
