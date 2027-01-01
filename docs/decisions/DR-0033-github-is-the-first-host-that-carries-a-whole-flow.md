---
status: proposed
---
# DR-0033: GitHub is the first host that carries a whole flow

Proposed on January 1, 2027, from a conversation with the owner ("GitHub er blot en vært. Automa er større end det. Men mange anvender GitHub, bl.a. OpenSource og solo projekter og AI agenter"). It stays `proposed` until a trial on a real repository has run a change from an issue to an integrated result.

## Context

A project can use Automa today only from a clone of Automa, on the computer of the person who starts a run. Three things keep other projects out, and each was put into the inbox on December 31, 2026:

- A worker that writes has no commands ([DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md)), so a mistake a compiler would show costs a failed round. In a project with a slow build in a compiled language that uses up the limit.
- Automa is not something a project can install.
- Work comes in only when somebody at that computer runs a command.

Many projects already keep their issues, their pull requests, their rights and their build on GitHub: open source projects, projects of one person, and projects where agents do the work. GitHub has what Automa would otherwise have to build for them: a place where anyone can propose, a record of who may decide, computers that are thrown away after a job, and a rule for what may reach a branch.

[The vision](../vision.md) says that the same flow runs on a developer's computer, in the cloud and in GitHub Actions, and that everything must work on a user's machine.

## Considered options

- **Treat GitHub as one host among several, and carry a whole flow on it first.** Chosen.
- **Build a separate product for GitHub.** It could use everything GitHub has without an interface between. It would be a third start after Cliewen and openspec-schemas, and a flow written for it would run nowhere else.
- **Run Automa as a service that projects connect to, such as a GitHub App on Automa's own servers.** A project would install it with one click. Somebody would have to operate the service and keep the tokens and model keys of other people, and every project would depend on it.
- **Stay on the user's computer until the flows are complete.** Nothing new is built. The three things above stay as they are, and Automa's only user remains Automa.

## Decision

**A host has five tasks, and a flow knows only the tasks.** A host is where proposals come in, where a person's decision is given and the host says who that person is, where the work is run, where a candidate is shown, and where what may be integrated is enforced. The same flow, the same policy and the same events give the same next step on every host.

**GitHub is the first host that carries all five.** An issue or a pull request is a proposal, a comment or a review of a person with the right is a decision, a runner of GitHub Actions is where the work is run, a pull request shows the candidate, and a required check with a protected branch enforces the integration ([DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)).

**Automa runs in the project's own GitHub Actions, with the project's own model key.** Automa operates no service and holds no token of a project.

**The user's computer stays a host.** What a project can do on GitHub it can do locally with the commands, so nothing depends on access to GitHub.

**A project's build, deployment and environments stay its own.** Automa starts nothing there and reads what the project's checks report.

[DR-0034: Only a run changes the code, and everyone else proposes or decides](DR-0034-only-a-run-changes-the-code.md) says what a proposal is and who decides. The design of the host interface is written when the milestone `github-host` is taken up ([the milestones](../milestones.md)).

## Consequences

- A runner is a computer of its own with the project's tools on it, so a worker can be allowed to build and test there. [DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md) is decided again for that case.
- Automa has to be released as something a workflow can name, with formats that hold from one version to the next.
- On a public repository anyone can write an issue. Only a decision of a person with the right may start work, and a workflow that a fork started must never see a key.
- A project pays for its own model use, and for runner time where GitHub charges for it.
- A second host shows which parts of the five tasks are general. Until then the interface is shaped by GitHub and by the local commands.
- **Not built:** all of it, apart from publishing an approval as a comment on a pull request ([DR-0020: GitHub is reached through the gh command](DR-0020-github-is-reached-through-the-gh-command.md)).
