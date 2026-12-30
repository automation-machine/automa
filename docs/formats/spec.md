# The format of a spec

A spec states the accepted behavior of one capability: what the system does that someone relies on. It is written so that a person can approve it, an agent can build from it and a test can be linked to it. [The change flow](../change-flow.md) changes specs, and anyone can read them without Automa. [DR-0023: A spec is a Markdown file with lasting acceptance IDs](../decisions/DR-0023-a-spec-is-a-markdown-file-with-lasting-acceptance-ids.md) gives the reasons for the format.

A spec is a Markdown file in `docs/specs/`, one for each capability. The file is named after the capability.

## An example

```markdown
# Export

Lets an accountant move the invoices of a month into another system.

## Acceptance criteria

### EXPORT-001: Every invoice of the month is in the file

Given a month with invoices, when the accountant exports it, then the file has one line for each invoice, in the order they were issued.

### EXPORT-002 (retired): The file has a line with the total

Given a month with invoices, when the accountant exports it, then the last line of the file has the total.

### EXPORT-003: A month without invoices gives an empty file

Given a month without invoices, when the accountant exports it, then the file is made and has no lines.
```

## The parts

| Part | Rule |
|---|---|
| Title | One heading of level 1, with the name of the capability |
| Purpose | Text under the title that says who needs the capability and what for |
| `## Acceptance criteria` | One section that holds at least one criterion. Other sections of level 2 are free text |
| A criterion | A heading of level 3 with an acceptance ID and a title, followed by the behavior |

Write one behavior in each criterion, so that it can hold or fail on its own. *Given, when, then* is a good form and is not required.

Every criterion is unique: it states a behavior that no other criterion states, in its own spec or in another, and that is what justifies an ID of its own. Two cases with the same outcome are one criterion that names both cases. Something that follows from other criteria is a test of those and gets no criterion. When a new criterion speaks of the same situation as an existing one, reword or retire the existing one, so that two criteria never say different things about it. Automa checks that an ID is used once and cannot tell whether two texts state the same behavior, so that is for whoever writes and approves the criteria.

## Acceptance IDs

An acceptance ID is a prefix and a number of at least three digits, such as `EXPORT-003`. The prefix is written in capital letters, and digits may follow the first letter.

- All the criteria of a spec share one prefix, and no other spec uses it.
- A new criterion gets a number above every number the prefix has had.
- An ID is never removed. A criterion that no longer holds is marked `(retired)`, and its ID cannot be taken into use again. The names of old tests and the logs of old runs then keep their meaning.

A criterion can be reworded. When it comes to promise something else, retire it and write a new one. Automa cannot tell the two apart, so that is for the reviewer.

## The link to tests

A test that shows a criterion names its ID, for example in the name of the test. That works in every language and test framework. The check of the link finds:

- a criterion in use that no test names,
- a test that names a criterion that is retired or does not exist. A name with a prefix that no spec has is left alone, because it may stand for something else.

It reads the text of the test files. It does not know whether the test ran, or whether it shows the behavior. A reviewer answers the second question. The required checks answer the first, and do so for each criterion when the policy of the change flow names [a report of the tests](../change-flow.md#evidence-from-the-tests): the ID then has to be in the name of a test or of a group around it, and an ID that stands only in a comment does not count.

## Checking

`src/runtime/specs.ts` reads specs, compares those of a candidate with those of its base, and checks the link to tests. A test runs it on the specs in this repository. There is no command for it yet.

[The change flow](../change-flow.md#what-a-plan-does-to-the-specs) adds, rewords and retires criteria as an approved plan says. It keeps a reworded criterion under its ID and in its place, and keeps the title and text of a retired one. It also [follows the tests](../change-flow.md#what-becomes-of-the-tests) that name a reworded or retired criterion.

[The change flow](../change-flow.md) also reads the specs with it to give its planner a list of them: the file, title, purpose, prefix and highest acceptance ID of each, retired criteria included, and what is wrong with a spec that cannot be read in full.
