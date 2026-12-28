# The output of the checks

A reviewer needs to see what the required checks covered and not only that they passed, and whoever reads the record later needs the same.

## Acceptance criteria

### CHECKS-001: A reviewer of the PR review flow can read the full output of each check

Given a required check that wrote more than the prompt shows, when the reviewer of the PR review flow is given its task, then the directory it works in has a file for that check with everything the check wrote to its standard output and its standard error, from the first character to the last, within the limit of CHECKS-008. Every check has a file of its own, whatever characters its name holds and also when two checks have the same name.

### CHECKS-002: Every review of the change flow can read the full output of each check

Given a policy of the change flow that names several reviews, when any of them is given its task, also when it is asked for again after an answer that was not valid, then its directory has the same files as CHECKS-001 describes, with the output of the checks that ran on the candidate under review and of no earlier candidate.

### CHECKS-003: The prompt names the files and does not hold the full output

Given a check with a long output, when a reviewer is given its task, then the prompt holds for each check its result, the path of the file with its full output and at most the last 4000 characters of that output, and it says that the files come from the runtime and are not part of the candidate. A longer output does not make the prompt longer than that.

### CHECKS-004: The files of the output do not replace a file of the candidate

Given a candidate that already has a file or a directory with the name the runtime would use for the output, when a reviewer is given its task, then the runtime uses another name, and every file of the candidate is there as it was committed.

### CHECKS-005: A reviewer still changes nothing

Given a review task with files of check output, when the reviewer changes, adds or removes a file, whether among the files of the candidate or among those of the output, then the task has failed. When it changes nothing, the files the runtime added do not make the task fail.

### CHECKS-006: A run that is taken up again still has the full output

Given a run that was interrupted after its checks were recorded and before the review was returned, when it is taken up from its log alone, then the reviewer gets the same full output, and the checks are not run again.

### CHECKS-007: A decision request holds only the end of the output

Given checks with a long output, when a judge is asked to approve a review or to accept a change, then the request holds for each check its result and at most the last 4000 characters of its output. The full output is in the log in the event of the checks, and the recorded answer of the judge does not repeat it.

### CHECKS-008: An output above the limit says what was left out

Given a check that writes more than 1,000,000 characters, when its output is recorded, then the beginning and the end are kept, together 1,000,000 characters, and a line between them says how many characters were left out. An output up to that limit is recorded whole and without such a line. The limit does not change whether the check passed.
