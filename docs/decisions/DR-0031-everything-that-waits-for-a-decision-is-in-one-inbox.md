---
status: accepted
---
# DR-0031: Everything that waits for a decision is in one inbox

Proposed on December 31, 2026, with the change that built the way into the inbox and the list, and accepted by an Automa maintainer on December 31, 2026.

## Context

People and agents see things that should perhaps lead to work: an idea, a task, an issue, a learning, a remark in a review or a suggestion about the process. Suggestions had a list and a flow of their own ([DR-0025: A judge decides each suggestion in a flow](DR-0025-a-judge-decides-each-suggestion-in-a-flow.md)). The remarks of reviews and the faults a change was accepted with stayed in the logs, and the rest had no place. Whoever runs a project needs to see in one list what still waits for a decision.

## Considered options

- **One list computed from the logs.** Chosen.
- **Keep the suggestion flow beside the inbox for good, and only show the suggestions in its list.** No criterion of the suggestions would have to be retired. There would be two decision flows with different options, so a suggestion could not be put off, and the rules for deciding once would be kept in two places.
- **Let items of other kinds join a group of suggestions already now.** A remark that says the same as a suggestion would be listed once. The judge of the suggestion flow sees only suggestions, so an item would leave the list on a decision that did not consider it.
- **Let each item be one run that waits until it is decided.** The whole life of an item would be in one log. Remarks and suggestions come from other runs, so the runtime would have to start runs for them, which is a second record. A waiting run cannot be taken up after its flow gets a new version.
- **Bring in the remarks of older runs, by a date in a policy or through the intake.** A date makes the list depend on a base and not only on the logs, and older records of reviews would have to be read for a need that comes once.
- **Group remarks only by hand, and give the reviewers nothing.** It costs no tokens. The same remark from ten runs would be ten items.
- **Keep the items in a file or as issues at the host.** It is a second record beside the logs, and issues at a host would not work on a computer alone.

## Decision

**The inbox is one list, computed from the logs, of everything that waits for a decision on whether it becomes work.** No second record is kept. An item is put in by a flow of its own, or comes from a log that exists for another reason.

**Whoever makes an item says what it repeats,** and the runtime does not guess, as for suggestions. Items of every kind, suggestions among them, can be one group.

**One decision flow serves every kind of item,** with take up, drop and put off, and a policy read from the base that names the judges. The policy has no `auto` mode, because the runtime recommends nothing. The suggestion flow is removed, and [DR-0025: A judge decides each suggestion in a flow](DR-0025-a-judge-decides-each-suggestion-in-a-flow.md) is amended. Its recorded answers still count: accepted as taken up, and rejected as dropped. Built on December 31, 2026.

**Which decision counts:**

- An answer covers the items the judge was given, and later items that repeat one of those, directly or through others.
- A take up or a drop decides a group when it covers every item in it. A later item that only repeats what was decided changes nothing and is counted.
- A new item that joins a decided group with one that nobody decided opens the joined group again. Otherwise a worker that names two items could close one that no judge has seen.
- When merged branches hold several answers that cover a group, the earliest take up or drop counts, and the list shows one that went the other way.

**Reviewers are also given decided items,** marked as such. Otherwise a dropped remark would come back as a new item with every review, and dropping it would settle nothing.

**A change can be started for an item that was taken up.** Its run records the group and the reason it was taken up, gives them to the planner and the judges, and the list of what was decided shows the change runs started for it and whether each was integrated. A reviewer is told which name was wrong when a finding names an item the task did not list, the judge of a result is shown the kind and the text of what a finding repeats, and a group is listed with every text. This was built in the change after the one that built the way in and the list.

**Not built:** closing an item by itself when its change is integrated (the list only shows that it was), one change for several groups, priorities (milestones and choosing the next work were built afterwards, in [DR-0032: A judge decides the order of the work and the runtime computes what comes next](DR-0032-a-judge-decides-the-order-of-the-work.md)), linking changes that were started before, seeing an item, a decision or a run whose log is only on another branch, and holding the recorded items to the logs in the integration check, because those logs need not be in the candidate.

[The inbox](../specs/inbox.md) states the behavior, and [the commands](../commands.md#the-inbox) shows the use.

## Consequences

- An item that was taken up leads nowhere by itself. A person starts a change for it, and an integrated change does not close it.
- The change flow got version 18 with the start of a change for an item, so a run of version 17 that had not ended cannot be taken up.
- A group that was made many times is long in the lists.
- A project has to commit a policy of the inbox before it can decide an item.
- A decision cannot be changed. An item decided by mistake is put in again without naming the old one.
- A command does not yet record the answer of a judge agent, although a policy can name one.
- An item is seen only when its log is in the working tree, so one whose log is on another branch is not listed.
- Each item that is put in is a run, so the list of runs gets longer.
- What reviewers are given grows with the number of items.
- Remarks and faults come in only from runs of the change flow of version 17 or later. Remarks of the PR review flow do not come in, because its log does not say whether the candidate was integrated.
