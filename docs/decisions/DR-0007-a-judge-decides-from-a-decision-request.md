---
status: accepted
---
# DR-0007: A judge decides from a decision request

Accepted by an Automa maintainer on December 24, 2026 ("Jeg accepterer DR-0007 - 0010"), after the PR review trial; the parts the trial did not prove are named under the consequences. Proposed on December 23, 2026. It carries over the predecessor's Decision 064, accepted there on December 20, 2026, and rewrites it for a runtime that holds the control.

## Context

A judge is whoever decides at a control point: a person, a judge agent or a policy. A question asked in a conversation disappears with the session, and a factory cannot find or answer it. A judge needs the same structured input whoever the judge is.

## Considered options

- **Ask in the conversation.** Nothing remains to audit, and only the agent in the session can answer.
- **A separate mechanism for each kind of decision.** Each would have its own format and command.
- **One request format and one queue for every control point.** Chosen.

## Decision

**A control point is a state of the flow in which the runtime waits.** The runtime creates a decision request and takes no further step until an answer arrives as an event.

**A decision request holds what a judge needs to decide without the conversation:** what is asked, the options with the effect of each, the evidence, the risks and a recommendation with its reason. A request has no recommendation when the runtime has nothing to recommend from, as for a suggestion a worker made (added on December 26, 2026), and then a judge is asked in every mode. It names the goals the decision concerns and carries the parts of the vision and the strategy that bear on it ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)). [How the kernel runs a flow](../kernel.md#a-control-point) describes the request and the answer as they are built.

**The request carries the whole basis for the decision.** Added on December 25, 2026. A judge, and an agent most of all, knows only what the request says. An agent that has to guess what a reference stands for may guess wrongly and still answer with confidence.

- A reference has an identifier and a title, and what matters in it is written out. "EXPORT-003" alone tells a judge nothing. "EXPORT-003: A month without invoices gives an empty file", followed by the behavior, does.
- Each option says what speaks for it and what speaks against it.
- What is unknown or was not checked is said.
- The changes to the files are part of the basis. The request names them by their exact commits, and the runtime shows them to whoever decides. They are not copied into the log, because Git holds them already. When only a part is shown, that is said, with how to read the rest.

The runtime refuses a request with an option that has no arguments for or against. It writes out what a reference stands for from the source itself, so the text is not an agent's retelling; that part is built with the plan of [the change flow](../change-flow.md). The same rule holds for the task a worker is given.

**The answer is an event in the run's log.** It records the chosen option, who answered, whether that was a person, an agent or a policy, through what, and why. The identity is declared, not verified.

**How a person was recognized is recorded, and a project can require more.** Added on January 1, 2027, approved with the plan of the change that built it. This replaces the last sentence above for the answers of persons. Such an answer says that the person was declared, and where the name came from, or verified, and then by whom, with what right and where the answer is. The policy of a control point can require a verified person, and the runtime then refuses a declared answer, also when a log is replayed. The requirement is about persons only: who may answer is still what `judges` and `mode` say. `automa answer` records only declared, and nothing in Automa verifies a person yet ([the five tasks of a host](../host-tasks.md#a-decision-is-given)).

**Decisions are kept as material for judge agents.** The request and its answer are stored together, so a later reader sees what the judge saw and what the judge chose. A judge agent can learn from the decisions people have made, including where they went against the recommendation. A project moves a control point from a person to a judge agent by changing its policy. Before it does, it can try the judge agent on the stored requests without showing it the recorded answers, and compare the two.

**The project sets a policy for each control point.** `ask` waits for an answer. `auto` lets the policy take the recommendation when the request lists no risk, and writes the same record with its reason and evidence; a request with a risk waits for a judge in either mode. Who may answer, a person or a judge agent, is a setting of the control point and not part of the route. Sending anything outside the repository is always a decision.

**What the work is measured by stays with a person.** Added on December 27, 2026 ("Jeg vælger option 2": the second of three options). In the change flow a request that lists a change to the setup, to the checks, or to the vision, a goal, the milestones (added on December 31, 2026), the strategy or a decision record can be answered only by a person, whatever judges the policy names. An agent that could accept such a change could make any later change look right. The rule binds where the change is seen: a plan that says it alters the setup is approved by a person, and the result is accepted by a person when the files it changed are of those kinds. A plan that only proposes to change a framing document can be approved by an agent, and the person is asked when the result is accepted. Every other risk, such as a fault the workers did not correct, is for the judges the project chose. The other options were to leave every listed risk to a person, which stops a project with agent judges at each risk, and to keep the policy's judges for all of them, which [DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md) does not allow for a goal.

**An answer binds to what was judged.** A plan approval binds to the plan, and an acceptance binds to the candidate that lands. When either changes afterwards, the answer no longer applies and the runtime asks again ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)).

**One exception: a moved base that concerns nothing the reviews rest on.** Added on December 28, 2026, approved with the plan of the change that built it. In the change flow, when the base moved and none of the files that came in is one the change touches or one the reviews were made against, the acceptance is applied to the updated candidate once the checks pass on it, and the log says so. [A moved base](../change-flow.md#a-moved-base) gives the rule and the risk that is accepted with it.

**No gate without a decision in it.** A step that needs no judgment gets no request. What tools can do is automated, and a person is asked only for the judgment, access or authority that remains.

**The judge is trusted.** Automa recommends and records. It does not check a judge's choice against its own recommendation. Only the policy is held to the recommendation.

**Observing, accepting and authorizing are three acts.** Observing that something works, accepting a change and authorizing a release do not imply one another. An observation is recorded with who made it, what was checked, on which version, and its limits, and an agent's observation is never presented as a person's.

## Consequences

- A factory can list pending requests, answer them by policy or agent, and leave the same records as a person does. A pending request is not stored on its own: it is what a waiting run asks for, rebuilt from the log.
- Because the runtime waits at the control point, work cannot continue past it. In the predecessor the agent was asked to wait.
- Where identity is declared, a record shows who was named as answering. A project that needs more can require a verified person, which only code around the runtime can give, or relies on the controls of its host. A log is trusted as far as whoever can write it.
- Agreement with recorded answers does not show that a judge agent is right. Most decisions are easy, both judges may have followed the same recommendation, and the recorded answer may itself be wrong. When a judge agent is good enough to take over a control point is an open question in [the vision](../vision.md).
- Which control points a flow has is decided with that flow.
- The PR review trial proved the control point, the request, the answer with its binding, and the two modes of the policy ([the kernel and its first trial](../kernel-trial.md#what-the-trial-showed)). Three parts are decided and not yet proven: a request that names goals and carries parts of the vision and the strategy, the three acts of observing, accepting and authorizing, and trying a judge agent on stored requests.
