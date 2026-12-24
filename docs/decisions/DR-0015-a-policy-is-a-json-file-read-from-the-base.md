---
status: accepted
---
# DR-0015: A policy is a JSON file read from the base

Accepted by an Automa maintainer on December 24, 2026 ("DR-0013 - DR-0016 er accepterede"). It was written with the control point of the PR review flow.

## Context

A policy holds what a project chooses for a flow: who judges each control point, which checks are required and the limits. A candidate must not be able to loosen the policy it is judged by ([DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)), and a project must be able to read its policy without Automa ([DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md)).

## Considered options

- **A TypeScript file beside the flow.** Typed in the editor. Reading it from another revision means running code from that revision, and a policy could then compute its settings.
- **Settings passed in when a run starts.** Simple. Whoever starts the run chooses the rules, and the run cannot show where they came from.
- **A JSON file in the repository, read from the base.** Chosen.

## Decision

**A policy is data, not code.** It is a JSON file, one for each flow, described by a JSON Schema that is generated from the flow's own definition.

**The runtime reads the policy from the base commit**, never from the candidate or the working tree, and records the content and its Git identifier in the log. Every later step of the run uses what was recorded.

**A change to a policy is a change like any other.** It takes effect when it is part of the base. A candidate that changes the policy is judged by the old one, and the judge is told that it does.

**A base without a valid policy is a fault.** The run does not start on defaults.

[The PR review flow](../flows/pr-review.md) names the file and links to its schema.

## Consequences

- A flow is still a TypeScript file ([DR-0005: Native TypeScript on Node](DR-0005-native-typescript-on-node.md)); only its settings are JSON.
- A replay needs no repository: the policy the run followed is in its log.
- A project must commit a policy before it can run a flow. A command that writes a first policy is a later convenience.
- The policy cannot express a rule that needs code. Such a rule belongs in the flow.
