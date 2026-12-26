# Suggestions

A project improves its setup from what its runs teach, and a worker often sees what was awkward in a task before anyone else does. The runtime asks every worker for it and keeps the answers, so a judge can later decide which to act on. [The commands](../commands.md#suggestions) shows how they are read.

## Acceptance criteria

### SUGGEST-001: Every review is asked for suggestions

Given a review task, when a reviewer answers, then the answer has a list of suggestions, which may be empty, and an answer without the list is not a valid result.

### SUGGEST-002: A suggestion is kept in the log of its run

Given a result with suggestions, when it is recorded, then each suggestion is in the log with its title and its text, in the event of the result it came with.

### SUGGEST-003: A suggestion does not count against the candidate

Given a review with suggestions and no fault, when the approval is decided, then no risk is listed because of them, a policy may still approve, and a judge who is asked sees them.

### SUGGEST-004: The suggestions of all runs can be listed

Given the logs of a repository, when the suggestions are listed, then each one is there once, oldest first, with a name of its own, the flow and the role it came from, also when its run followed an earlier version of the flow.

### SUGGEST-005: A log that cannot be read does not hide the others

Given logs of which one cannot be read, when the suggestions are listed, then that log is named and the suggestions of the other runs are listed.
