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
| Milestones | The steps on the way to the goals, in the order the owner wants them, each with its outcome ([the format](../formats/milestones.md)). Optional. Added on December 31, 2026 |
| Decision records | A project's choices that matter for the product, with their reasons |
| Specs | The accepted behavior of each capability, with its acceptance criteria |
| Glossary | The project's words, each defined once |

**Automa recommends that every project has a vision and goals, and a strategy when the order of the work matters.** They are the outer frame that people and agents work within: a plan is judged by whether it serves a goal and stays inside the vision. Automa does not require them, so a project can start with one small change and write them later. When they are missing, the judge is told that the plan could not be held against them. Added on December 25, 2026.

**Agents maintain the documentation, and people decide the frame.** What describes the work can be kept current by whoever does it. What the work is measured by needs a person. Added on December 25, 2026.

| Document | An agent | A person |
|---|---|---|
| Glossary, architecture, instructions for agents | Keeps it current as part of a change | Is not asked |
| Specs and decision records | Writes them | Approves them with the plan |
| Strategy | Keeps the status current and proposes a new order | Approves a new order |
| Vision, goals and milestones | Finds what is out of date and proposes a text | The owner confirms every change |

The runtime enforces the last row. Instructions for agents, such as `AGENTS.md`, are shown to the reviewer like any other change. A rule that must hold belongs in the runtime or a policy.

**The runtime hands the documentation to those who use it.** A worker plans and implements from the vision, the goals and the strategy, and a judge decides from them. The runtime puts the parts that the work concerns into the task and into the decision request, as a bounded slice. It does not rely on a worker to look them up. The task and the decision request record the revision of the documents they were built from, so a later reader sees what a worker planned from and what a judge decided from. A later change to a document does not void a decision made from an earlier revision.

**Each change updates the documents it affects.** A flow has the step where this happens, and what was agreed in a conversation is written down there: choices as decision records, understanding in the documentation, and work in the plan.

**Formats are plain and documented.** Markdown with a small amount of front matter, used only for facts that something reads. Nothing a project needs to keep is stored only in a format that requires Automa.

**A guide for users lives apart from the durable documentation.** Added on December 28, 2026 ("Vi bruger `/docs` til blivende dokumentation, så vi skal ikke bruge `/docs` til VitePress": `docs/` is for durable documentation, so the site is not built from it). The durable documentation says what the product is and why. A guide says how to use it, and it is written for a reader who has not seen the rest. Automa's guide lives in `guide/` at the root of its repository, as the predecessor's does, and links to the documents under `docs/` that it builds on. It is meant to be published from that folder as a site with VitePress on GitHub Pages, which is not set up yet. A link from the guide to a document under `docs/` points outside that site, so such links have to be turned into links to the repository when the site is set up. The other option was `docs/guide/` with `docs/` as the root of the site, which would have published every durable document as a page of it.

**Bookkeeping is separate from durable documentation.** A run's log and its evidence describe how the work was done. They are kept apart from the documents that describe the product.

## Consequences

- A project can remove Automa and keep its vision, goals, strategy, decisions and specs as they are.
- A document that is never handed to a worker or a judge has no effect on the work. How the runtime selects the slice for a task is designed with the change flow.
- An existing project adopts Automa by having the missing documents established. Inferred content is marked for a judge to confirm.
- Decision records hold a project's choices. Steps of Automa's own process are not written as decision records in a user's project.
