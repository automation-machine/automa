---
status: proposed
---
# DR-0007: A judge decides from a decision request

Proposed on December 23, 2026. It carries over the predecessor's Decision 064, accepted there on December 20, 2026, and rewrites it for a runtime that holds the control.

## Context

A judge is whoever decides at a control point: a person, a judge agent or a policy. A question asked in a conversation disappears with the session, and a factory cannot find or answer it. A judge needs the same structured input whoever the judge is.

## Considered options

- **Ask in the conversation.** Nothing remains to audit, and only the agent in the session can answer.
- **A separate mechanism for each kind of decision.** Each would have its own format and command.
- **One request format and one queue for every control point.** Chosen.

## Decision

**A control point is a state of the flow in which the runtime waits.** The runtime creates a decision request and takes no further step until an answer arrives as an event.

**A decision request holds what a judge needs to decide without the conversation:** what is asked, the options with the effect of each, the evidence, the risks and a recommendation with its reason. It names the goals the decision concerns and carries the parts of the vision and the strategy that bear on it ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)). [How the kernel runs a flow](../kernel.md#a-control-point) describes the request and the answer as they are built.

**The answer is an event in the run's log.** It records the chosen option, who answered, whether that was a person, an agent or a policy, through what, and why. The identity is declared, not verified.

**Decisions are kept as material for judge agents.** The request and its answer are stored together, so a later reader sees what the judge saw and what the judge chose. A judge agent can learn from the decisions people have made, including where they went against the recommendation. A project moves a control point from a person to a judge agent by changing its policy. Before it does, it can try the judge agent on the stored requests without showing it the recorded answers, and compare the two.

**The project sets a policy for each control point.** `ask` waits for an answer. `auto` decides when stated conditions hold, and writes the same record with its reason and evidence. Who may answer, a person or a judge agent, is a setting of the control point and not part of the route. Sending anything outside the repository is always a decision.

**An answer binds to what was judged.** A plan approval binds to the plan, and an acceptance binds to the candidate that lands. When either changes afterwards, the answer no longer applies and the runtime asks again ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)).

**No gate without a decision in it.** A step that needs no judgment gets no request. What tools can do is automated, and a person is asked only for the judgment, access or authority that remains.

**The judge is trusted.** Automa recommends and records. It does not check the judge's choice against its own recommendation.

**Observing, accepting and authorizing are three acts.** Observing that something works, accepting a change and authorizing a release do not imply one another. An observation is recorded with who made it, what was checked, on which version, and its limits, and an agent's observation is never presented as a person's.

## Consequences

- A factory can list pending requests, answer them by policy or agent, and leave the same records as a person does.
- Because the runtime waits at the control point, work cannot continue past it. In the predecessor the agent was asked to wait.
- Because identity is declared, a record shows who was named as answering. A project that needs more relies on the controls of its host.
- Agreement with recorded answers does not show that a judge agent is right. Most decisions are easy, both judges may have followed the same recommendation, and the recorded answer may itself be wrong. When a judge agent is good enough to take over a control point is an open question in [the vision](../vision.md).
- Which control points a flow has is decided with that flow.
