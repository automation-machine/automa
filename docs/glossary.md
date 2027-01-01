# Glossary

The words Automa uses, each defined once. Other documents link here instead of defining a term again. Add a term here before using a new one.

## Who is who

These are roles. One person can hold several of them, and a text still says which role it means.

| Term | Meaning |
|---|---|
| Owner | The product owner: someone who owns the product that a project builds, and states its vision and goals. |
| User | Someone who installs and sets up Automa for a project of their own, alone or in a team. |
| Judge | Whoever decides at a control point: a person, a judge agent or a policy. |
| Worker | Whoever performs the task inside a step: a person, an AI agent in any harness, or a program. |
| Maintainer | A person who may decide for a project, because its host says they have the right the policy asks for, such as write access to its repository on GitHub. A maintainer is a judge at the control points the policy gives to people. |
| Automa maintainer | A person who develops Automa itself. An agent that works on Automa is a worker, not a maintainer. |

Example: in a team of three, an agent implements a change (worker), a colleague accepts the result (judge), and the person who set the product's goals is its owner. A solo developer can be user, judge and owner of the same work.

## Flows

| Term | Meaning |
|---|---|
| Flow | A lifecycle or a workflow, defined once in its own file as a statechart. |
| Lifecycle | A fixed state diagram of one thing, such as a change or a decision request. |
| Workflow | What workers and judges do. A workflow moves things through their lifecycles. |
| Subflow | A step of a flow that is a flow of its own. |
| Step | One state of a workflow in which something is done: a task for a worker, a check or a wait for a judge. |
| Transition | The move from one state of a flow to the next. Only the runtime authorizes and records it. |
| Control point | A step where the flow waits for a judge. |
| Decision request | What a judge decides from: a title, a question, the options with their effects and the arguments for and against each, evidence, risks and a recommendation when the runtime has one, with the goals it concerns. |
| Policy | The settings of a flow that a project chooses: who judges each control point, which checks are required, and the limits on attempts, time and cost. |

## Running a flow

| Term | Meaning |
|---|---|
| Runtime | The program that runs a flow: it selects the next allowed step, calls workers, runs checks and records transitions. |
| Kernel | The smallest part of the runtime: the statechart, the event log and the step runner. |
| Run | One piece of work going through one version of one flow. |
| Event | One recorded input to a run, such as a worker's result, a test result, a judge's answer or a timeout. |
| Log | The ordered, append-only events of a run. The state of the run is rebuilt from it. |
| Replay | Rebuilding the decisions of a run from its log, without calling a model or running a check again. |
| Effect | What a step asks the runtime to do, such as handing a task to a worker. The runtime performs it and records the result as an event. |
| Task | What the runtime hands a worker inside a step: an objective, inputs, permissions and the form of the result. |
| Plan review | A review of the change flow that holds a result against the approved plan and gives a verdict for each acceptance criterion the plan added or reworded. After a correction it looks at the correction, and keeps the verdicts of shown whose files and tests did not change. |
| Code review | A review of the change flow that looks for what is wrong in the code itself: correctness, security and how it fits the code around it. It gives no verdicts. |
| Verdict | What a plan review says of one acceptance criterion: shown, not shown or not verified, with the reason. A verdict of shown also names the files it was made on, and it is kept after a correction while those files and the tests that name the criterion are unchanged. Not shown is a fault, and not verified is a risk a judge sees. |
| Suggestion | What a worker says would make its kind of task go better: about the task, its inputs, the checks or the flow, and not about the candidate. The runtime asks for it with every result and keeps it in the log of the run. It is an item of the inbox, where a judge decides whether it becomes work. |
| Inbox | The one list of everything that waits for a decision on whether it becomes work, computed from the logs of runs. |
| Item | One thing in the inbox: an idea, a task, an issue or a learning that was put in, a remark or a fault of the reviews of an integrated change, or a suggestion. Items that say the same, as whoever made them saw it, are one group. A judge takes a group up, drops it or puts it off. A change can be started for a group that was taken up. |
| Place | Where a group of items that was taken up stands in the order of the work: a milestone, and its turn within it. A judge decides it, and the latest answer counts. |
| Next work | The first placed item without a change that no rejection holds back, going through the milestones in order. The runtime computes it. |
| Adapter | The code that connects the runtime to one thing outside it: an agent harness, or a host. |
| Host | Whoever does one or more of the five tasks a flow needs done around it: proposals come in, a maintainer's decision is given, the work is run, a candidate is shown, and what may be integrated is enforced. The user's own computer does all five with any Git, and a project can hand each task to a provider such as GitHub ([DR-0033: A project chooses who does each of the five tasks of a host](decisions/DR-0033-github-is-the-first-host-that-carries-a-whole-flow.md), proposed). Today a flow publishes through a host: the PR review flow its approval, every flow that asks a judge its question when its policy names a host for it, the change and PR review flows a candidate and how a run ended when their policies name a host for each, and the inbox flow the answer to a proposal. The commands do the rest on the user's computer ([the five tasks of a host](host-tasks.md) says what is built). |
| Pack | The adapters and the setup that let one provider do tasks of a host, kept in a repository of its own outside Automa. The pack for GitHub is the first. |
| Proposal | What anyone may put to a project about its product: an issue, a pull request from outside, or a maintainer's own correction. It is an item of the inbox. Its text and its code are material for a worker, and only a maintainer's decision makes it work ([DR-0034: Only a run changes the code, and everyone else proposes or decides](decisions/DR-0034-only-a-run-changes-the-code.md), proposed). |

## Evidence

| Term | Meaning |
|---|---|
| Candidate | The exact revision or snapshot that a check, a review or a decision is about. |
| Base | The revision that a candidate is compared with and integrated into. |
| Evidence | What shows that an acceptance criterion holds for a candidate, produced by the runtime and recorded with its inputs. |
| Test basis | The test commands, the tests and their configuration that a result was produced with. A candidate that changes it is a risk a judge sees; a test the candidate adds is not such a change. The change flow tells the two apart, and the PR review flow does not yet. |
| Acceptance criterion | One checkable behavior stated in a spec. Its acceptance ID links it to tests and evidence. |
| Acceptance ID | The lasting name of an acceptance criterion, such as `EXPORT-003`. It is never reused. |
| Test record | What became of each test of the base that names a criterion a plan rewords or retires: kept, moved, altered, no longer naming it, or removed. The runtime computes it from the commits, the plan and the specs. |
| Controlled fault | A small fault that the runtime puts into a copy of the code, to see whether a test fails on an assertion because of it. A test that was seen to do so is shown; one that no fault could make fail, on a line that belongs to what the test is about, has survived, which sends the work back while failed rounds are left and asks a judge after that; any other is not decided. No line belongs to a test the base already had that names at least one accepted criterion, when the plan changes no criterion it names. |
| Bookkeeping | What Automa writes about a run: its log, with the evidence and the decisions in it. Bookkeeping is kept on the branch the run is about and is not part of the candidate. |
| Content | The files of a candidate without the bookkeeping. An approval is bound to the content, so recording a run does not change what was approved. |

## Projects and documentation

| Term | Meaning |
|---|---|
| Durable documentation | What a project keeps: the vision, goals, milestones, strategy, decision records, specs and glossary, under `docs/` by default. |
| Milestone | A step on the way to one goal, with a lasting name, a title and the outcome it stands for. The owner states the milestones, in their order, in `docs/milestones.md`. |
| Vision | What the product is, whom it serves and what is in and out of scope. The owner states it. |
| Goal | An outcome the owner wants, with who wants it, why, and what success looks like. |
| Strategy | How a project gets from where it is to its vision: the order of the work and what is left out. A project may have none. |
| Decision record | A choice that matters for the product, with its reasons. It is `proposed` until it is accepted. |
| Change | One coherent result that can be understood and verified together, taken through a flow from intent to integration. |
| Capability | Something a system does that someone relies on, such as exporting the invoices of a month. |
| Spec | The accepted behavior of one capability, as a file with acceptance criteria. |
| Automation Machine | The goal that Automa belongs to: automate everything that can be automated, wherever there is a known process for it. |
| Automa | The engine that works toward Automation Machine, and a contraction of its name. It covers what can be automated today and is extended over time. |
| Known process | A known way of working or method. It can be carried out in many ways, but the overall process can be described as the same each time. |
| Scenario | One kind of known process that Automa is used for. Software development is the first. |
| Setup | What a project has put together to run its work: its flows, its policies and its choice of workers. The setup is what is measured and adjusted; Automa is the engine under it. |
| Software factory | What executes the software development scenario, from the setup a project chooses. Agents carry out the work, and a judge may be an agent. In a dark factory no person is in the loop. |
