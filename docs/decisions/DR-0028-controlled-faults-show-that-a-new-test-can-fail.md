---
status: accepted
---
# DR-0028: Controlled faults show that a new test can fail

Proposed on December 30, 2026, with the change that built it, and accepted by an Automa maintainer the same day.

## Context

The runtime knows that the tests of a criterion ran and passed ([DR-0027: The runtime reads the report of the tests](DR-0027-the-runtime-reads-the-report-of-the-tests.md)). It does not know whether they could have failed, and a test that asserts nothing passes. Evidence is produced by the runtime ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)), so what says that a test can fail cannot come from an agent that read the test.

## Considered options

- **An existing mutation testing tool, such as Stryker.** It makes many more kinds of fault. It is a large dependency for every project, it rates a whole suite and not single tests, and it reads results its own way.
- **Faults from a syntax tree, with a parser as a dependency at run time.** The places would be exact. It adds a heavy dependency for five simple kinds of fault.
- **Faults inside the step of the checks.** The dependencies are installed there. What the checks left behind could change how a test ends, and an interruption would repeat every check.
- **Every fault on every new test, without coverage.** A test that never runs the changed code would look like one that asserts nothing, and would be sent back with nothing to correct.
- **A step of its own that finds the tests from the commits, and tries faults in the functions each one runs.** Chosen.

## Decision

**The runtime puts small faults into the code a change touched**, in a checkout of its own, and records for each test the change creates or alters whether a fault made it fail. No agent takes part, and no other test is run. [The change flow](../change-flow.md#controlled-faults) says how.

**Only a failed assertion counts.** When a fault makes the code throw another error, a test that asserts nothing fails too, so that gives no credit.

**A test that no fault can make fail sends the work back while failed rounds are left.** When none is left, it does not stop the run, as a failing check would: it is a doubt about a test and no broken build, and a judge is asked, with each such test as a risk. **A test that could not be decided is a risk**: the worker may have nothing to correct, and a judge is asked. [DR-0029: A test is held to the code it is about](DR-0029-a-test-is-held-to-the-code-it-is-about.md) refines which faults a test is held to.

**A project turns it on in its policy** ([DR-0026: A flow declares what a project can configure](DR-0026-a-flow-declares-what-a-project-can-configure.md)), with the command that runs one test, the files that may be given faults, the files among them that never are, and the limits. The file and the name of a test reach the command as environment variables and never in the command line, because they come from the candidate ([DR-0021: A check is a command line in a checkout of the candidate](DR-0021-a-check-is-a-command-line-in-a-checkout-of-the-candidate.md)).

**The faults are made by replacing text**, with a small scanner of the runtime's own. Types are removed with `stripTypeScriptTypes` of Node, which keeps every position. No dependency is added.

## Consequences

- A test gets credit only for a fault it was seen to find. A test that was shown can still miss other faults.
- It works for JavaScript and TypeScript that runs as it is written. Tests of other languages, of JSX or of code that is built into other files are not decided.
- A test that signals a failure by throwing an ordinary error is not decided.
- The step costs time: a run of one test for each fault.
- The checks and these runs are not isolated. A fault in code that removes files or stops processes could do harm, so a project chooses which files are given faults. A project that allows a whole directory has to except a new file in which a fault could do harm before the change that adds it. A candidate can still forge a report.
- A judge can accept a change with a test that no fault could make fail.
