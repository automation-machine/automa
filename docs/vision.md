# Vision

**Status: confirmed.** The owner confirmed this vision on December 23, 2026. It was written from the vision of the predecessor repository and from what the owner said when this repository was started. On December 26, 2026 the owner widened it from software development to any known process and agreed on the wording of the section "The vision".

## The vision

Automa belongs to a larger goal, [Automation Machine](glossary.md#projects-and-documentation): automate everything that can be automated, wherever there is a [known process](glossary.md#projects-and-documentation) for it. Automa is the engine for it, and it is extended over time to cover more.

Automa's vision is to automate known processes. A known process is written as a [flow](glossary.md#flows), and the runtime controls the flow deterministically. The work inside a step is handed to a [worker](glossary.md#who-is-who). Workers are mostly meant to be AI agents. They are not expected to be deterministic and are free in how they do the work, as long as they do what was intended. Evidence shows what they did, and a [judge](glossary.md#who-is-who) decides from it whether the intent was followed.

The first [scenario](glossary.md#projects-and-documentation) is software development, which a software factory executes. A person can do a task when a project wants that, and the aim is to automate as much as possible over time, until the factory runs on its own, that is, without people (a dark factory). The rest of this document describes Automa mostly through this scenario, because that is where it is built and tried first.

A factory that runs on its own still has to improve. People and agents adjust its [setup](glossary.md#projects-and-documentation), and the logs of its runs show how well the setup works: where judges reject work, where steps are repeated, what a run costs and which faults are found late. An adjustment to the setup is a change like any other and goes through a flow. The numbers show how the process went. They do not show whether the intent was right, so a factory can be fast and cheap and still build the wrong thing.

The setup is also what learns. Agents remember nothing from one run to the next, so what a run teaches has to end as a change to the setup: a worker's task at one step is adjusted, a step or a check is added, or a flow is made simpler. Removing a step is as good a result as adding one. A lesson that stays a note for an agent to read has not been learned.

A person can ask for an improvement, and the factory can propose one on its own. Either way a judge decides, from evidence in the logs. Removing a check needs more than the fact that it seldom fails: it has to be shown that something else catches the same faults, or that the check costs more than the fault it guards against.

## What the product is

Automa runs a known process as a flow. A flow defines the steps of a piece of work, their order and the points where a judge decides, in the way a CI pipeline defines a build. A runtime written in code runs the flow: it decides which step is allowed next, hands a worker a bounded task inside that step, runs the required checks itself and records every transition.

```mermaid
flowchart TB
  S["Runtime: reads the flow and the recorded events"] --> N["Runtime: selects the next allowed step"]
  N --> W["Worker (agent, person or program): does the bounded task"]
  W --> C["Runtime: runs the checks and binds the evidence to the candidate"]
  C --> J{{"Judge (person, agent or policy): decides from a decision request"}}
  J --> R["Runtime: records the transition"]
  R --> S
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class S,N,C,R runtime
  class W worker
  class J judge
```

Not every step has a judge; the diagram shows where one sits when a flow has a control point.

Automa answers two questions about any piece of work, such as a change to software: was the flow run, and was our intent followed? It answers the first by construction, because only the runtime can take a step. It supports the second with evidence that a judge can read.

The long-term goal is that people state intent and settle what is really uncertain, and the machine carries out the rest in a way that can be verified. In software development that is a software factory in which agents carry out the whole development phase, ending in a dark factory that runs without people in the loop. Routine coordination is automated.

Agents are expected to take over more of the judge role over time, and they need a good basis for it. Every decision is therefore recorded with what the judge decided from, what was chosen and why, so a judge agent can learn from the decisions that people have made.

## What sets Automa apart

- **Everything is a flow.** Work that Automa supports is described as a flow, never as loose guidance that an agent is expected to follow.
- **The program holds the control.** Given the same version of a flow and its policy, the same recorded state and the same ordered events, the runtime makes the same decision about the next allowed transition. What a model answers, what a test returns and when something times out are inputs. A decision can be replayed without calling a model again.
- **Agents are framed, not trusted.** An agent may propose, ask and plan its own work inside a step. It cannot authorize a transition or record one as done.
- **Intent reaches the work.** The vision, the goals and the strategy are inputs. The runtime hands the relevant parts to a worker with its task and to a judge with a decision request, so neither has to go looking.
- **Everything is tracked.** The trace links intent and decisions to acceptance criteria, code, tests and the documented result. A project can see why a change happened and how.
- **Evidence decides.** What must be shown is agreed before the code is written. Evidence is bound to the exact candidate it was produced from, so a later edit does not inherit an earlier approval.
- **The project chooses its judges.** The project decides who may judge at each control point, and the record is the same whoever judges.
- **Workers can be replaced.** Automa does not depend on one agent harness or one model.
- **It runs where the work is.** The same flow runs on a developer's computer, in the cloud and in GitHub Actions.
- **A project can define its own flows.** Automa ships flows for common ways of working, including spec-driven development with change proposals. A project fits a shipped flow to its way of working through the settings the flow declares, and the runtime applies them. For anything else it writes a flow of its own.

## Whom it serves

In software development, its first scenario, Automa serves:

- individual developers and teams who build and maintain software with agents
- architects and reviewers who must understand the consequences of a change before accepting it
- operators of a software factory who need agents to stay inside a process
- new contributors, agents and auditors who must recover the reasoning later, even if the original team and tools are gone

Another scenario brings its own workers and judges.

## The problem

Agents can produce plausible changes faster than people can review them. A process that exists only as text is followed when the agent chooses to follow it: an agent can read an instruction to check an approval, skip the check and continue. A passing test tells a reviewer little if it checks the wrong behavior or was run against a weakened test suite. When the reasons for a change disappear with a conversation, the next contributor has to guess which behavior was intentional.

## In and out of scope

In software development, Automa supports the work from vision and goals through decisions, specs and acceptance criteria to code, documentation and verification, and it owns the format of what it tracks. It is not a new spec-driven framework: specs and change proposals are one flow among several.

In a software factory, Automa provides the flows, the checks and the decision requests. Infrastructure, deployment and project scheduling are outside Automa's scope.

## Limits Automa states openly

Automa separates three things:

1. A required step was performed on the relevant input.
2. The result met a concrete rule that a machine can check.
3. A professional judgment was correct and covered the whole intent.

The runtime can enforce the first two. The third needs a judge and can still be wrong: a review that is valid JSON does not prove that the reviewer found every fault. Automa records who judged and from what, and does not present a judgment as a verified fact.

## Constraints on direction

- Keep product knowledge in readable, documented formats that remain usable without Automa.
- Keep the work proportional to the change. A small correction should require only the context, documentation and checks it affects.
- Everything must work on a user's machine, with nothing that depends on setup in each clone or on access to the user's host.
- Keep every flow simple. A flow that becomes complicated is split or rethought.

## What success looks like

- A flow cannot reach its accepted state when a required step was skipped, whoever did the work.
- A reviewer can explain the purpose of a change and identify gaps in the evidence without the original conversation.
- A project can replace its agent harness or model and keep its flows, policies and records.
- A team can remove Automa and still explain why a behavior was accepted.

## Open questions

- Where does the line go between the engine and the flows for software development? The engine is meant to be general, yet candidate, base and evidence are defined today as revisions of a repository and what was produced from them. A second scenario will show what has to move.
- Which scenario comes after software development, and what must work there before Automa can be said to serve it?
- Where is a refusal enforced when an agent has the same file permissions as the runtime? [DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md) proposes an answer.
- How can a project assess whether an automated reviewer is sufficiently independent of the agent that produced the work?
- When is a judge agent good enough to take over a control point, and how is that measured? Agreement with the decisions people made is a start, but it is dominated by easy cases and by a recommendation that both judges read.
- As a repository grows, how can agents find enough context to avoid missing an important dependency?
