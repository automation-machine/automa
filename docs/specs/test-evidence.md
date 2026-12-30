# Evidence from the tests

Whoever accepts a change needs to know that the tests of each acceptance criterion ran on exactly this candidate and passed, from what the test runner reported and not from what an agent read. [The change flow](../change-flow.md) says where the runtime reads the report.

## Acceptance criteria

### EVIDENCE-001: The policy says which check gives a test report, in which form and where

Given a policy of the change flow in which one check names a test report, with its form and the path of its file, when a run is started, then the policy is valid and the runtime reads that report after that check. A policy that names a form the runtime does not read, a path that leads out of the checkout, or a report on more than one check is not valid, and no run goes on under it.

### EVIDENCE-002: A check with a test report passes only when every criterion has tests that ran and passed

Given a check that names a test report, when it has run on a candidate, then it has passed only if it ended with 0 and the report holds, for each criterion the plan added or reworded, at least one test that names it, and every test that names it passed. A test that was skipped or is marked as still to be done has not passed. Otherwise the check has failed, with everything that follows from a failing check, and the implementer is also given the ID of each criterion that is not shown, with the name and the outcome of each test that names it, or that the report holds none. This uses one failed round, whatever number of criteria are not shown and whether or not the command failed too.

### EVIDENCE-003: A test in the report names a criterion by its own name or that of a group around it

Given a test report, when the runtime finds the tests of a criterion, then it takes every test whose own name, or the name of a group that encloses it, holds the whole acceptance ID. A longer ID that begins with the same characters is another ID, and a test may name several criteria. An ID that stands only in the text of a test file, such as in a comment, does not make a test in the report one of that criterion.

### EVIDENCE-004: A report that is missing or cannot be read fails the check

Given a check that names a test report and ended with 0, when the file is not there, is cut off or is not in the form the policy names, then the check has failed, and the implementer is told what is wrong with the report and its path. When the command itself failed and left no report that can be read, the implementer is given the output of the check and no complaint about the report.

### EVIDENCE-005: Only a report that the check itself wrote counts

Given a candidate that holds a file at the path of the report, or an earlier check that wrote one there, when the check that names the report does not write it anew, then the report counts as missing, whatever the old file says.

### EVIDENCE-006: The reviews and the judge are given the tests of each criterion with their outcomes

Given a policy that names a test report, when the checks have passed on a candidate and a review task is given out or a judge is asked to accept the result, then what they are given holds, for each criterion the plan added or reworded, the name and the outcome of every test that names it, and the candidate the tests ran on. A review of a correction is given this for every such criterion, also for one whose earlier verdict is kept. The log holds the same in the event of the checks.

### EVIDENCE-007: Without a test report the flow runs as before, and the judge is told

Given a policy in which no check names a test report, when a change is run, then a check passes when its command ended with 0, and the request to accept the result says that no report shows that the tests of the criteria ran. This is not listed as a risk, so a policy that accepts on its own still does so.

### EVIDENCE-008: The integration check holds the recorded evidence to the plan, the policy and the candidate

Given the log of a change whose policy names a test report, when the integration check runs, then the log does not let the candidate be integrated if the checks it went on from lack the evidence, name another candidate than the one that was verified, leave out a criterion the plan added or reworded or hold another, list a test whose recorded names do not hold the ID, or show a criterion without a test or with a test that did not pass. The same holds when no test file of the candidate names a criterion that the evidence shows. A log that agrees passes. The check runs no test, so it does not say whether a recorded outcome is what happened.
