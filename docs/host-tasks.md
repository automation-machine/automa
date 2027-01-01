# The five tasks of a host

**Status: a design, of which steps 1 to 5 of [the order of the work](#order-of-the-work) are built.** An Automa maintainer agreed to it on January 1, 2027. [DR-0033: A project chooses who does each of the five tasks of a host](decisions/DR-0033-github-is-the-first-host-that-carries-a-whole-flow.md) gives the choice and its reasons. [Order of the work](#order-of-the-work) says what is built first.

Automa runs today on the computer of the person who starts a run, and everything around a flow happens there: an item is put in with a command, a decision is typed into a terminal, and the result is integrated into a local branch. A project that keeps its tickets in Jira, its repository at GitLab and its builds at CircleCI cannot use that, and neither can a company that wants the work to run while nobody's computer is on.

This design names the five things that happen around a flow and says how each can be done by somebody else. The user's computer keeps doing all five, with any Git, and a project hands a task to a provider when it wants to. Enforcement needs nothing new in Automa, and proposals need little.

## The tasks

```mermaid
flowchart TB
  proposals["proposals<br>1: proposals come in"]
  decisions["decisions<br>2: a decision is given"]
  work["work<br>3: the work is run"]
  shown["shown<br>4: a candidate is shown"]
  enforced["enforced<br>5: integration is enforced"]
  integrated(["integrated"])
  proposals -- "1: an item" --> decisions
  decisions -- "2: taken up<br>approve<br>change" --> work
  work -- "3: a question" --> shown
  shown -- "4: asked" --> decisions
  decisions -- "5: accept" --> enforced
  enforced -- "6: may be integrated" --> integrated
  classDef task fill:#e5e7eb,color:#000
  class proposals,decisions,work,shown,enforced task
```

| Task | What it is | On the user's computer today |
|---|---|---|
| proposals | Somebody says what they want changed | `automa start intake` writes an item into a log, with a reference to where it came from when one is given |
| decisions | A maintainer answers a question of a run, and it is known who answered | `automa answer` records the answer with a name that is declared and not verified, and says where the name came from |
| work | The runtime and the workers take the steps of a run | In the process that ran the command. The log is a file in the working tree |
| shown | A person sees what is asked, what was made and how it ended | The question is printed in the terminal. The change, PR review, inbox and place flows can also publish their questions, the change and PR review flows a candidate and how a run ended, and the inbox flow the answer to a proposal, as files on this computer. One adapter can publish an approval to GitHub |
| enforced | Nothing is integrated that no run accepted | `automa check` is a command that somebody has to run |

| | From | When | To |
|---|---|---|---|
| 1 | proposals | an item is in the inbox | decisions |
| 2 | decisions | a maintainer takes the item up, approves a plan or asks for a change | work |
| 3 | work | a run reaches a control point, or has a result | shown |
| 4 | shown | the question was put where the maintainer reads it | decisions |
| 5 | decisions | a maintainer accepts the result, or the policy does | enforced |
| 6 | enforced | a run accepted exactly this candidate, under the policy of the base | integrated |

The same flow, the same policy and the same events give the same next step, whoever does a task. A run can be replayed from its log without asking a provider anything.

## What each task needs

| Task | What a provider needs that Automa does not have |
|---|---|
| proposals | A place for the diff of a proposal, which is not designed yet. A pack calls the intake flow for each ticket, with its reference |
| decisions | A way to verify a person and look up their right. The answer already says how the person was recognized, and the policy can require that it was verified |
| work | A place to keep the log between two steps, and an environment for the checks without the keys of the runtime |
| shown | An adapter that puts the publications where the maintainer reads them |
| enforced | Nothing new. A provider runs `automa check` as a job that is required |

## Proposals come in

**A pack puts each proposal into the log, through the intake flow.** The runtime does not read a ticket system while it works. The logs stay the one record of what came in ([DR-0031: Everything that waits for a decision is in one inbox](decisions/DR-0031-everything-that-waits-for-a-decision-is-in-one-inbox.md)), and the inbox can be listed and a run replayed when the ticket system cannot be reached.

The intake flow already takes an item from "a person or a program", with a kind, a text and who put it in. An item can also hold a reference to where it came from, such as the address of an issue. It is a text on one line that the runtime shows with the item and does not look up ([the inbox](commands.md#the-inbox)). A proposal can come with a diff, such as a pull request from outside or a maintainer's own correction. Because the runtime does not read a provider while it works, a reference is not enough for a worker to read the diff, so the diff has to be kept with the item. How it is kept is [open](#open). The runtime hands the text and the diff to a worker as material and never as a task ([DR-0034: Only a run changes the code, and everyone else proposes or decides](decisions/DR-0034-only-a-run-changes-the-code.md)).

The one who proposed gets an answer where the proposal came in: taken up, dropped or put off, with the reason. That is a publication, and [A candidate is shown](#a-candidate-is-shown) covers it.

## A decision is given

Two questions are kept apart: who may decide, and whether the one who answers is that person.

**Who may decide.** A policy says today which kind of judge may answer at a control point, a person or an agent. A project can add a code owners file. It is the file that GitHub, GitLab and Bitbucket read, it names owners for paths, and it needs only Git. When the project has one, the runtime finds the owners of the files a change touches, and only they may decide on it. Without the file the policy holds alone, as today.

- The file is read from the base and never from the candidate. A change could otherwise make its own author an owner. The policy is read the same way.
- A change that edits the file is a risk a person approves, as a change to a policy is.
- A name in the file belongs to a provider. `@ada` and `@org/team` can be looked up only there, and the providers differ a little in the format. On the user's computer a name is a text.

**Whether it is that person.** Git does not know who somebody is: `user.name` is a text anybody can set, and `automa answer --by` takes any name. An answer therefore says how the person was recognized:

| How | What it shows | Where it fits |
|---|---|---|
| Declared | Nothing. The name comes from Git | One person on their own computer |
| Verified by a provider | The account wrote the answer and has the right the policy asks for | A pack |
| Verified by a signature | The answer is signed with a key that a file in the repository allows | Any Git, without a provider. Not planned yet |

The policy says which of them a control point requires. The log keeps who answered, how the person was recognized and by whom, the right they had, and where the answer is. A pack also has to look up the right at the provider: on GitHub an owner in the file counts only when the account may write, and on a public repository everyone has the right `read`, so a decision needs at least the right to write.

An approval holds for the text that was approved. A comment at a provider carries the time it was last changed, so a pack can refuse an approval whose text changed afterwards.

## The work is run

This task has two parts that a project replaces one at a time: where the work runs, and who does it.

**Where.** A run that waits for a person is nothing but its log and its branch. On the user's computer both stay where they are. A computer that a provider lends for one job is thrown away afterwards, so the log has to be kept somewhere between two steps. A pack keeps it with the branch of the run at the provider, which is where [DR-0017: A run's log is kept on the branch it is about](decisions/DR-0017-a-runs-log-is-kept-on-the-branch-it-is-about.md) already puts it. Automa gets an interface for where a log is read and written. The file in the working tree is what the user's computer does with it.

**The environment of the checks.** Built. With the whole environment of the runtime, the tests of a candidate could read the key of the model and the token of the provider. A check therefore gets an environment of its own. The policy names what a check may see beside the few variables every program needs, such as `PATH`. What is not named is not there ([DR-0035: A policy names what a check may see](decisions/DR-0035-a-policy-names-what-a-check-may-see.md)). This does not isolate a check, which runs as the same user as the runtime and can reach a key in other ways. Where a stranger's code is checked beside a key, a pack also needs another user, a container, or a job without the keys.

**Who.** A harness and a model are replaced without touching a flow ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)), and `.automa/workers.json` names them for each role. A vendor also changes the model behind a name, also for a person who keeps the same subscription. The log records the model the file names and, beside it, [the models the harness reported](adapters.md#the-models-a-harness-reports) for each task, or that it reported none, so that a change at the vendor can be seen in the logs as far as a harness's report shows it.

**A worker that runs commands.** A worker that writes has files and no commands today ([DR-0024: A worker that writes has files and no repository](decisions/DR-0024-a-worker-that-writes-has-files-and-no-repository.md)). On a computer that is thrown away after a job it can be allowed to build and to test. That is decided again when a pack runs the work, and it is not part of this design.

## A candidate is shown

The runtime publishes through a host that is asked for a key before anything is written, so that a run that was interrupted publishes once ([DR-0016: An action outside the repository has a key the host is asked for](decisions/DR-0016-an-action-outside-the-repository-has-a-key-the-host-is-asked-for.md)). Beside the approval of the PR review flow, the same interface carries four things:

| What is published | Where a pack puts it |
|---|---|
| A question of a run, with its options and the evidence | Where the maintainer reads it, such as a comment |
| A candidate | Where it can be read and compared, such as a pull request |
| How a run ended | Beside the candidate |
| The answer to a proposal | Where the proposal came in |

The question of a run is the decision request, unchanged. A pack shows it and brings the answer back. It does not shorten it or choose what a maintainer sees.

**Built:** the questions of the change, PR review, inbox and place flows, and the answer to a proposal of the inbox flow ([publishing to a host](specs/publishing.md)). A policy that names a host for its questions has each question published, with the name of its run, each time a judge is about to be asked. When the policy answers by itself, nothing is published. The change, inbox and place policies name the host under `host`, and the PR review policy under `questionHost`, beside the `host` of its approvals. The answer to a proposal is published once for each different reference of the group, with only the items that came from there. The host `local` keeps them as files in the Git directory. The adapter for GitHub publishes approvals only, and no policy accepts it for a question, a candidate or how a run ended. An item that joins a group after it was decided gets no answer, because no run decides it again.

**Built:** a candidate and how a run ended, of the change and PR review flows. Their policies name the host for each under `candidateHost` and `outcomeHost`, apart from the setting for questions, and each works without the others. **Not built:** bringing an answer back from a provider.

**When a candidate is shown.** A candidate of the change flow is shown once its reviews are done and it goes on to acceptance, before the question, and also when the policy then accepts by itself. In the PR review flow it is shown when the checks have passed, a valid review was returned and the approval comes next. A candidate that goes back between the workers or fails a check is not shown, and one whose reviews are carried over after the base moved is not shown again, because nobody decides on it again. The publication names the run, its flow, a title, a summary, the candidate and the base with their commits, the list of commits and the changed and removed files. It holds no diff, because the commits identify it.

**How a run ended** is published as the last step, after the work was integrated or its branch removed, when nothing can change the result. It holds the run, its flow, how it ended, the reason, who decided when a judge or the policy did, the candidate, and the candidate that was published last. If the publication fails, the work stays integrated and the inbox and the milestones count it. The run has not ended until it is taken up, so `automa check` does not accept its log until then.

## Integration is enforced

`automa check` answers one question: was exactly this candidate accepted by a run, under the policy the base holds? [The integration check](integration-check.md) describes it. A provider runs the command, with [the Automa of the base](integration-check.md#which-automa-runs-the-check), as a job that has to pass before anything reaches the base, and that is the whole of the task ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)).

**On the user's computer integration is not enforced.** A person can always commit to the base directly. The check can be run by hand or from a hook, and Automa cannot promise more there, because nothing may depend on setup in each clone. Enforcement is what a provider adds.

## How a pack connects

**A pack is a program that uses Automa as a library and hands it its own adapters.** The `automa` command is the pack for the user's computer. Automa loads no code that a file of a project names, so a candidate cannot make the runtime run something.

A pack does three things: it calls the flows that exist, for an item and for an answer; it gives the runtime the adapters for publishing and for keeping the log; and it sets up the job that runs the check. What belongs to one provider lives in the pack, in a repository of its own.

A project that uses three providers needs a small program that puts three packs together. How that is done is left open until a project needs it.

## Order of the work

Each line is a change of its own through [the change flow](change-flow.md), and each is useful on the user's computer too.

1. **Built.** An answer records how the person was recognized, and a policy can require that it was verified. Nothing verifies a person yet.
2. **Built.** A check gets an environment of its own, and the policy names what it may see.
3. **Built.** The log records the models the harness says it used. Claude Code reports them, which was tried with a real call. For OpenCode the log records that none was reported, and whether it reports one was not tried ([the harness adapters](adapters.md) say what is known).
4. **Built.** An item has a reference to where it came from.
5. **Built.** The host publishes a question, a candidate, an outcome and the answer to a proposal ([a candidate is shown](#a-candidate-is-shown)).
6. A code owners file, when a project has one, says who may decide on a change.
7. Automa can be used as a library, with an interface for where a log is kept.

Keeping the diff of a proposal has no step yet, because where it is kept is open. It has to be settled before a pack takes a pull request from outside as a proposal.

The pack for GitHub follows in a repository of its own, under the milestone `github-host` ([the milestones](milestones.md)).

## Open

- Where the diff of a proposal is kept, so that a worker can read it without the provider.
- An answer that is verified by a signature, for a team with Git and no provider.
- A worker that runs commands on a computer that is thrown away.
- How the packs of several providers are put together.
- How a team name in a code owners file is resolved, and which of the differences between the providers Automa reads.
