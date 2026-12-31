# The format of the milestones

A project states its milestones in `docs/milestones.md`. The owner writes it, in the order the milestones come. A milestone is a step on the way to one goal. The document holds no items, dates or estimates: a judge gives each item that was taken up its place, and [the answers are in the logs](../commands.md#the-order-of-the-work).

```markdown
# Milestones

What comes first, and why.

## first-export: A month can be exported

An accountant can export every invoice of a month as one file.

Goal: [The month end takes a day](goals/fast-month-end.md)

## whole-year: A year can be exported

The same for a whole year, without running twelve exports.

Goal: [The month end takes a day](goals/fast-month-end.md)
```

Each section with a heading of the second level is one milestone:

| Part | How it is written |
|---|---|
| Name | Before the colon in the heading: small letters and digits, with hyphens between them. It names the milestone in commands and logs, so it stays the same. No two milestones have the same name |
| Title | After the colon in the heading |
| Outcome | The text of the section, apart from the line of the goal |
| Goal | One line that starts with `Goal:` and holds a link to a file under `goals/`. The project has to have that goal |

Text before the first milestone is an introduction. A heading of the first level ends a milestone, and a deeper one belongs to its outcome. Nothing inside a code block is read as a heading or a goal.

The runtime reads the document from the branch that `--base` names, so an edit that is not committed changes nothing. When something in it is not in order, `automa milestones`, `automa next` and `automa start place` say what is wrong and in which milestone, and give no list, no next item and no question to a judge.

The document frames the work, so a change that adds, changes or removes it is accepted by a person ([DR-0011: Durable documentation in known places](../decisions/DR-0011-durable-documentation-in-known-places.md)).
