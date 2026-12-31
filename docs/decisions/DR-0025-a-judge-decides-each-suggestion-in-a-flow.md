---
status: accepted
---
# DR-0025: A judge decides each suggestion in a flow

Accepted by an Automa maintainer on December 26, 2026 ("ja, DR-0025 er accepteret med kun en person": yes, accepted with only a person as judge), with the flow built and tried on its hard cases with a simulated reviewer. The maintainer added that a policy or an agent should be able to take the control point over in time.

Amended on December 31, 2026, with the change that built one decision flow for every item of [the inbox](DR-0031-everything-that-waits-for-a-decision-is-in-one-inbox.md). Collecting suggestions stands: every worker is asked, every suggestion is kept, and the worker says which earlier ones it repeats. **Replaced:** the flow of its own, and that only a person decides. The parts below that say so are kept as what was decided at the time.

## Context

What a run teaches has to end as a change to the setup, and a lesson that stays a note has not been learned ([the vision](../vision.md#the-vision)). A worker often sees what was awkward in its task before anyone else does. In the predecessor, learnings were written by an agent that had been told to write them, so they came when the agent remembered. A project also wants agents to take over the judge role over time, and that needs a record of what people decided and from what.

## Considered options

- **Tell agents to note what they learn.** It needs no code, and an agent can leave it out.
- **Collect suggestions and let whoever reads them act.** Nothing is lost, and nothing records which were acted on or why.
- **Ask for suggestions in every result, and let a judge decide each in a flow.** Chosen.

## Decision

**The result of a task has a place for suggestions.** A flow puts it in the form of the result, so every worker answers, with an empty list when there is nothing to say. A suggestion is about the process and does not count against the candidate.

**Every suggestion is kept, good or poor.** It stays in the log of its run, and `automa suggestions` lists all of them. (Replaced: `automa inbox` lists them with the other items.)

**A judge decides a suggestion in a flow of its own** (replaced: the inbox flow decides it, with take up, drop and put off), from a decision request that holds the whole suggestion and does not name the worker. The runtime recommends nothing, so a person is asked. The answer is recorded like any other decision.

**Suggestions that say the same are decided as one.** Added on December 26, 2026, when the maintainer chose the second of two options ("B"). The worker that makes a suggestion is given the earlier ones and says which it repeats, because it has just met the problem and no rule of the runtime can tell that two texts mean the same. Nothing waits for a number of them: a judge can decide after the first, and how often it came is an argument in the request. The other option was a task of its own in which an agent groups them, which costs a call for each run.

**A decision request may have no recommendation.** A policy does not decide such a request.

**Only a person decides a suggestion in this first version.** (Replaced: the policy of the inbox, read from the base, names who may decide. Automa's own names a person.) This is an exception to [DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md), which lets a project set a policy for each control point. The flow has no policy yet, and the commands record only a person's answer, so a policy would change nothing today. The aim is that a project can hand this control point to a policy or a judge agent, and the flow gets a policy when an agent can answer.

[Suggestions](../specs/suggestions.md) states the behavior, and [the commands](../commands.md#suggestions) shows the use.

## Consequences

These are the consequences as they were when the suggestion flow was built. [DR-0031: Everything that waits for a decision is in one inbox](DR-0031-everything-that-waits-for-a-decision-is-in-one-inbox.md) gives those of the flow that replaced it.

- A project that uses Automa gets the suggestions and the decisions with the flows it runs, without setting anything up.
- The decisions are material for a judge agent: what a person saw, chose and gave as the reason.
- Workers may fill the list with suggestions of little worth. They cost a line each, and the list of suggestions shows which were rejected and why.
- A worker can put two suggestions together that do not say the same. The judge sees every text of a group and can tell.
- Accepting a suggestion does not carry it out. Until an accepted suggestion can start a change, a person has to take it from there.
- A project cannot yet move this control point to an agent.
- A suggestion is decided once among the logs a working tree holds. Two branches can each decide the same suggestion; when they are merged, the earliest answer counts and the list shows the other.
