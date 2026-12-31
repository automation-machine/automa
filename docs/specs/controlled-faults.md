# Controlled faults

Whoever accepts a change needs to know that the tests it created or altered can fail when the behavior is wrong, because a test that passes can assert nothing. The runtime shows it by putting faults into the code the change touched. [The change flow](../change-flow.md) says how it is done and what it does not show.

## Acceptance criteria

### MUTATION-001: The policy turns controlled faults on and sets their limits

Given a policy of the change flow with the setting for controlled faults, when a run is started, then the policy is valid only if the setting gives the command that runs one test, at least one pattern of files that may be given faults, the time for one run of a test, the time for the whole step and the number of faults for each test, each number a whole one of at least one, and if a check of the policy names a test report. A command that prepares the checkout, and a list of patterns of files that are never given faults, may be left out. No run goes on under a policy that is not valid.

### MUTATION-002: The runtime finds the created and altered tests from the commits

Given a candidate that passed its checks under a policy that turns controlled faults on, when the runtime chooses the tests to try, then it takes each test in the JavaScript and TypeScript test files of the candidate for which no test file of the base holds a test with the same text under the same groups, and no other test. An unchanged test in a changed file and a test that was only moved to another file are not taken. A test inside another test belongs to the outer one. No worker is asked, and the same two commits give the same tests.

### MUTATION-003: The possible faults follow from the commits and the policy

Given a base, a candidate and a policy, when the runtime lists the possible faults, then it lists one for each place of these kinds, inside a function and on a line the change added or altered: a comparison that becomes its opposite, a logical and or or that becomes the other, a true or false that becomes the other, the condition of an if that is negated, and a return with a value that returns nothing. Only JavaScript and TypeScript files that the policy allows and that are neither tests nor test basis are given faults, and nothing in a string, a comment or a regular expression is. The policy allows a file that matches a pattern of the files that may be given faults and no pattern of the files that never are, so a file that both match is left out. The same commits and policy give the same faults in the same order.

### MUTATION-004: A fault never reaches the candidate

Given controlled faults that are tried on a candidate, when the step has ended, also because a command failed or ran out of time, then the candidate, the branches, the index and the working trees of the repository are as they were before the step, and the checkout the faults were made in is removed. That checkout is not the one the checks ran in.

### MUTATION-005: Each test is run alone against the faults it exercises, one at a time

Given a created or altered test, when it is tried, then the command of the policy runs that test alone, first without a fault, and then with one fault at a time in the code. Only faults in functions that ran during the run without a fault are tried, in an order that follows from the list of possible faults and those functions, until one shows the test (MUTATION-006), all are tried or a limit of the policy is reached. When a test that names an accepted criterion survived, the faults that left it passing are then also tried on the shown tests that exercise them, as far as is needed to tell whether their lines belong to it (MUTATION-013). These runs count towards the same limits and are recorded with the test they were made on. The command is given the file and the name of the test as environment variables, and nothing from the candidate is put into the command line.

### MUTATION-006: Only a failed assertion shows that a test can fail for the right reason

Given a test that passes alone without a fault, when it is run with a fault, then the fault shows the test only if the test report, read by the reader the checks use, holds that test as failed on an assertion. A run in which the code does not load or compile, that runs out of time, that leaves no report that can be read or no result of that test, or in which the test fails on another error than an assertion does not show it, and is recorded as such and not as a fault the test survived.

### MUTATION-007: A test that survives the faults in the code it is about sends the work back

Given a created or altered test for which every fault it exercises was tried, none showed it, and at least one left it passing on a line that belongs to it (MUTATION-013), when the step has ended, then the test has survived. While failed rounds are left, the work goes back to the implementer, who is given each such test by file and name, with each fault on such a line that left it passing by file, line, and the code before and after, and is not given the faults on lines that do not belong to the test. This uses one failed round, whatever number of tests there are.

### MUTATION-008: A test that could not be decided is a risk and is not sent back

Given a created or altered test that is neither shown nor survived by MUTATION-007, when the result is to be accepted, then the request lists it under a risk with the reason, and the policy does not accept on its own. The judges the policy names may answer it, and the work is not sent back for it. The reasons are that every fault it exercises was tried, at least one left it passing and none showed it, and it stands for a test of the base and names only criteria whose behavior the plan leaves alone (MUTATION-013); that, for any other test, every fault that left it passing is on a line that belongs only to other criteria; that the only changed code it exercises that has a place for a fault is in files the policy does not allow faults in; that it exercises no place that can be given a fault in any file, also when it names a criterion and exercises only code the change did not touch; that a limit of the policy was reached before every fault was tried or before it was known whether a line belongs to it; that no fault left it passing and none made an assertion fail; that it did not pass alone without a fault; that its name is computed, so it cannot be run alone; and that the checkout could not be prepared, or a file in it could not be given a fault.

### MUTATION-009: The reviews and the judge are given the record of the faults

Given a candidate on which controlled faults were tried, when a review task is given out or a judge is asked to accept the result, then what they are given names the candidate the faults were made in and holds each created or altered test with whether it was shown, survived, or was not decided and why, and each fault that was tried on it with its file, line, code before and after, and how the test ended. The log holds the same in an event of its own.

### MUTATION-010: Without the setting no fault is made, and the judge is told

Given a policy without the setting for controlled faults, when a change is run, then the reviews follow the checks with no step between them, and the request to accept the result says that it was not tried whether the created and altered tests can fail. This is not listed as a risk, so a policy that accepts on its own still does so.

### MUTATION-011: The record is carried over together with the reviews

Given an accepted result whose reviews are carried over to a candidate that was brought up to date, when the checks have passed on that candidate, then no fault is tried again, and the record still names the candidate the faults were made in. When the reviews run again after a moved base, the faults are first tried on the updated candidate, with the tests and the faults computed against the new base.

### MUTATION-012: The integration check holds the record of the faults to the repository

Given the log of a change whose policy turns controlled faults on, when the integration check runs, then it computes the created and altered tests, the criteria they name, which of them stand for a test of the base and the possible faults from the commits and the policy, and takes from the approved plan which criteria it adds or rewords with a change of behavior. The log does not let the candidate be integrated if the record the reviews went on from is missing, names another candidate than the one that was reviewed, leaves out such a test or holds another, holds a fault that is not among the possible ones, holds more faults for a test than the policy allows, calls a test shown without a fault that made an assertion fail, or gives another outcome to a test that survived by MUTATION-007. The same holds if the run went on to the reviews with a test that survived while a failed round was left. It also holds if the record says that a test stands for a test of the base and names only criteria whose behavior the plan leaves alone, and the commits and the plan do not give that by MUTATION-013, that a test survived only on lines of other criteria and the recorded results do not give that by MUTATION-013, or that a test exercises only files the policy leaves out and names none, one the policy allows faults in or one the change did not alter. A log that agrees passes, also with a test that survived at the limit and that a judge accepted. The check runs no test, so it does not say whether a recorded outcome, or which functions a test exercised, is what happened.

### MUTATION-013: The runtime tells from the commits, the plan and the recorded results which changed code a test is about

Given a created or altered test that survived a fault, when the runtime decides whether the line of that fault belongs to the test, then the line does not belong to it in two cases only. In the first, the test stands for a test of the base and names at least one accepted criterion, and the plan neither adds a criterion it names nor rewords one with a change of behavior. In the second, a fault on that line made another created or altered test fail on an assertion, that other test names an accepted criterion, and no test that a fault on that line made fail on an assertion names a criterion the surviving test names. In every other case the line belongs to it. A test stands for a test of the base when a test file of the base holds one with the same name under the same groups that no test of the candidate equals in groups and text; at most one test of the candidate stands for each test of the base. A test names a criterion by the acceptance ID in its own name or in that of a group around it, and only a criterion that the specs of the candidate hold and that is not retired counts. To a test that names no such criterion, every changed line it exercises belongs. No worker is asked, and the same commits, plan, policy and recorded results give the same answer.

### MUTATION-014: Tests that are not decided for the same reason are one risk

Given a result with created or altered tests that were not decided, when a judge is asked to accept it, then the request lists one risk for each reason that occurs and none for a single test beside it. The risk gives the reason once, the number of the tests, and each test by file and name. For tests that exercise only changed code in files the policy leaves out, it also names those files, each once.

### MUTATION-015: A test that survives at the limit of failed rounds is a risk for a judge

Given a candidate that passed its checks and has a test that survived by MUTATION-007, when no failed round is left, then the run does not stop, and the reviews follow as for a candidate without such a test. When the result is to be accepted, the request lists one risk for each such test, by file and name, with each fault on a line that belongs to it that left it passing, by file, line, and the code before and after. The policy does not accept on its own, and the judges it names may answer the risk.

### MUTATION-016: Tests that survived at the limit go along when the work goes back

Given a candidate with tests that survived at the limit of failed rounds (MUTATION-015), when its work goes back to the implementer for a fault of a review or because a judge asks for a change, then the implementer is given these tests with their faults, as MUTATION-007 gives them, beside what the work goes back for.
