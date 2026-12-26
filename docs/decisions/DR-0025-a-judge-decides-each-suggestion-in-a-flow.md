---
status: proposed
---
# DR-0025: A judge decides each suggestion in a flow

Proposed on December 26, 2026, with the flow built and tried on its hard cases with a simulated reviewer.

## Context

What a run teaches has to end as a change to the setup, and a lesson that stays a note has not been learned ([the vision](../vision.md#the-vision)). A worker often sees what was awkward in its task before anyone else does. In the predecessor, learnings were written by an agent that had been told to write them, so they came when the agent remembered. A project also wants agents to take over the judge role over time, and that needs a record of what people decided and from what.

## Considered options

- **Tell agents to note what they learn.** It needs no code, and an agent can leave it out.
- **Collect suggestions and let whoever reads them act.** Nothing is lost, and nothing records which were acted on or why.
- **Ask for suggestions in every result, and let a judge decide each in a flow.** Chosen.

## Decision

**The result of a task has a place for suggestions.** A flow puts it in the form of the result, so every worker answers, with an empty list when there is nothing to say. A suggestion is about the process and does not count against the candidate.

**Every suggestion is kept, good or poor.** It stays in the log of its run, and `automa suggestions` lists all of them.

**A judge decides a suggestion in a flow of its own,** from a decision request that holds the whole suggestion and does not name the worker. The runtime recommends nothing, so a person is asked. The answer is recorded like any other decision.

**A decision request may have no recommendation.** A policy does not decide such a request.

[Suggestions](../specs/suggestions.md) states the behavior, and [the commands](../commands.md#suggestions) shows the use.

## Consequences

- A project that uses Automa gets the suggestions and the decisions with the flows it runs, without setting anything up.
- The decisions are material for a judge agent: what a person saw, chose and gave as the reason.
- Workers may fill the list with suggestions of little worth. They cost a line each, and the judge sees how many are rejected.
- Accepting a suggestion does not carry it out. Until an accepted suggestion can start a change, a person has to take it from there.
- Only a person can decide a suggestion in this first version. Moving that control point to an agent needs a policy for the flow, which it does not have.
