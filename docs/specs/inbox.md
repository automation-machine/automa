# The inbox

People and agents see things that should perhaps lead to work: an idea, a task, an issue, a learning, a remark in a review or a suggestion about the process. Whoever runs a project needs them in one list and needs to see which still wait for a decision.

## Acceptance criteria

### INBOX-001: An item is put in with its kind and its text

Given a person or a program that gives a kind, which is idea, task, issue or learning, and a text, when the intake flow is started with them, then the log of that run holds the kind, the whole text, who put it in as declared, and the time. The run ends without asking a judge, and the item is open in the inbox. This needs neither a policy nor a worker.

### INBOX-002: An item that is not in order does not enter the inbox

Given an item with another kind than the four, without a text, or that says it repeats a suggestion or an item no log holds, when it is put in, then the command says what is wrong and does not end with 0, and the inbox lists no such item.

### INBOX-003: The remarks of an integrated change come in by themselves

Given a run of the change flow that was integrated, when the inbox is listed, then each remark in the request on which the result was last accepted is an item of the kind remark, with the run, the kind of the review, the file, the line where one was given, and the text. This includes remarks kept from an earlier candidate and a result that the policy accepted. A run that was not integrated gives no such item.

### INBOX-004: The faults a change was accepted with come in by themselves

Given an integrated change whose result was accepted while its reviews still reported faults, when the inbox is listed, then each of those faults is an item of the kind fault, with the run, the kind of the review, the file and the text. An earlier fault that was answered as not corrected is among them, with the reason of that answer. A verdict of not shown is an item with the acceptance ID in place of the file. A fault that was corrected before the acceptance is no item.

### INBOX-005: The reviews of runs from before the inbox do not come in

Given an integrated run that followed a version of the change flow below 17, when the inbox is listed, then no remark and no fault of that run is an item.

### INBOX-006: The suggestions that are not decided are items

Given suggestions in the logs, in the groups that SUGGEST-012 gives, when the inbox is listed, then each group that no judge has accepted or rejected is there once as an item of the kind suggestion, under the name the list of suggestions gives it, with its title, its text, and the run, the flow and the role it came from. One that waits for a judge is shown as waiting, with the run, and any other with the command that asks a judge about it. A group that was accepted or rejected is not listed. It does not matter whether the run it came from was integrated or has ended, or which version of its flow it followed.

### INBOX-007: One command lists what is open, oldest first

Given open items of several kinds, when the inbox is listed, then all of them are in one list, ordered by when they came in, each with a name that no other item has, its kind, where it came from and its text. A remark or a fault came in when its change was integrated, a suggestion when the result that holds it was recorded, and a group when its earliest item did.

### INBOX-008: The list is computed from the logs and records nothing

Given the logs of a repository, when the inbox is listed, then no file is written and no event is added to a log, and the same logs give the same list with the same names, whatever order they are read in.

### INBOX-009: A log that cannot be read does not hide the other items

Given logs of which one cannot be read, when the inbox is listed, then that log is named and the items of the other logs are listed.

### INBOX-010: Items other than suggestions that say the same are one group

Given an item other than a suggestion for which whoever made it named one or more earlier such items as what it repeats, when the inbox is listed, then they are one group, listed once under the name of the earliest, with how often it was made. The items may be of different kinds, and an item that repeats items of two groups joins the two. A name in a log that none of the logs at hand holds is passed over.

### INBOX-011: A review can say which open items a finding repeats

Given a review task of the change flow and open items other than suggestions, when the task is given out, then the reviewer is given each group of them with its name, its kind and its text, and is asked to report what it sees all the same and to name the items that a finding repeats. An answer in which a finding names an item the task did not list is not a valid result.

### INBOX-012: An item that was put in accepts no candidate

Given a candidate whose only logs are of items that were put in, when the integration check runs, then the candidate may not be integrated, and none of these logs is reported as a problem of the candidate.

### INBOX-013: The text of an item cannot pass for a line of the runtime

Given an item whose text has lines that look like those the runtime writes, such as the name of another item or a command, when the inbox is printed, then every line of that text has a mark in front that no line of the runtime has. A title, a file or the name of who put it in is printed on one line, also when a log holds it on several.
