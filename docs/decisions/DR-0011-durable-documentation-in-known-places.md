---
status: accepted
---
# DR-0011: Durable documentation in known places

Accepted by an Automa maintainer on December 24, 2026 ("Jeg bekræfter de fem goals og accepterer DR-0011"). It carries over the predecessor's Decision 066 and its goals that the documentation is the source of truth and that knowledge outlives the tool.

## Context

When the reasons for a change live in a conversation or in a tool's private state, the next contributor has to guess which behavior was intentional. A project must be able to stop using Automa and still explain why a behavior was accepted.

## Decision

**The repository documentation is authoritative** for product intent, decisions and expected behavior. Git records how it evolved.

**Durable documentation lives in known places** under the project's documentation folder, `docs/` by default:

| Document | What it holds |
|---|---|
| Vision | What the product is, whom it serves and what is out of scope. The owner states it; an agent may ask, suggest and sharpen |
| Goals | An outcome the owner wants, with who wants it, why, and what success looks like. One file for each goal |
| Strategy | How the project gets from where it is to the vision: the order of the work and what is left out. Optional; a small project may have none |
| Decision records | A project's choices that matter for the product, with their reasons |
| Specs | The accepted behavior of each capability, with its acceptance criteria |
| Glossary | The project's words, each defined once |

**Automa recommends that every project has a vision and goals, and a strategy when the order of the work matters.** They are the outer frame that people and agents work within: a plan is judged by whether it serves a goal and stays inside the vision. Automa does not require them, so a project can start with one small change and write them later. When they are missing, the judge is told that the plan could not be held against them. Added on December 25, 2026.

**The runtime hands the documentation to those who use it.** A worker plans and implements from the vision, the goals and the strategy, and a judge decides from them. The runtime puts the parts that the work concerns into the task and into the decision request, as a bounded slice. It does not rely on a worker to look them up. The task and the decision request record the revision of the documents they were built from, so a later reader sees what a worker planned from and what a judge decided from. A later change to a document does not void a decision made from an earlier revision.

**Each change updates the documents it affects.** A flow has the step where this happens, and what was agreed in a conversation is written down there: choices as decision records, understanding in the documentation, and work in the plan.

**Formats are plain and documented.** Markdown with a small amount of front matter, used only for facts that something reads. Nothing a project needs to keep is stored only in a format that requires Automa.

**Bookkeeping is separate from durable documentation.** A run's log and its evidence describe how the work was done. They are kept apart from the documents that describe the product.

## Consequences

- A project can remove Automa and keep its vision, goals, strategy, decisions and specs as they are.
- A document that nothing hands to a worker or a judge is not doing its job. How the runtime selects the slice for a task is designed with the change flow.
- An existing project adopts Automa by having the missing documents established. Inferred content is marked for a judge to confirm.
- Decision records hold a project's choices. Steps of Automa's own process are not written as decision records in a user's project.
