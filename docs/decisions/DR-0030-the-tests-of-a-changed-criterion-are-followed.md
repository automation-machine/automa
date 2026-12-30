---
status: accepted
---
# DR-0030: The tests of a changed criterion are followed

Proposed on December 30, 2026, with the change that built it, and accepted by an Automa maintainer the same day.

## Context

A plan can reword or retire an accepted criterion. A test that names a reworded one may still show the old text, and a test of a retired one may be removed although it also showed something else. The runtime knew only that some test named each reworded criterion and none named a retired one. What a judge is told about this cannot come from an agent that says what it did ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)).

## Considered options

- **Let the plan say nothing, and list a risk whenever all tests of a reworded criterion were kept.** Every correction of a text would ask a judge a second time, and a change of behavior without a new test would reach a judge although the implementer could have corrected it.
- **Require every old test of a reworded criterion to be altered.** A correction of a text would force edits that mean nothing, and each asks a person.
- **Try controlled faults on the kept tests.** It shows that a test can fail, not that it holds the new text, and a correction of a text changes no code to put a fault in.
- **Forbid removing the tests of a retired criterion unless the plan names each.** The planner would have to settle details of the tests before the code is written.
- **Record the outcomes by test file.** A file holds tests of many criteria, and the judge would not see which test was dropped.
- **The plan says whether each rewording changes the behavior, and the runtime records what became of each test.** Chosen.

## Decision

**The runtime records what became of each test that names a reworded or retired criterion**, from the commits, the plan and the specs. No agent is asked for the record.

**A plan says of each rewording whether the behavior changes or only the text is corrected**, and the judge of the plan decides it there. A change of behavior needs a test that names the criterion and whose body no test of the base has; a new name is not enough. A correction of the text sends nothing back for tests that were kept.

**A dropped test is a risk by name, and sends nothing back.** Whether what it showed is still shown is for the plan review and the judge.

**The rules for controlled faults stay** ([DR-0028: Controlled faults show that a new test can fail](DR-0028-controlled-faults-show-that-a-new-test-can-fail.md), [DR-0029: A test is held to the code it is about](DR-0029-a-test-is-held-to-the-code-it-is-about.md)). They are not tried on a kept test.

[The change flow](../change-flow.md#what-becomes-of-the-tests) describes how it works.

## Consequences

- The statement in the plan can be wrong. The plan review therefore holds each kept test against the new text in both cases.
- A test is recognized one by one only in JavaScript and TypeScript. Elsewhere the file stands for its tests.
- An edit of spacing or a comment inside a test counts as a new body.
- A test that was both renamed and rewritten is recorded as removed.
