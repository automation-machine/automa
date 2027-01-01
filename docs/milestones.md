# Milestones

The steps on the way to Automa's goals, in the order they are to be reached. The owner stated them on December 31, 2026, and added `host-tasks` and `github-host` on January 1, 2027. The order is a plan and no promise: it is changed when the work teaches something. The first two are reached in what they name, and stand here so that what follows has something to come after.

## evidence-core: Evidence decides a change

Every criterion a change adds or rewords is shown by tests that ran and passed on the candidate, each new or altered test was seen to fail on a fault in the behavior, and a review of a correction looks at the correction and not at the whole change again.

Goal: [A reviewer can trace accepted behavior to intent and evidence](goals/accepted-work-is-traceable.md)

## intake-and-order: Work comes in, is decided and has an order

Everything that waits for a decision is in one inbox, a judge takes it up, drops it or puts it off, a change is started for what was taken up, and the runtime says what comes next from an order a judge decided.

Goal: [Product knowledge outlives the tools](goals/knowledge-outlives-the-tool.md)

## host-tasks: Each of the five tasks can be done by someone else

Where proposals come in, where a decision is given, where the work is run, where a candidate is shown and where integration is enforced are five interfaces. The user's computer does all five with any Git, and a project can hand each one to a provider.

Goal: [Product knowledge outlives the tools](goals/knowledge-outlives-the-tool.md)

## github-host: A project on GitHub is run by Automa

A pack in a repository of its own does the five tasks with GitHub, for open source projects and projects of one person.

Goal: [No required step of a flow is skipped](goals/no-required-step-is-skipped.md)

## learnings: What a run teaches is kept and handed on

A learning has a status, a scope and a time at which it is retired, and the runtime hands the ones that apply to the workers of a task.

Goal: [A project can see how well its setup works and improve it](goals/a-project-can-measure-and-improve-its-setup.md)

## bounded-context: A worker gets what it needs and no more

A task carries the part of the project's knowledge that its change concerns, chosen by the runtime, so that a worker neither misses a dependency nor reads the whole repository.

Goal: [Product knowledge outlives the tools](goals/knowledge-outlives-the-tool.md)

## use-cases: A goal is reached through use cases

The chain from the vision over a goal to a use case exists in the durable documentation, and the runtime hands it to workers and judges.

Goal: [Product knowledge outlives the tools](goals/knowledge-outlives-the-tool.md)

## compare-workers: Workers are compared on faults put in on purpose

A flow of its own gives several workers the same work with faults that were put in on purpose, and records which of them each worker found.

Goal: [A project can replace and compare its workers](goals/workers-can-be-replaced-and-compared.md)

## release: A release is observed, accepted and authorized

Observing that something works, accepting it, and authorizing its release are three separate acts in a release flow, each recorded with who did it.

Goal: [No required step of a flow is skipped](goals/no-required-step-is-skipped.md)

## small-gaps: The gaps in what is built are closed

The integration check runs in Automa's own CI, the links of the documentation are checked, what an interrupted run left is cleaned up by the runtime, and a check can be set to advise without stopping the work.

Goal: [No required step of a flow is skipped](goals/no-required-step-is-skipped.md)
