---
status: proposed
---
# DR-0011: Durable documentation in known places

Proposed on December 23, 2026. It carries over the predecessor's Decision 066 and its goals that the documentation is the source of truth and that knowledge outlives the tool.

## Context

When the reasons for a change live in a conversation or in a tool's private state, the next contributor has to guess which behavior was intentional. A project must be able to stop using Automa and still explain why a behavior was accepted.

## Decision

**The repository documentation is authoritative** for product intent, decisions and expected behavior. Git records how it evolved.

**Durable documentation lives in known places** under the project's documentation folder, `docs/` by default:

| Document | What it holds |
|---|---|
| Vision | What the product is, whom it serves and what is out of scope. The owner states it; an agent may ask, suggest and sharpen |
| Goals | An outcome the owner wants, with who wants it, why, and what success looks like |
| Decision records | A project's choices that matter for the product, with their reasons |
| Specs | The accepted behavior of each capability, with its acceptance criteria |
| Glossary | The project's words, each defined once |

**Each change updates the documents it affects.** A flow has the step where this happens, and what was agreed in a conversation is written down there: choices as decision records, understanding in the documentation, and work in the plan.

**Formats are plain and documented.** Markdown with a small amount of front matter, used only for facts that something reads. Nothing a project needs to keep is stored only in a format that requires Automa.

**Bookkeeping is separate from durable documentation.** A run's log and its evidence describe how the work was done. They are kept apart from the documents that describe the product.

## Consequences

- A project can remove Automa and keep its vision, goals, decisions and specs as they are.
- An existing project adopts Automa by having the missing documents established. Inferred content is marked for a judge to confirm.
- Decision records hold a project's choices. Steps of Automa's own process are not written as decision records in a user's project.
