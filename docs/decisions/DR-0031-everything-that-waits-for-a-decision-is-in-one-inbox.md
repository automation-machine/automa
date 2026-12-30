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

**Whoever makes an item says what it repeats,** and the runtime does not guess, as for suggestions. Suggestions keep the groups they have and are not joined with other kinds yet.

**The direction for the way out is one decision flow for every kind of item,** with take up, drop and put off, a policy read from the base that names the judges, and a change that names the item it was started for. The suggestion flow then becomes part of the inbox. None of this is built, and DR-0025 stands unchanged until that change is made.

[The inbox](../specs/inbox.md) states the behavior, and [the commands](../commands.md#the-inbox) shows the use.

## Consequences

- Until the way out is built, only suggestions can leave the list.
- An item is seen only when its log is in the working tree, so one whose log is on another branch is not listed.
- Each item that is put in is a run, so the list of runs gets longer.
- What reviewers are given grows with the number of open items.
- Remarks and faults come in only from runs of the change flow of version 17 or later. Remarks of the PR review flow do not come in, because its log does not say whether the candidate was integrated.
