# Suggestions

A project improves its setup from what its runs teach, and a worker often sees what was awkward in a task before anyone else does. The runtime asks every worker for it and keeps the answers, so a judge can later decide which to act on. [The commands](../commands.md#suggestions) shows how they are read.

## Acceptance criteria

### SUGGEST-001: Every review is asked for suggestions

Given a review task, or a task of the planner or the implementer of the change flow, when the worker answers, then the answer has a list of suggestions, which may be empty, and an answer without the list is not a valid result. The title of a suggestion is one line.

### SUGGEST-002: A suggestion is kept in the log of its run

Given a result with suggestions, when it is recorded, then each suggestion is in the log with its title and its text, in the event of the result it came with.

### SUGGEST-003: A suggestion does not count against the candidate

Given a review with suggestions and no fault, when the approval is decided, then no risk is listed because of them, a policy may still approve, and a judge who is asked sees them.

### SUGGEST-004 (retired): The suggestions of all runs can be listed

Given the logs of a repository, when the suggestions are listed, then each one that repeats no other is there once, oldest first, with a name of its own, the flow and the role it came from, also when its run followed an earlier version of the flow.

### SUGGEST-005 (retired): A log that cannot be read does not hide the others

Given logs of which one cannot be read, when the suggestions are listed, then that log is named and the suggestions of the other runs are listed. A judge who is asked about a suggestion is told of such a log as a risk, because it may hold an earlier decision.

### SUGGEST-006 (retired): A judge is given the whole suggestion

Given a suggestion in the log of a run, when a judge is asked about it, then the decision request holds its title and all of its text, and the run, the flow and the role it came from, and it does not name the worker.

### SUGGEST-007 (retired): The runtime recommends nothing about a suggestion

Given a decision request about a suggestion, when it is made, then it has no recommendation, and it waits for a person.

### SUGGEST-008 (retired): The decision is recorded and shown

Given a judge who accepts or rejects a suggestion, when the answer is recorded, then the log holds the request the judge saw, the choice, who answered and the reason, and the list of suggestions shows the suggestion as accepted or rejected with that reason. A suggestion that waits for a judge is shown as waiting, with the run.

### SUGGEST-009 (retired): A suggestion is decided once

Given a suggestion, or a group of them, that a run has decided or waits to decide, when another run is started for it, then that run ends as stopped and says which run holds the decision. A run for a name that no log holds ends as stopped as well. When the logs hold more than one run for a suggestion all the same, as after two branches are merged, an answer counts before a run that waits and the earliest answer before a later one, and the list shows an answer that went the other way.

### SUGGEST-010 (retired): A decided suggestion accepts no candidate

Given a candidate whose only accepted run is that of a suggestion, when the integration check runs, then the candidate may not be integrated, and the log of the suggestion is not reported as a problem of the candidate.

### SUGGEST-011 (retired): What another wrote cannot pass for a line of the runtime

Given a suggestion or a reason whose text has lines that look like those the runtime writes, such as a recommendation or a decision, when the list of suggestions or a decision request is printed, then every line of that text has a mark in front that no line of the runtime has, and a title or a name is printed on one line, also when an earlier log holds it on several.

### SUGGEST-012: A worker says which earlier suggestions a new one repeats

Given a worker that is asked for suggestions, whether it reads or writes, when it is given its task, then it is given each group of the inbox that holds a suggestion made before, with its name, how often it was made and what was decided, and is asked to name what a new suggestion of its own repeats. An answer in which a suggestion names neither a suggestion made before nor an item the task listed is not a valid result.

### SUGGEST-013 (retired): A group is decided as one

Given a group of suggestions, when a judge is asked about any of them, then the request holds every suggestion of the group and says how often it was made, and the answer counts for all of them. A suggestion that joins the group after the decision is counted as made since, and no judge is asked again.
