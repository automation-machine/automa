---
status: accepted
---
# DR-0023: A spec is a Markdown file with lasting acceptance IDs

Accepted by an Automa maintainer on December 25, 2026 ("ja, DR-0023 er accepteret"). It was written with the first step of the change flow.

## Context

The change flow builds from acceptance criteria that a person approved, and it links each one to a test ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)). A person has to be able to read them, a program has to be able to find them, and the link has to keep its meaning for years. Automa owns the format ([DR-0002: Automa owns changes and specs, without a change engine](DR-0002-automa-owns-changes-and-specs-without-a-change-engine.md)).

## Considered options

- **A data format such as JSON or YAML.** Easy to check. People do not read or write behavior in it gladly.
- **Feature files in Gherkin.** Known from other tools. They force every behavior into one form and expect a test runner that reads them.
- **Markdown where only the headings of the criteria have a fixed form.** Chosen.

For the number of a new criterion:

- **A registry of the numbers that are used**, as both predecessors had. It has to be kept in step with the specs and needed commands of its own for repair and coordination.
- **The specs themselves, where a retired criterion stays.** Chosen.

## Decision

**A spec is one Markdown file for each capability**, with its acceptance criteria under a fixed heading. The rest of the text is free.

**An acceptance ID is never removed and never reused.** A criterion that no longer holds stays in the spec and is marked as retired. The specs are therefore the only record of the IDs.

**The specs in a project do not share a prefix.**

**A test is linked to a criterion by naming its ID.** This works in any language and test framework.

[The format of a spec](../formats/spec.md) describes the file.

## Consequences

- A project can read and keep its specs without Automa.
- A spec grows with its retired criteria.
- Two branches can give the same number to different criteria. The check finds it when both criteria end up in the specs. It does not find it when the later branch replaces the earlier criterion, because that looks like a rewording. The change flow has to prevent this when it brings a change up to date with its base.
- The link says that a test names a criterion. It does not say that the test ran or that it shows the behavior.
