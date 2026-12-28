---
status: accepted
---
# DR-0018: The runtime verifies that a worker only read

Accepted by an Automa maintainer on December 24, 2026 ("ja"), after both adapters had run the PR review flow with a real agent. It was written with the first two harness adapters.

## Context

A review step is read-only ([DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)). In the trial the permission was only stated in the task. An agent harness can be told to offer its agent no tool that writes, but each harness does this in its own way, its configuration can be influenced by files in the directory it runs in, and a check must never assume that a worker followed its instructions ([DR-0010: Agents are replaceable workers](DR-0010-agents-are-replaceable-workers.md)).

## Considered options

- **Rely on the tool restrictions of the harness.** This needs little code, but the guarantee then differs from harness to harness and rests on each one's configuration.
- **Run every worker in a sandbox or a container.** This is the strongest guarantee, but it needs setup on every machine, which Automa cannot require.
- **Give the worker a copy of the candidate and compare it afterwards.** Chosen.

## Decision

**A worker that reads a candidate works in a directory the runtime made**, holding the files of the candidate's commit. It never works in the repository's working tree.

**The runtime compares the directory with the commit when the worker is done.** A file that was changed, added or removed fails the task, whatever the harness was told and whatever the worker answered.

**The directory of a review also holds the output of the checks.** Amended on December 28, 2026, with the change that gives a reviewer the full output of each check, and approved when that change was accepted ("ja, accepter ændringen": yes, accept the change). The runtime writes these files under a name the candidate does not use. When the worker is done, it verifies that they are as it wrote them, takes them out, and compares the rest with the commit. A change to either fails the task. The other option was a second directory beside this one, which every adapter would have had to permit.

**An adapter still restricts its harness as far as the harness allows.** The restriction keeps an agent from trying, and the comparison is what the record relies on.

[The harness adapters](../adapters.md) describes both.

## Consequences

- The read permission means the same for every harness, and a new adapter does not have to prove it again.
- The repository cannot be changed by a reviewer through its files, because the reviewer never has them.
- The comparison covers the directory only. It does not show that a worker left the rest of the machine or the network alone; that needs isolation, which is not built.
- A task that lets a worker write needs its own rule for what it may change. [DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md) gives it.
