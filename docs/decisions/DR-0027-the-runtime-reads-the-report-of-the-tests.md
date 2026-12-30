---
status: accepted
---
# DR-0027: The runtime reads the report of the tests

Proposed on December 30, 2026, with the change that built it, and accepted the same day.

## Context

The runtime knew that a test file mentions each new or reworded acceptance criterion and that every check ended with 0. A test that was skipped, filtered out or never picked up still counted. Evidence is produced by the runtime ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)), so what says that a test ran cannot come from an agent that read an output.

## Considered options

- **Read the TAP output of Node.** Node writes it itself and gives the place of each test. Few other test runners write it, so JUnit XML would still need a reader of its own.
- **A reporter of Automa's own that writes the events of Node's runner as JSON.** It could hold every field. Every project would have to load a file of Automa into its test command, and it would work for Node only.
- **A step of its own in the flow after the checks.** The diagram would show it. The report lies in a checkout that is removed when the checks end, and a check could have passed while the tests of a criterion were skipped.
- **A check names a report, the runtime reads it, and the report decides with the exit code whether the check passed. The form is JUnit XML.** Chosen.

## Decision

**A check of the change flow can name the report of its tests**, with its form and path. The runtime removes what is at the path before the check, reads the file afterwards and records, for each criterion the change adds or rewords, the tests that name it with their outcomes.

**"The check failed" keeps one meaning.** A check with a report passes only when it ended with 0 and each of these criteria has at least one test, all of which passed. Everything the flow does for a failing check follows.

**The form is JUnit XML.** Node's test runner writes it without a dependency, and many other runners write it too. The form is named in the policy, so another one can be added.

**A project without a report goes on as before**, and the judge is told that no report shows that the tests ran.

## Consequences

- The acceptance ID has to be in the name of a test or of a group around it, where a report is named.
- "Every one passed" is taken literally: a test that skips itself on some system keeps a change back that rewords its criterion there.
- The checks are not isolated, so a candidate can forge its report. Isolation of the checks is still to be built.
- A test the runner never picked up is not missed when another test of the same criterion passed.
