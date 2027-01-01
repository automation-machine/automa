# The inbox

People and agents see things that should perhaps lead to work: an idea, a task, an issue, a learning, a remark in a review or a suggestion about the process. Whoever runs a project needs them in one list and needs to see which still wait for a decision.

## Acceptance criteria

### INBOX-001: An item is put in with its kind and its text, and can say where it came from

Given a person or a program that gives a kind, which is idea, task, issue or learning, and a text, with or without a reference to where the item came from, when the intake flow is started with them, then the log of that run holds the kind, the whole text, the reference as it was given when there is one, who put it in as declared, and the time. The run ends without asking a judge, and the item is open in the inbox. This needs neither a policy nor a worker. The reference is not looked up, so one that leads nowhere or is no address is recorded as well.

### INBOX-002: An item that is not in order does not enter the inbox

Given an item with another kind than the four, without a text, with a reference that is empty or has a line break, or that says it repeats an item no log holds, when it is put in, then the command says what is wrong and does not end with 0, and the inbox lists no such item. A suggestion can be named as what an item repeats.

### INBOX-003: The remarks of an integrated change come in by themselves

Given a run of the change flow that was integrated, when the inbox is listed, then each remark in the request on which the result was last accepted is an item of the kind remark, with the run, the kind of the review, the file, the line where one was given, and the text. This includes remarks kept from an earlier candidate and a result that the policy accepted. A run that was not integrated gives no such item.

### INBOX-004: The faults a change was accepted with come in by themselves

Given an integrated change whose result was accepted while its reviews still reported faults, when the inbox is listed, then each of those faults is an item of the kind fault, with the run, the kind of the review, the file and the text. An earlier fault that was answered as not corrected is among them, with the reason of that answer. A verdict of not shown is an item with the acceptance ID in place of the file. A fault that was corrected before the acceptance is no item.

### INBOX-005: The reviews of runs from before the inbox do not come in

Given an integrated run that followed a version of the change flow below 17, when the inbox is listed, then no remark and no fault of that run is an item.

### INBOX-006: The suggestions of the workers are items

Given a run in which a worker made suggestions, when the inbox is listed, then each of them is an item of the kind suggestion, with its title, its text, and the run, the flow and the role it came from. It does not matter whether the run was integrated or has ended, or which version of its flow it followed.

### INBOX-007: One command lists what is open, oldest first

Given open items of several kinds, when the inbox is listed, then all of them are in one list, ordered by when they came in, each with a name that no other item has, its kind, where it came from and its text. A group is listed once with every item of it in this way, oldest first, and not only its earliest. A group that waits for a judge is shown as waiting, with the run. A group whose run stopped before its question was published is shown with that run and the command that takes it up, and not with a command that answers. Any other group is shown with the command that asks a judge about it. A remark or a fault came in when its change was integrated, a suggestion when the result that holds it was recorded, and a group when its earliest item did.

### INBOX-008: The list is computed from the logs and records nothing

Given the logs of a repository, when the inbox is listed, then no file is written and no event is added to a log, and the same logs give the same list with the same names, whatever order they are read in.

### INBOX-009: A log that cannot be read does not hide the other items

Given logs of which one cannot be read, when the inbox is listed, then that log is named and the items of the other logs are listed. A judge who is asked about an item is told of such a log as a risk, because it may hold an earlier decision.

### INBOX-010: Items that say the same are one group

Given an item of any kind for which whoever made it named one or more earlier items as what it repeats, when the inbox is listed, then they are one group, listed once under the name of the earliest, with how often it was made. An item comes after every item it repeats, also when the logs give it the same time or an earlier one. The items may be of different kinds, suggestions among them, and an item that repeats items of two groups joins the two. A name in a log that none of the logs at hand holds is passed over.

### INBOX-011: A review can say which items a finding repeats

Given a review task of the change flow and items other than suggestions in the inbox, when the task is given out, then the reviewer is given each group that holds such an item, with its name, the kind and the text of its earliest item, and whether it is open, was taken up or was dropped. The reviewer is asked to report what it sees all the same and to name the items that a finding repeats. An answer in which a finding names an item the task did not list is not a valid result.

### INBOX-012: A run about items accepts no candidate

Given a candidate whose only logs are of items that were put in, decided or given a place in the order, or of the earlier suggestion flow, when the integration check runs, then the candidate may not be integrated, and none of these logs is reported as a problem of the candidate.

### INBOX-013: What another wrote cannot pass for a line of the runtime

Given an item, its reference, a reason or the outcome of a milestone whose text has lines that look like those the runtime writes, such as the name of another item, a command, a recommendation or a decision, when the inbox, the milestones, the next work or a request about an item or its place is printed, then every line of that text has a mark in front that no line of the runtime has. A reference, a title, a file or a name is printed on one line, also when a log or a document holds it on several.

### INBOX-014: A judge is given every item of the group in full

Given a group of items of any kinds, a suggestion among them or not, when a judge is asked about any of them, then the request offers to take it up, to drop it or to put it off. It holds every item of the group with its kind, its title where it has one, its whole text and where it came from, and says how often it was made. It also holds each earlier answer about an item of the group, with who gave it and the reason. It does not name the worker that made an item.

### INBOX-015: The policy of the inbox names who may decide, and the runtime recommends nothing

Given a request about an item, when it is made, then it has no recommendation and waits for a judge of a kind that the policy of the inbox names. An answer from a kind of judge the policy does not name is refused, and the policy never decides an item itself.

### INBOX-016: No item is decided without a valid policy on the base

Given a base whose commit has no policy of the inbox, or one that names no judge, has an unknown setting or is not valid in another way, when a decision is started, then the run stops with a fault that says what is wrong, and no judge is asked. A policy that is only in the working tree does not count. When the base has a valid one, the log holds that policy and its version.

### INBOX-017: An answer is recorded and counts for the whole group

Given a judge who is asked about a group, when the answer is recorded, then the log holds the request the judge saw, the choice, who decided and the reason, and an answer without a reason is refused. A group that was taken up or dropped is no longer listed as open. A group that was put off is still listed as open, with who put it off last and why. An answer that the judge of another answer was shown is the earlier of the two, also when the logs give it the same time or a later one.

### INBOX-018: Only an open group that no other run is deciding can be decided

Given an item whose group was taken up or dropped, that another run waits to decide, or whose question another run has still to publish, when a decision of it is started, then the new run ends as stopped and says which run holds the decision, and no judge is asked. A run for a name that no log holds ends as stopped as well. For a group that was put off, a judge is asked again.

### INBOX-019: Of several answers about a group, the earliest that takes it up or drops it counts

Given logs that hold several answers which each cover every item of a group (INBOX-020), as after two branches are merged, when the inbox is listed, then the earliest answer that takes the group up or drops it counts, before any that puts it off and before a run that waits, whatever order the logs are read in. The list of what was decided shows each later answer that chose the other of the two, with who gave it and its run.

### INBOX-020: A decision covers what the judge was given and what repeats it

Given a group that was taken up or dropped, when a later item joins it by repeating an item the judge was given, directly or through other items, then the decision stands, no judge is asked again, and the list of what was decided says how many items joined since. When the group comes to hold an item that the judge was not given and that repeats none the judge was given, as when a new item joins the group to another one, then the whole group is open until an answer covers every item of it.

### INBOX-021: The list can show what was decided, by whom and why

Given groups that were taken up or dropped, when the list is asked for what was decided, then it shows each of them once under the name of its earliest item, with the name, the kind, the origin and the text of every item of the group, oldest first, how often it was made, the choice, who decided and the reason. A group that is open is not in that list.

### INBOX-022: The answers of the earlier suggestion flow still count

Given the log of a run of the suggestion flow, which Automa no longer has, when the inbox is listed, then an answer that accepted counts as taken up and one that rejected as dropped, with who decided and the reason, for the suggestions that log says the judge was given. A run that can no longer be answered, because its flow was removed or has another version now, decides nothing and does not keep its items from being decided.

### INBOX-023: The list of what was decided shows the changes started for an item

Given a group that was taken up and one or more runs of the change flow that were started for any of its items, when the list is asked for what was decided, then it shows each of these runs with the group, oldest first, and whether it was integrated, ended without being integrated or has not ended. A run that did not start because its item was not taken up (CHANGE-082) is not shown.

### INBOX-024: An item without a change is shown with the command that starts one

Given a group that was taken up and for none of whose items a run of the change flow was started, when the list is asked for what was decided, then it says that there is none and shows the command that starts a change for the group. A group that was dropped is shown with neither.

### INBOX-025: The reference of an item is shown with it

Given a group in which an item was put in with a reference, when the inbox, what was decided, the milestones or the next work is listed, or a judge is asked about the item or its place, then the reference is shown with that item and with no other item of the group. For an item without one, nothing is said about a reference.

### INBOX-026: Runs from before the reference still hold

Given logs of the intake, inbox, place and change flows that were recorded before an item could have a reference, when they are read, then their items, decisions, places and started changes are listed as before. A run among them that waits for a judge can still be answered.
