---
status: proposed
---
# DR-0033: A project chooses who does each of the five tasks of a host

Proposed on January 1, 2027, from a conversation with the owner, and reworded the same day. Its first wording had one host do all five tasks and named GitHub as the first. The owner then said that a project does not have to use GitHub at all ("Automa bør kunne bruges til andre også") and that Automa has to serve those who run it on their own computer as well as those who run it with a provider ("Så vi skal være åbne for begge"). The file keeps its first name, because a document is never renamed. The record stays `proposed` until a trial has run a change from a proposal to an integrated result with a provider doing at least one of the tasks.

## Context

A project can use Automa today only from a clone of Automa, on the computer of the person who starts a run. Three things keep other projects out, and each was put into the inbox on December 31, 2026:

- A worker that writes has no commands ([DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md)), so a mistake a compiler would show costs a failed round. In a project with a slow build in a compiled language that uses up the limit.
- Automa is not something a project can install.
- Work comes in only when somebody at that computer runs a command.

Projects keep their work in different places. One has its tickets in Jira, its repository at GitLab and its builds at CircleCI. Another has everything at GitHub. A third is one person with a repository on their own computer and no account anywhere. People who work for a company want the work to run without anybody's computer being on, with several people who decide.

[The vision](../vision.md) says that the same flow runs on a developer's computer, in the cloud and in GitHub Actions, and that everything must work on a user's machine.

## Considered options

- **Five tasks, each with an interface of its own. The user's computer does all five, and a project hands each one to a provider when it wants to.** Chosen.
- **One host that does all five tasks, with GitHub as the first.** This was the first wording of this record. It is simple to describe. A project with its tickets in one place and its repository in another could not use it.
- **Build for GitHub inside Automa.** It is the shortest way to a first user. The code of Automa would then hold the words of one provider, and every other provider would have to be fitted around them.
- **Build a separate product for GitHub, with no interface between.** It could use everything GitHub has. It would be a third start after Cliewen and openspec-schemas, and a flow written for it would run nowhere else.
- **Run Automa as a service that projects connect to.** A project would install it with one click. Somebody would have to operate the service and keep the tokens and model keys of other people, and every project would depend on it.

## Decision

**A host has five tasks, and each is an interface of its own:**

1. Proposals come in.
2. A person's decision is given, and it is known who that person is and which right they have.
3. The work is run.
4. A candidate is shown.
5. What may be integrated is enforced.

A flow knows the tasks and not who does them. The same flow, the same policy and the same events give the same next step, whoever does a task.

**The user's computer does all five, with any Git.** It needs no remote and no account. This is the setup Automa recommends first, and the one Automa is tested on. Nothing in Automa depends on a provider.

**A project hands a task to a provider one at a time.** It can keep its proposals in a ticket system and leave the other four tasks on its own computers, or hand all five to one provider.

**What belongs to one provider lives in a pack outside Automa.** A pack holds the adapters and the setup for that provider. The pack for GitHub is built in a repository of its own, for open source projects and projects of one person, and it is the first that takes over all five tasks.

**A pack runs with the project's own keys, on computers the project chooses.** Automa operates no service and holds no token of a project.

**A project's build, deployment and environments stay its own.** Automa starts nothing there and reads what the project's checks report.

[DR-0034: Only a run changes the code, and everyone else proposes or decides](DR-0034-only-a-run-changes-the-code.md) says what a proposal is and who decides. [The five tasks of a host](../host-tasks.md) gives the design of the five interfaces, which is the first work of the milestone `host-tasks` ([the milestones](../milestones.md)).

## Consequences

- The commands of Automa do the five tasks on the user's computer today with no interface between them and the flows. They have to be separated before a provider can take a task over.
- `src/adapters/github.ts` publishes an approval as a comment on a pull request ([DR-0020: GitHub is reached through the gh command](DR-0020-github-is-reached-through-the-gh-command.md)). It is the one piece of a provider in Automa, and it moves to the pack for GitHub when that pack exists.
- Running with a provider asks for things the user's computer does not: the work goes on while nobody's computer is on, several people decide and the provider says who they are, the rule is enforced where the work is integrated, the worker is kept apart from the rest of the computer, and the key of the model belongs to the project. None of it is built, and the interfaces have to leave room for it.
- A person's subscription to a model is for that person's own use. The terms of Claude Code, as read on January 1, 2027, ask whoever builds a product or a service to use a key that is paid for by use. On the user's computer a worker can run with the person's own login. A pack that runs on a provider's computers uses a key of the project.
- The tests of a candidate run on the computer of the runtime. A check is no longer given the runtime's whole environment ([DR-0035: A policy names what a check may see](DR-0035-a-policy-names-what-a-check-may-see.md)), which is not enough by itself: the check runs as the same user and can still reach a key. Before the code of anybody but a maintainer is checked where a key is, it also needs another user, a container, or a job without the keys.
- Two things were read from GitHub on January 1, 2027, and a pack has to respect them. On a public repository everyone has the right `read`, so a decision needs at least the right to write. A comment carries the time it was last changed, so an approval can be held to a text that was not changed afterwards.
- A computer that a provider lends for one job has the project's tools on it and is thrown away afterwards, so a worker can be allowed to build and test there. [DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md) is decided again for that case.
- Automa has to be released as something a project can install, with formats that hold from one version to the next.
- **Not built:** the interfaces, apart from publishing. The user's computer does the five tasks through the commands. The flows that ask a judge can publish their questions there, and the inbox flow the answer to a proposal ([publishing to a host](../specs/publishing.md)), and one adapter publishes an approval to GitHub. The change and PR review flows can also publish a candidate and how a run ended.
