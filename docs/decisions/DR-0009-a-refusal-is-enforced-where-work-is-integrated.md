---
status: accepted
---
# DR-0009: A refusal is enforced where work is integrated

Accepted by an Automa maintainer on December 24, 2026 ("Jeg accepterer DR-0007 - 0010"), after the PR review trial; the parts the trial did not prove are named under the consequences. Proposed on December 23, 2026. It replaces the predecessor's Decision 047, under which Automa reported and never blocked.

## Context

[DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md) makes the runtime the only one that takes a step inside a flow. On a developer's computer, a worker often has the same file permissions as the runtime: it can edit the policy, the log or earlier evidence, or commit and push without the runtime. A local command cannot protect a separate way to the integration branch.

Everything Automa does must also work on a user's machine. It may not depend on setup in each clone, such as a Git hook, or on access to the user's host.

## Considered options

- **Report only.** The predecessor's choice. A project learns of a violation and nothing stops it.
- **Enforce locally.** Needs a sandbox or separate accounts on every machine, which Automa cannot require.
- **Order locally, enforce at integration.** Chosen.

## Decision

**Locally, the runtime gives order and a record.** It runs the flow and refuses a transition that the flow does not allow. It does not claim to stop a worker that acts outside it.

**The refusal is enforced at integration.** A check that anyone can run, on any CI, replays a run's log against the flow and the repository: the recorded events lead to the accepted state, the evidence names the candidate being integrated, and the flow and the policy are the trusted versions. A project makes that check required for its integration branch. Automa ships the check and a worked example; the rule on the host belongs to the project.

**The policy and the flow are read from a trusted revision.** The check takes them from the base that the candidate is integrated into, not from the candidate, so a change cannot loosen the rules it is judged by. A change to a flow or a policy is itself a change that a judge accepts.

**A worker gets only the permissions its step needs.** A review step is read-only. A correction is a separate step with its own permissions. Where the environment allows isolation, such as a container or a CI job, the runtime uses it and keeps the policy, the run's state, the approvals and earlier evidence outside what the worker can write.

**What could not be verified is stated.** When the runtime runs without isolation, the record says so.

## Consequences

- A project without a required check gets order and traceability, and no enforcement. Automa says this plainly.
- The same check serves a solo developer on one computer and a factory.
- The guarantee depends on the integrity of the host's rule and of the trusted revision. Signing the records is a later question.
- Whoever can write to the branch can write a log. The check finds a log that is inconsistent with the flow or the repository. It does not find one that is consistent in every line, and it trusts a recorded check result without running the check again.
- The PR review trial proved the check, the policy read from the base, and the case where a worker changes the policy or runs against a base of its own ([the kernel and its first trial](../kernel-trial.md#what-the-trial-showed)). The read permission is since enforced by the runtime ([DR-0018: The runtime verifies that a worker only read](DR-0018-the-runtime-verifies-that-a-worker-only-read.md)). Two parts are decided and not yet proven: a project's own flow read from the trusted revision, and isolation.
