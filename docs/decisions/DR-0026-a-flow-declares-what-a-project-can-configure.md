---
status: accepted
---
# DR-0026: A flow declares what a project can configure

Accepted by an Automa maintainer on December 29, 2026 ("ja, skriv beslutningen som accepted": yes, write the decision as accepted). The maintainer gave the reason: a flow is fixed, so a flow that is shared with others has to be adjustable, and the adjustment must not break that the runtime decides. Automa applies it, and an agent never does. The policies of the PR review flow and the change flow already work this way. The setting that lets a step advise only is decided here and not built.

## Context

A flow is a TypeScript file that the runtime follows step by step ([DR-0003: Flows are the backbone](DR-0003-flows-are-the-backbone.md), [DR-0005: Native TypeScript on Node](DR-0005-native-typescript-on-node.md)). That makes it predictable and safe to share. It also makes it rigid: one project wants two reviews and another wants one, one wants a finding in its documentation to stop the work and another wants to be told.

The predecessor openspec-schemas answered this with one settings file for the project, in which each facility was switched on or off and each check was `off`, `advisory` or `enforce`. Its steps were instructions to an agent, so an agent also read the settings and acted on them, and could leave one out.

[The vision](../vision.md) asks how far a project may change a shipped flow before it is a flow of its own. This record answers that for Automa.

## Considered options

- **One settings file for the whole project,** as in openspec-schemas. A project has one place to look. The file then mixes the settings of every flow, also those a project does not use, and a flow that is shared cannot carry its own defaults.
- **Let a project edit a shipped flow freely.** It can do anything. The flow is then no longer the one that was shared, its version says nothing, and an update cannot be taken in.
- **Let an agent adapt the flow to the task.** It needs no settings. The next step then depends on what a model answered, which [DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md) rules out.
- **Each flow declares its settings, and a project sets them in the policy of that flow.** Chosen.

## Decision

**A flow declares what can be configured.** Each setting has a name, a schema and a default. What a flow does not declare cannot be set, and a policy with an unknown or invalid setting is refused before anything runs.

**A project sets the values in the policy of the flow.** The policy is one JSON file for each flow under `.automa/policies/`. A setting can say whether a step runs, whether what it finds advises or stops the work, who judges at a control point, how many attempts and how much time the workers have, and what counts as a risk.

**The runtime reads and applies the policy, and an agent never does.** The same version of a flow, the same policy and the same events give the same next step. A worker is given what it needs from the policy as input to its task and cannot change it.

**A run follows the policy the base had.** The policy is read from the base and its version is recorded in the log of the run, so a candidate cannot loosen the rules it is judged by ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)). A change to a policy is a change to the setup, and a person accepts it ([DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md)).

**What the settings cannot express is a flow of its own.** A project that needs another order of steps, a new step or another control point writes a flow with its own name and version. A shipped flow is not edited in place.

**A flow that is shared carries its defaults.** Whoever takes it into use sets only what shall differ. The policy file itself is still required: a base without a valid policy is a fault, and no run starts on defaults alone ([DR-0015: A policy is a JSON file read from the base](DR-0015-a-policy-is-a-json-file-read-from-the-base.md)). A default fills in a setting that a valid policy leaves out.

## Consequences

- A project can fit a shipped flow to its way of working without owning the flow, and can take in a new version of it.
- Two projects that run the same version of a flow with the same policy get the same behavior, and a log says which policy a run followed.
- Whoever writes a flow has to decide which settings it offers. Too few make the flow rigid, and each one added is a path that needs a test.
- A project that needs something a flow did not foresee has to write a flow, or ask for a setting. That costs more than editing a file, and it is the price of a version that means something.
- Settings are spread over one file for each flow. A project with many flows has no single overview until a command shows one.
- Not built: a setting that lets a step advise without stopping the work, and defaults that travel with a shared flow. Today a policy holds every value, and a missing value is an error.
