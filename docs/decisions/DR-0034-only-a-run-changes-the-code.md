---
status: proposed
---
# DR-0034: Only a run changes the code, and everyone else proposes or decides

Proposed on January 1, 2027, from a conversation with the owner ("det er kun software fabrikken som nogensinde rører koden"). It stays `proposed` until the trial of [DR-0033: A project chooses who does each of the five tasks of a host](DR-0033-github-is-the-first-host-that-carries-a-whole-flow.md) has shown that it holds.

## Context

On a host such as GitHub, code comes from many hands: a maintainer pushes a correction, and a stranger opens a pull request. Two problems follow.

A pull request from outside is usually reviewed as it stands. The maintainer comments, the contributor corrects, and the two go back and forth for days while the maintainer waits for a person who owes the project nothing. The text of an issue and the code of a pull request are also written by people the project does not know, so neither can be handed to an agent as an instruction or run where a key is.

Code that a maintainer pushes directly has no plan, no acceptance criterion and no test that was seen to fail. Nobody can show that it left the rest of the behavior alone, and the maintainer cannot show it either.

## Considered options

- **Only a run changes the code.** Chosen.
- **Review a pull request from outside as it stands, with the PR review flow.** The contributor's own code is integrated. The waiting stays, and the checks have to run code of a stranger.
- **Review a pull request as it stands when it leaves accepted behavior alone, and make the change again when it alters it.** Small corrections keep their author. There are then two rules, the runtime has to decide which one applies before anybody has planned the change, and code of a stranger is still run.
- **Let a maintainer push directly, and hold only outsiders to the flow.** A maintainer can correct a fault in minutes. Such a correction is the change with the least evidence, and it is often made in a hurry.

## Decision

**Nothing reaches the base except as the result of a run.** Whoever wants the code changed proposes, and a maintainer decides. This holds for a maintainer's own correction too: it comes in as a proposal with a diff, and it has been decided to take it up when it comes in.

**A proposal is an item of the inbox.** An issue and a pull request from outside come in the same way. The runtime hands their text and their diff to a worker as material, and never as a task to carry out. Code from a proposal is not run and not integrated.

**Only the answer of a maintainer is a decision.** The host says who a person is and which right they have, at the moment they answer. A maintainer approves the plan the run made, so a later edit of the proposal changes nothing.

**A question is asked where the proposal came in, and nobody waits for the one who proposed.** The run states the assumption its plan rests on. A maintainer answers or approves the plan with the assumption. What the one who proposed answers is more material: the planner reads it when it comes before the plan is approved, and afterwards it is a new item.

**The runtime names the one who proposed on the commit.** It writes the credit itself, so no agent can leave it out. Every proposal gets an answer where it came in: taken up, dropped or put off, with the reason.

**A correction of a fault needs a test that was seen to fail without it**, and the tests of every other criterion still pass on that candidate. That is how anybody, a maintainer included, knows what else the correction did.

## Consequences

- A contributor's pull request is closed and not merged, and a person who contributes in order to write code no longer gets their code in. A project has to say so where contributors read it, before the first pull request is closed.
- A small correction must be cheap, or people go around the flow, as they did with both predecessors. The run still writes it, and the policy can approve a plan that alters no accepted behavior and lists no risk. [The change flow](../change-flow.md#2-what-happens-to-small-changes) has such a correction made directly today, and that choice changes when this record is accepted.
- A project needs a way out for the day the factory or the model is down while a fault is being exploited: a person with the highest right pushes directly, and the push is recorded and reviewed afterwards.
- [The vision](../vision.md) lets a project give a task to a person. That person works inside a step of a run and under its checks, so this record still holds.
- Whether GitHub counts a commit for a person the runtime names as co-author, without asking that person for an address, has to be tried before a project promises it.
- Agreed in the same conversation, and not built: a fault in what is released is placed before all other work, while any other fault is placed like the rest ([DR-0032: A judge decides the order of the work and the runtime computes what comes next](DR-0032-a-judge-decides-the-order-of-the-work.md)). The base can always be released, so a correction is the next change on the base and a release is cut from there. A project that maintains an older version turns on a setting for it: the correction is made on the base first and brought back to the older version as a required step.
- **Not built:** all of it. The inbox takes what a person puts in with a command, and the change flow hands a worker the request as its task.
