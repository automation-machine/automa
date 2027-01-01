---
status: accepted
---
# DR-0032: A judge decides the order of the work and the runtime computes what comes next

Proposed on December 31, 2026, with the change that built the milestones, and accepted by an Automa maintainer the same day.

The vision leaves project scheduling outside Automa's scope. The owner agreed, when approving the plan of that change, that ordering the work is not project scheduling: there are no dates, estimates or assignments here, and a plan is something one has to be prepared to change as one learns along the way. That is why the latest place counts and an order can always be decided again.

## Context

[The inbox](DR-0031-everything-that-waits-for-a-decision-is-in-one-inbox.md) decides whether something becomes work, and not when. What comes first was kept in the memory of a person or an agent. An agent that chooses the next change itself cannot be held to an order, and nobody can see afterwards why it chose as it did.

## Considered options

- **The owner states milestones, a judge decides the place of each item, and the runtime computes the rest.** Chosen.
- **Let the inbox flow take an item up and place it in one answer.** The judge answers once. The flow then has two sets of options and more end states, and the rules for which answer counts differ: the earliest take up, and the latest place.
- **Write the items and their order into the milestones document.** The plan can be read in one file. Every move of one item is then a change with a plan, reviews and a person, and the list of items is a second record beside the logs.
- **Name a change that a judge rejected again, as a stopped one.** An item that was rejected for good could not be dropped, because a take up cannot be changed, and it would be named until somebody moves it.
- **Pass over stopped changes too until a judge places the item again.** A change that stopped for a passing cause would lose its turn and cost a judge another decision.
- **Name items without a milestone after the others, oldest first.** The runtime would then choose an order where a judge should.
- **Finish each milestone before the next begins.** While one item waits, nothing else would be named, although no record says that a later milestone depends on an earlier one.

## Decision

**The owner states the milestones** in [one document](../formats/milestones.md) in the order they come. It frames the work, so a person accepts every change to it.

**A judge decides the place of each item** in [a flow of its own](../flows/place.md), from a proposal by whoever starts the run. The policy names the judges and has no `auto` mode. The latest answer counts, because an order has to be able to change.

**The runtime computes the state and the next item** from the document and the logs, and records nothing when it does. No agent chooses the order. A stopped change keeps the turn of its item, because no judge said no. A rejected one is passed over until a judge places the item again. An item without a place is never named.

[Milestones and the next work](../specs/milestones.md) states the behavior, and [the commands](../commands.md#the-order-of-the-work) shows the use.

## Consequences

- The order within a milestone is in the logs and not in a document. Without Automa it can be read from them, and not from one file.
- A project has to commit a policy of the place flow before it can place an item.
- An item counts as done when one of its changes was integrated and none is under way. What a partial change left over is put in as a new item.
- A place is seen only when its log is in the working tree.
- Which answer is the latest follows from the times the computers wrote in the logs. A clock that is set back, or one that differs from another, can make an earlier answer count. Deciding again once the clock is right corrects it.
- What the logs record about an order comes before the times. A rejected change that the judge of a place was shown is before that place. A rejection the judge was not shown is ordered by the times, and at the same time the item waits, so a clock that is set back can still let a rejected change be named again.
- **Not built:** starting the next change by itself, dependencies between items, dates and estimates, a limit on work under way, and closing an item when its change is integrated.
