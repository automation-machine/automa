# The list of runs

A person or a factory that has several runs in a repository needs to see which of them still need something, and to go on with the one that does without looking up its name. [The commands](../commands.md) describes how the list is used.

## Acceptance criteria

### RUNS-001: A review that a later run has decided is shown as superseded

Given a PR review run that waits for a decision, and a PR review run that was started after it or in the same millisecond, covers its candidate and ended as approved or rejected through a recorded answer, when the runs are listed, then the earlier run is shown as superseded with the full identifier of the later run, and not as waiting for a decision. It does not matter whether a person, an agent or the policy gave the answer.

### RUNS-002: A later run covers a candidate by its commits and not by its name

Given a waiting review and a later review that was decided, when the runs are listed, then the later one supersedes the earlier only if the candidate commit of the earlier is the candidate of the later or among the commits the later recorded, and every commit the earlier recorded is among those as well. Two runs that were given the same name, such as HEAD, for commits that do not meet this are not connected, and a corrected candidate that was given another name is.

### RUNS-003: A review that no later run has decided still waits

Given a review that waits for a decision, when the only other runs that cover its candidate were started before it, have not ended, ended as stopped, ended on a failed check without an answer, or have a log that cannot be read, then the review is listed as waiting for its decision, as before.

### RUNS-004: A command that picks the one run that has not ended leaves out a superseded run

Given a superseded run and one other run that has not ended, when a run is shown, answered or taken up without being named, then the other run is used. When only superseded runs have not ended, the command says that no run is waiting and asks for a name.

### RUNS-005: A superseded run can still be named

Given a superseded run, when it is named in a command, then its decision request is shown and an answer to it is accepted as for any run that waits.

### RUNS-006: Finding out that a run is superseded records nothing

Given a superseded run, when the runs are listed or a command picks the one run that has not ended, then no event is added to the log of the superseded run or of the run that superseded it, and the superseded run holds no answer.

### RUNS-007: When several later runs decided the candidate, the first decision is named

Given a waiting review whose candidate several later runs have decided, when the runs are listed, then the run whose deciding answer was recorded earliest is named as the one that superseded it, whatever order the logs are read in.
