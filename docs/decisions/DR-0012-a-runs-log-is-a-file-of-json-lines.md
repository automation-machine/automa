---
status: accepted
---
# DR-0012: A run's log is a file of JSON lines

Accepted by an Automa maintainer on December 24, 2026 ("DR-0012 approved"). It was written with the first code of the kernel.

## Context

[DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md) rebuilds the state of a run from an append-only log, and [DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md) replays that log in a check anyone can run. The log must survive an interrupted process, be readable without Automa ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)), and show when it has been damaged.

## Considered options

- **A database file such as SQLite.** Gives transactions, and needs a tool to read and a binary format.
- **One JSON file for each run, rewritten on each event.** Easy to read. An interruption during a rewrite can lose the whole run.
- **One file for each run with one JSON object on each line.** Chosen.

## Decision

**A log is one file for each run, with one event on each line as JSON.** The format is described in [the format of a run's log](../formats/run-log.md) and by a JSON Schema beside it.

**The format has a version.** The first event of a run records it, and a runtime refuses a format it does not read.

**A damaged log is an error and is never repaired.** The one exception is a final line that was interrupted while it was written: it was never recorded, and it is removed.

**A replay accepts only events the flow allows.** XState ignores an event that the current state has no transition for. Automa does not: such an event in a log makes the replay fail. The runtime therefore records an event only after the flow has allowed it.

## Consequences

- A log can be read, searched and compared with ordinary tools, and validated by any tool that reads JSON Schema.
- The format and its schema can be corrected without changing this record, as long as the four choices above hold.
- The log catches a missing or reordered line. It does not catch a deliberate rewrite of the whole file; the integration check and the trusted revision answer that ([DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)).
- A log has one writer at a time. A second writer is not locked out. It is stopped when it appends, because the file is no longer as it left it.
- A run is replayed against the exact version of the flow it started on. How a run in progress moves to a new version of its flow is not designed.
