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

On December 31, 2026, these were weighed for a test that was sent back although it was altered only to follow a version number:

- **Do not hold a test that also runs changed code in left-out files to unclaimed lines that tests of other criteria run too.** Whether a test qualifies would depend on which files the policy leaves out, not on what it is about.
- **Hold a test only to lines in files that a criterion it names was changed for.** Neither the plan nor the commits say which files belong to a criterion.
- **Hold an altered test only to lines altered in it or in code that only it runs.** It also frees an altered test of a criterion the plan rewords, where a weak test matters most.
- **Let a line send nothing back when no test of a named criterion found a fault on it.** A new criterion whose only test asserts nothing would then not be sent back.
- **Give an unclaimed line to a test only when no test of another criterion runs it.** Many tests run whole scenes, so a new test that asserts nothing would seldom be sent back. It is the choice to take if new tests are again sent back for shared code.
- **Try only faults at places the test executed.** It is more exact, and a separate change to how the faults are chosen.
- **Leave the rule as it was.** Every new version of the change flow would alter the same test again.
- **Do not hold a test that the base had when the plan leaves alone every criterion it names.** Chosen.

## Decision

**A test is sent back only for faults on lines that belong to what it is about**, as [the change flow](../change-flow.md#what-a-test-is-about) says. For a test that the decision below does not leave alone, a line that no test found a fault on belongs to every test that runs it, and a test that names no accepted criterion is held to all changed code it runs.

**A test that survived only on lines of other criteria is a risk**, not a pass.

**A test that the base had is not sent back when the plan changes no criterion it names.** Added on December 31, 2026, approved with the plan of the change that built it. It covers a test that stands for one of the base, names at least one accepted criterion, and names none that the plan adds or rewords with a change of behavior. When it survives, it is not decided, with a reason of its own, and is a risk by name. New tests, and altered tests of a criterion the plan adds or changes, are held as before.

**A test that runs only files the policy leaves out stays a risk**, so that a test cannot avoid the step by touching only such files. Tests that are not decided for the same reason are one risk.

## Consequences

- A test about one thing is no longer changed to assert another.
- A surviving test can cost further runs of the shown tests, within the limits of the policy.
- Only created and altered tests claim a line. When the test that is about a line was left alone, another test can still be sent back for it.
- A line is the smallest unit. A weak test on a line that a test of another criterion covers is not sent back.
- A new or altered test whose only changed code is in files that are left out always asks a judge.
- An existing test that is emptied of its assertions, and names only criteria the plan leaves alone, is not sent back. It is still a risk by name, and altering a test of the base already asks a person.
- A plan that wrongly leaves out a criterion whose behavior changes, or calls a change one of text only, has its altered tests not sent back.
- New tests can still be sent back for shared code they are not about. A new test that asserts nothing gains nothing by naming an old criterion, because it stands for no test of the base.
- The rule was looked at again after the run `38222f95`. A test of `INBOX-005`, altered only to follow the version of the change flow, was sent back in two failed rounds for lines it is not about, and production code was reshaped to pass it. That is what the case for tests of the base ends. A run under these rules that sends new tests back for code they are not about is the reason to reopen this decision.
