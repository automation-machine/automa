# The log of a run

Anyone who has to rely on a run, or explain it later, needs a record that shows what happened and cannot be damaged without it being noticed. [The format of a run's log](../formats/run-log.md) describes the file.

## Acceptance criteria

### LOG-001: An event that was recorded is read back unchanged

Given a run that has recorded events, when its log is read, then the events come back in the same order, with the same fields and the time each was recorded.

### LOG-002: An interrupted write loses only the event that was being written

Given a process that stopped while it wrote an event, when the log is opened again, then the events before it are intact, the unfinished one is gone, and new events can be recorded.

### LOG-003: A damaged log is refused

Given a log with a line that was changed into something that is not an event, removed or moved, when it is read, then it is refused with the line that is wrong, and it is not repaired.

### LOG-004: An event that cannot be written down exactly is refused

Given an event with a value that JSON would lose or change, when it is recorded, then it is refused and the log is unchanged.

### LOG-005: A second writer is stopped

Given two processes that work on the same run, when one has recorded an event, then the other is stopped at its next event and records nothing.

### LOG-006: The same log always gives the same decisions

Given the log of a run, when it is replayed any number of times, then it gives the same state and the same decisions, without calling a worker, running a check or asking a judge.

### LOG-007: A log with a step the flow does not allow is refused

Given a log with an event that its flow does not allow in the state it arrives in, when it is replayed, then the replay is refused at that event.

### LOG-008: The log holds the models the harness reported for a task

Given a worker whose harness reports one or more models for a task, when the task gives a result or fails after the report, then the recorded event holds the name of every model reported, as the harness wrote it, and beside them the worker with the model the file of the workers names, unchanged, or with none when the file names none.

### LOG-009: The log says when no model was reported

Given a task for which the runtime received no report of a model, because the harness reports none, the task was stopped first or the worker has no harness, when its result or its failure is recorded, then the event says explicitly that no model was reported, and the model the file of the workers names is not given as a reported one.

### LOG-010: A worker cannot state the reported models in its answer

Given a worker whose answer itself states the field for the reported models, when the answer is returned, then it is recorded as a failed task with a result that is not valid, and the models it stated are not recorded as reported.
