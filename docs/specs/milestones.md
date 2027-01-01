# Milestones and the next work

Whoever runs a project needs to know which of the items that were taken up comes first and how far each milestone is, without asking the person or the agent who remembers it. The owner states the milestones, a judge decides the place of each item, and the runtime computes the rest. [The commands](../commands.md) describes the use.

## Acceptance criteria

### MILESTONE-001: The milestones are read from one document on the base

Given a branch whose commit holds `docs/milestones.md` with a section for each milestone, each with a lasting name, a title, the outcome it stands for and a link to the goal it serves, when the milestones are listed, the next work is asked for or a place is proposed with that branch as the base, then exactly these milestones are used, in the order of the document. An edit that is only in the working tree does not count.

### MILESTONE-002: A document that is not in order gives no answer

Given a document on the base in which two milestones have the same name, or one has no valid name, no title, no outcome, no goal or a goal the project does not have, when the milestones are listed, the next work is asked for or a place is proposed, then the command says what is wrong and in which milestone, and does not end with 0. No list and no next item is given, and no judge is asked.

### MILESTONE-003: A judge decides a place from the whole basis

Given an item that was taken up and a proposed place, which is a milestone with or without an item to stand before, or no milestone to take it out of the one it is in, when a judge is asked, then the request offers to place it or to leave it as it is. It holds every item of the group with its text, the reason it was taken up, the place it has now, and the state of its changes. For a proposed milestone it also holds the title and the outcome, the goal with its title and text, and the items of the milestone in the order they would get. It has no recommendation and waits for a judge of a kind the policy of the flow names. An answer from another kind is refused, and the policy never decides a place itself.

### MILESTONE-004: No place is decided without a valid policy on the base

Given a base whose commit has no policy of the place flow, or one that names no judge, has an unknown setting or is not valid in another way, when a place is proposed, then the run stops with a fault that says what is wrong, and no judge is asked. When the base has a valid one, the log holds that policy and its version.

### MILESTONE-005: A place that cannot be given is not put to a judge

Given a proposed place, when no log holds the item, its group is not taken up, the base has no milestone of that name, the item to stand before is not in that milestone or belongs to the same group, the item is to be taken out and is in no milestone, or another run that can still be answered or taken up waits to decide a place for the group or has still to publish its question about it, then the run ends as stopped and says which of these is the case, and no judge is asked.

### MILESTONE-006: The order within a milestone follows from the recorded answers, and the latest counts

Given recorded answers about places, when the order is computed, then the answers are applied from the earliest to the latest, whatever order the logs are read in. An answer that places a group takes it from the place it had and puts it directly before the item that was named, or last when none was named or the named one is no longer in that milestone. An answer that takes it out leaves it without a milestone, and an answer that leaves it as it is changes nothing. The log of each answer holds the request the judge saw, the choice, who decided and the reason, and an answer without a reason is refused.

### MILESTONE-007: A place holds for the whole group, while the group is taken up

Given a group that was placed, when later items join it, then the whole group has that place, under whichever of its items it was given. When the group is open again (INBOX-020), it is neither listed under a milestone nor named as the next work until it is taken up again, and it then has its place as before. When two groups that were placed become one, the place that was decided last counts.

### MILESTONE-008: The state of an item is computed from the changes started for it

Given a group that was taken up, when its state is computed, then it is under way when a change started for any of its items has not ended, otherwise integrated when one of them was integrated, and otherwise without a change. A change that ended without being integrated is still shown with its run and whether it was stopped or rejected. A run that has not ended and follows another version of the change flow than Automa has now cannot go on, so it counts as stopped and is shown with that reason.

### MILESTONE-009: One command shows the milestones and what has none

Given milestones and groups that were taken up, when the milestones are listed, then each milestone is shown in order with its title, its outcome, its goal, how many of its groups are integrated, under way and without a change, and each group in its order with its name, its kind, its text and its state. After them comes every group that was taken up and has no milestone, oldest first, with the command that proposes a place. A group whose milestone the document no longer has is among these, with the name of that milestone. A milestone without items is shown as such, and one whose groups are all integrated is said to have every item integrated and not that its outcome was achieved. A project without the document gets the list of what has no milestone, and is told that it has stated none.

### MILESTONE-010: The next work is the first placed item that has no change

Given groups with a place, when the next work is asked for, then the command names the first group without a change (MILESTONE-008) that is not held back by a rejection (MILESTONE-012), going through the milestones in the order of the document and through each in its decided order. An earlier milestone with groups under way does not hold back a later one. The answer gives the milestone, the items of the group and the command that starts a change for it into the named base, and lists each group before it that is not integrated, with why it was passed over.

### MILESTONE-011: An item whose change was stopped keeps its turn

Given a placed group whose changes were all stopped, when it is the first in the order that has no change, then it is named as the next work, with each of these runs and why it stopped.

### MILESTONE-012: An item whose change was rejected waits until a judge places it again

Given a placed group without a change that is integrated or under way, for which a judge rejected the plan or the result of a change after the group was last placed, when the next work is asked for, then the group is not named as the next work. It is shown as passed over with the run, the reason the judge gave and the command that proposes a place. After a judge has placed it again, also in the place it had, it has its turn like any other. A rejection that the judge was shown when the group was last placed is before that place, whatever times the logs give. Any other rejection is after it when its time is the same or later.

### MILESTONE-013: Without a placed item that can be started, nothing is named

Given that no placed group can be named as the next work, also because the project has stated no milestones, when the next work is asked for, then the command says that there is none and does not end with 0. It says how many groups are taken up without a milestone and gives the command that lists them, and it names none of them as the next work.

### MILESTONE-014: Listing the milestones and asking for the next work record nothing

Given the logs of a repository and a base, when the milestones are listed or the next work is asked for, then no file is written, no event is added to a log and no run is started. The same logs and the same documents give the same answer, whatever order the logs are read in.

### MILESTONE-015: A log that cannot be read is named with every answer about the order

Given logs of which one cannot be read, when the milestones are listed or the next work is asked for, then the answer is computed from the other logs, names that log and says that it may hold a decision or a change that would alter the answer. A judge who is asked about a place is told of such a log as a risk.
