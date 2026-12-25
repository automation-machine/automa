---
status: accepted
---
# DR-0020: GitHub is reached through the gh command

Accepted by an Automa maintainer on December 25, 2026 ("DR-0020 er accepteret"). It was written with the first adapter for a host. The adapter was run against GitHub the same day, on a pull request made for the trial.

## Context

An approval is published to the host where the work is integrated, once ([DR-0016: An action outside the repository has a key the host is asked for](DR-0016-an-action-outside-the-repository-has-a-key-the-host-is-asked-for.md)). GitHub is the first host. Reaching it needs the user's access on a developer's computer and a token in a CI, and Automa should hold neither.

## Considered options

- **Call the GitHub API directly.** No tool to install. Automa would have to find, store and send a token, and handle sign-in on a developer's computer.
- **Use GitHub's library for JavaScript.** Typed calls. It is another dependency, and the token question is the same.
- **Call the `gh` command.** Chosen.

## Decision

**Automa reaches GitHub by running `gh`.** The command holds the user's access on a developer's computer and reads a token from the environment in a CI. Automa never sees either.

**An approval is a comment on the open pull request that holds the candidate's commit.** The comment carries the key of its step in a hidden line, and the adapter looks for that line before it comments, so an interrupted run does not comment twice.

**A candidate without an open pull request is a fault.** The run stays where it is and publishes when it is taken up after the pull request exists.

**The policy says where a flow publishes.** A project that does not use GitHub keeps its approvals on the computer that ran the flow.

[The harness adapters](../adapters.md#github) describes the calls.

## Consequences

- `gh` must be installed and signed in where a flow publishes to GitHub. It is on GitHub's own runners.
- The comment is written in the name of whoever is signed in to `gh`, not in Automa's name. It holds the summary of the review as the reviewer wrote it, so an agent's text is published under that person's name.
- GitHub does not count a comment as a review, so it does not approve the pull request under GitHub's own rules. The integration check decides whether the candidate may be integrated.
- Another host needs its own adapter with the same two operations: find a publication by its key, and publish.
