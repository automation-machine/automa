---
status: proposed
---
# DR-0008: Evidence is bound to what it was produced from

Proposed on December 23, 2026. It carries over candidate-bound acceptance and the predecessor's Decision 065, and takes the binding of test reports and reviews from Cliewen.

## Context

A passing test says something only about the code it ran against, with the tests and the configuration it used. A review says something only about the revision the reviewer read. An approval given to one candidate must not pass to another because the files have the same names. An agent can also report success that no test produced, or run a weakened test suite from its own branch.

## Decision

**What must be shown is agreed before the code is written.** A change states its acceptance criteria, each with an acceptance ID, and the evidence that will show each one, before implementation starts.

**Evidence is produced by the runtime.** Required tests are run by trusted code in an isolated environment. The result is recorded as the runner returned it; a worker's statement about a result is not evidence.

**Every piece of evidence names its inputs.** It records the candidate revision or snapshot it was produced from, the base, the spec, the versions of the flow and the policy, and the test basis: the test commands, the tests and their configuration.

**A reference to another input is a rejection.** A review that is well formed but refers to another revision is rejected, as is a report whose inputs do not match the candidate under decision.

**A changed input voids what depends on it.** When the candidate changes after a review or an approval, the runtime computes the diff again and repeats the affected checks. Until a narrower rule has been proven, every check is repeated on the changed candidate.

**The test basis is controlled.** The policy says which test commands are required and who may change the tests and their configuration. A change to the test basis is visible in the evidence and to the judge.

**Records do not invalidate themselves.** Evidence and the run's log are bookkeeping, stored so that writing them does not change the candidate they describe.

**Missing, invalid or outdated evidence never approves.**

## Consequences

- An approval can be replayed: the record names everything the decision was made from.
- Repeating every check after a correction costs time. A narrower rule is a later optimization that must show it loses nothing.
- Where the records are stored, in the repository or beside it, is designed with the kernel and the PR review trial.
- Evidence supports a judge's decision. Whether it is sufficient stays the judge's call ([DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md)).
