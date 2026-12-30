---
status: accepted
---
# DR-0008: Evidence is bound to what it was produced from

Accepted by an Automa maintainer on December 24, 2026 ("Jeg accepterer DR-0007 - 0010"), after the PR review trial; the parts the trial did not prove are named under the consequences. Proposed on December 23, 2026. It carries over candidate-bound acceptance and the predecessor's Decision 065, and takes the binding of test reports and reviews from Cliewen.

## Context

A passing test says something only about the code it ran against, with the tests and the configuration it used. A review says something only about the revision the reviewer read. An approval given to one candidate must not pass to another because the files have the same names. An agent can also report success that no test produced, or run a weakened test suite from its own branch.

## Decision

**What must be shown is agreed before the code is written.** A change states its acceptance criteria, each with an acceptance ID, and the evidence that will show each one, before implementation starts.

**Evidence is produced by the runtime.** Required tests are run by trusted code on the candidate as it is committed, apart from the working tree a worker used, and isolated from the rest of the machine where the environment allows. The result is recorded as the runner returned it; a worker's statement about a result is not evidence.

**Every piece of evidence names its inputs:** what it was produced from, by which rules, and with which test basis. [How the kernel runs a flow](../kernel.md#checks-and-evidence) describes what is recorded.

**The runtime names the inputs on a result.** It knows what it gave a worker, so it writes that on the result itself, and a worker does not repeat it. Amended on December 25, 2026: an agent that had to repeat a commit copied its 40 characters wrongly, and its review was rejected for it.

**A reference to another input is a rejection.** A review that is well formed but refers to another revision is rejected, as is a report whose inputs do not match the candidate under decision.

**A changed input voids what depends on it.** When the candidate changes after a review or an approval, the runtime computes the diff again and repeats the affected checks. Until a narrower rule has been proven, every check is repeated on the changed candidate.

**One exception: reviews carried over to a candidate that was brought up to date.** Added on December 28, 2026, approved with the plan of the change that built it. In the change flow, when the base moved and none of the files that came in is one the change touches or one the reviews were made against, the reviews and the acceptance count for the updated candidate. The verification and the checks still run on it, and the reviews keep naming the candidate they were made on. This rule has not been shown to miss nothing: the base can change the behavior of a file the change uses and does not touch, and only the checks can catch that. The risk is accepted ([a moved base](../change-flow.md#a-moved-base)).

**A second exception: a review of a correction.** Added on December 30, 2026, approved with the plan of the change that built it. In the change flow, after a correction every review runs again, but on the difference since the last reviewed candidate, and a verdict of shown is kept while the files it was made on and the tests that name its criterion are unchanged. The required checks still run in full on every candidate. This rule has not been shown to miss nothing: a fault that the first review missed in code no correction touches is no longer looked for, and a verdict is kept although a file it rests on changed when the reviewer did not name that file. The risk is accepted ([a review of a correction](../change-flow.md#a-review-of-a-correction)).

**The test basis is controlled.** The policy says which test commands are required and which files make up the tests and their configuration. A candidate that changes one of them is shown to the judge as a risk, and a policy never decides such a request on its own.

**A test that a candidate adds is not such a change.** Amended on December 26, 2026 ("ja, mulighed 1, og ret DR-0008": yes, the first option, and correct this record). Nearly every change adds a test, so a rule that counted them would send every change to a person, and a new test takes nothing away from what the checks proved before. What counts is a change to the configuration of the checks, and a test the base already had that the candidate alters or removes. The other options were to count every change to a test, as this record read before, and to exempt the change flow from the rule. The change flow follows the amended rule. The PR review flow does not yet: it lists every changed file that matches the `testBasis` of its policy, so a project that names its tests there is asked about an added test too, and one that leaves them out, as Automa does, is not asked about a removed one.

**Records do not invalidate themselves.** Evidence and the run's log are bookkeeping. A candidate is identified by its content without them, so writing and committing them does not change the candidate they describe ([DR-0017: A run's log is kept on the branch it is about](DR-0017-a-runs-log-is-kept-on-the-branch-it-is-about.md)).

**Missing, invalid or outdated evidence never leads to an approval.**

## Consequences

- An approval can be replayed: the record names everything the decision was made from.
- Repeating every check after a correction costs time. A narrower rule can come later, if it is shown to miss nothing.
- A new commit on the base does not void what was shown about a candidate, as long as the policy is unchanged: the review and the checks were about the candidate's own content.
- The PR review trial proved the binding of a review, of the checks and of an approval, and that a changed candidate repeats every step ([the kernel and its first trial](../kernel-trial.md#what-the-trial-showed)). Acceptance criteria agreed before the code is written belong to the change flow, which has run with real agents since December 28, 2026: a person approves the criteria, the runtime writes them into the specs before the work starts, and a plan review gives a verdict for each. That is a few runs and no proof of how well it holds. One part is decided and not yet built: isolation of the checks, which the evidence today records as absent.
- Evidence supports a judge's decision. Whether it is sufficient stays the judge's call ([DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md)).
