---
status: accepted
---
# DR-0006: Start from scratch and cover what Cliewen does

Accepted by an Automa maintainer on December 23, 2026 ("Vi kopierer intet over 1-1 ... Vi skal dække Cliewen ind, men flows er backbone").

## Context

Automa has two predecessors: the Go tool [Cliewen](https://github.com/cliewen/cliewen), and [openspec-schemas](https://github.com/automation-machine/openspec-schemas), which rebuilt it as schemas and a CLI on OpenSpec. Both assume that an agent holds the control. Turning the control around inside the second one would leave code, decisions and documentation written for the opposite assumption next to the new ones. Automa has no users yet, so starting again costs nothing but the work.

## Decision

**This repository starts empty.** No file is copied unchanged from a predecessor. Each source is read for behavior and lessons, and what is kept is written again for a runtime that holds the control.

**The foundation comes first:** the vision, the strategy, the decisions and the glossary. Flows, code and guides follow from them.

**Automa covers what Cliewen does.** The capabilities that the Go tool gave its projects are listed in [the strategy](../strategy.md#capabilities-to-cover-from-cliewen), and each lands as a step, a check or a record in a flow. Behavior is ported, not code.

**Flows decide the shape.** A capability from a predecessor is added where a flow needs it. It is not added because a predecessor had it.

**Work on the predecessor stops.** The openspec-schemas repository stays available as a reference, with its unfinished work left as it is.

## Consequences

- Decision numbers start again at DR-0001. A record here that carries a choice over names the predecessor's record it came from.
- Lessons from the predecessor's agent trials are kept as reasons in the records here, so they do not have to be learned again.
- The projects that use the Go tool migrate to this Automa, not to the predecessor.
