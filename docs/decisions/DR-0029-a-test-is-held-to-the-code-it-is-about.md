---
status: accepted
---
# DR-0029: A test is held to the code it is about

Proposed on December 30, 2026, with the change that built it, and accepted by an Automa maintainer the same day. It refines [DR-0028: Controlled faults show that a new test can fail](DR-0028-controlled-faults-show-that-a-new-test-can-fail.md).

## Context

A test was sent back when it survived every fault in the code it ran, also in code it says nothing about. In one run, tests were sent back for faults in texts their titles do not speak of, and were made less focused to pass. The criteria a test names are not enough to tell what it is about: a criterion the plan adds can have tests that only pass through the altered line.

## Considered options

- **Hold only tests of the criteria the plan adds or rewords.** Simple, but it sends tests of a new criterion back for code of another one, and a weak test could leave the step by naming an old criterion.
- **Decide for each fault, and not for its line.** More exact, but a fault that changes no behavior would send back every test that passes through it, and it needs more runs.
- **Tell from coverage: code that many criteria run belongs to none.** It needs no run, but running code does not show what a test is about, and no threshold can be justified.
- **Also run the tests the change left alone.** Fewer tests would be sent back wrongly, at a cost that can exceed that of the whole step, and DR-0028 decided that no other test is run.
- **Tell from what the created and altered tests find: a line belongs to the criteria of the tests that a fault on it made fail.** Chosen.

For the undecided tests that run only files the policy leaves out, a note in place of a risk was also considered, as was a setting to choose between them.

## Decision

**A test is sent back only for faults on lines that belong to what it is about**, as [the change flow](../change-flow.md#what-a-test-is-about) says. A line that no test found a fault on belongs to every test that runs it, and a test that names no accepted criterion is held to all changed code it runs.

**A test that survived only on lines of other criteria is a risk**, not a pass.

**A test that runs only files the policy leaves out stays a risk**, so that a test cannot avoid the step by touching only such files. Tests that are not decided for the same reason are one risk.

## Consequences

- A test about one thing is no longer changed to assert another.
- A surviving test can cost further runs of the shown tests, within the limits of the policy.
- Only created and altered tests claim a line. When the test that is about a line was left alone, another test can still be sent back for it.
- A line is the smallest unit. A weak test on a line that a test of another criterion covers is not sent back.
- A new or altered test whose only changed code is in files that are left out always asks a judge.
- The rule was looked at again after the run `df8991e7`, which discarded finished work on a surviving test, and kept. That run no longer stops there, and more files are given faults. A run under these rules that still sends tests back for code they are not about is the reason to reopen this decision.
