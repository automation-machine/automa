---
status: accepted
---
# DR-0017: A run's log is kept on the branch it is about

Accepted by an Automa maintainer on December 24, 2026 ("DR-0017 er accepteret"). It was written with the integration check, after the maintainer asked whether the logs could simply be kept on the branch that is worked on.

## Context

The integration check reads the log of a run before a candidate is integrated ([DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)), so the log must reach the place where the check runs. Writing the log must not change the candidate it describes ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)), and a project must be able to explain an accepted change after Automa is gone ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)).

## Considered options

- **A Git ref of its own for each run.** Does not touch the branch. It must be pushed and fetched on purpose, a host does not show it, and a host cannot protect it better than a branch.
- **At the host, as an artifact or a comment.** Hard for a worker to write when the runtime runs in a CI. The record then depends on one host and does not follow the repository.
- **In the repository, on the branch the run is about.** Chosen.

## Decision

**The log of a run is a file on the branch the run is about**, in a directory that holds nothing but logs. It follows an ordinary push, shows in the pull request, and stays in the history when the change is integrated.

**The logs are bookkeeping and not part of the candidate.** A candidate is identified by its content without them, and an approval is bound to that content. Committing a log therefore does not void the approval it records.

**The integration check reads the logs from the commit that is integrated.** The candidate may be integrated when one of them is a run that was accepted for exactly this content. Earlier runs stay as history.

**Nothing but logs may be in the directory.** What is there is neither reviewed nor tested as part of the candidate, so the check refuses any other file.

[How the kernel runs a flow](../kernel.md#where-the-log-is-kept) and [the integration check](../integration-check.md) describe the use.

## Consequences

- No setup in a clone or in a CI beyond fetching the history, and the record can be read with ordinary tools.
- The repository grows with every run, and the logs appear in diffs. A project can mark the directory as generated for its host.
- Whoever can write to the branch can write a log. The check finds a log that is inconsistent with the flow or the repository, and it does not find one that is consistent in every line. Protection against that comes from where the runtime runs and from signing, which are not decided here.
- A rebase onto a changed base gives the candidate new content, and it needs a new run.
