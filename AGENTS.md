# Repository conventions

Automa automates known processes by running each as a flow that a runtime in code controls. Software development is the first scenario. Read [the vision](docs/vision.md), [the goals](docs/goals/README.md), [the strategy](docs/strategy.md) and [the decisions](docs/decisions/README.md) before proposing work. When the owner has stated milestones in `docs/milestones.md` ([the format](docs/formats/milestones.md)), read them too; `node src/cli.ts next --base main` names what comes next.

## What governs the work

- **Flows are the backbone.** A change to how Automa works starts as a change to a flow ([DR-0003: Flows are the backbone](docs/decisions/DR-0003-flows-are-the-backbone.md)).
- **The runtime holds the control.** Do not solve a problem by adding an instruction that an agent is expected to follow ([DR-0001: A runtime in code controls every flow](docs/decisions/DR-0001-a-runtime-in-code-controls-every-flow.md)).
- **Nothing is copied unchanged from a predecessor.** Read openspec-schemas and Cliewen for behavior and lessons, and write what is kept again ([DR-0006: Start from scratch and cover what Cliewen does](docs/decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)).
- **Design as simply as possible.** When a problem appears, first ask whether Automa created it with a special rule or duplicated state. Prefer removing the cause over adding an exception.
- **Prove a mechanism before locking it.** Try it against hard cases before a decision record is accepted.
- **Everything must work on a user's machine.** Nothing may depend on setup in each clone, on access to the user's host, or on this repository.

## Roles and words

The people who develop Automa are Automa maintainers. "Owner" means the owner of the product a project builds. Only the owner states a vision; an agent asks, suggests and sharpens. Use the terms in [the glossary](docs/glossary.md), and add a term there before using a new one.

## Decisions

Write what is agreed in conversation into the repository. A significant choice becomes a decision record named `DR-0001-title.md` with the next free number, `proposed` until an Automa maintainer accepts it. Refer to a record by identifier and title. See [the decisions index](docs/decisions/README.md).

## Draft mode

Automa is in draft until its first release. In draft, work is committed directly to `main`, and any document may be edited directly, including an accepted decision record. The one maintainer takes part in every decision, so no change waits for a second approval. The CI [checks each push to `main`](docs/integration-check.md#the-check-of-a-push): it warns about work that no run accepted and fails when a log is refused. Commit the log of a run before the next change, or the check reports the change as accepted by no run.

A change that alters accepted behavior takes [the change flow](docs/change-flow.md): `node src/cli.ts start change --request "<what is wanted>" --base main`. An agent plans it, the maintainer approves the plan, and other agents make and review it. A correction, a refactoring or an edit of a text is made directly and reviewed as follows.

Who reviews depends on the size of the change. Collect small and ordinary changes and run Automa's own PR review flow on them together; its policy approves them when there is no risk. Before pushing a larger change that was made directly, such as a correction in the kernel or a change to a policy, run the `am-pr-review` skill where it is installed. A change that took the change flow has had its plan review and its code review there, by two different workers. Correct the faults a review finds. Ask the maintainer only about a real choice, or when you disagree with the reviewer.

Review a correction once, and review only the correction. Name the last reviewed commit as the base, so that work a review has already approved is not reviewed again. After the change flow has integrated a change, the base is the integrated commit and not `origin/main`. Correct a fault. Leave a remark in the record of the review unless the maintainer asks for it to be corrected, and do not start another round of corrections and review for the remarks of a review of corrections. Every review finds something small, so without this rule the work goes around the same change for hours, and each round costs time and tokens.

## Writing

Write all repository content in US English. Conversation may use the user's language; keep technical terms and identifiers in English.

Write for a reader who has not seen the conversation. Lead with the problem, the resulting behavior and the practical impact. Use plain language and concrete examples, state each fact once and link to supporting detail. Remove filler. Run new and changed prose, decision records included, through the `humanizer` skill where it is installed. Meaning comes before style: leave a sentence as it is when a rewrite would drop a reason, a limit or a promise, or when you are in doubt.

Prefer an embedded Mermaid diagram when it makes relationships or behavior easier to understand. Draw flows from top to bottom (`flowchart TB`) and color steps by who performs them: the runtime, a worker or a judge. Show the current state and the target, not intermediate drafts. A flow may be large, and a diagram may not: show a large flow as one diagram of its parts and one small diagram for each part, so that every diagram can be read by itself. Keep the text in a diagram short. A box holds a name and a few words, and a line holds a number and a label of a few words. A table under the diagram gives in full what each box does and when each line is taken. The diagrams under `docs/flows/` are generated this way, and a handwritten diagram follows the same form.

Every text file is UTF-8 with LF line endings, never CRLF. `.gitattributes` and `.editorconfig` set it, and a test fails on a file that breaks it.

Never rename, move or renumber an existing document; other systems may link to its path.

## Code

TypeScript that Node runs directly, Node 24.12 or newer, with erasable syntax only ([DR-0005: Native TypeScript on Node](docs/decisions/DR-0005-native-typescript-on-node.md)). Update the affected documentation, decisions and tests with the implementation.

Run `npm run check` before a commit: it runs the type check and the tests. A file format that Automa writes is described under `docs/formats/` with a JSON Schema beside it, and a test keeps the two and the code in agreement. [A spec](docs/formats/spec.md) in `docs/specs/` states the accepted behavior of one capability of Automa, and a test that shows a criterion names its acceptance ID. A decision record gives the choice and its reasons and links to the format; it does not hold the design. Architecture is described under `docs/architecture/`. [The software stack](docs/architecture/stack.md) lists every technology, dependency and tool with what it is used for; add a row there with any new one. `node src/cli.ts start pr-review --candidate main --base origin/main` reviews a committed change against what is already pushed, with Automa's own policy in `.automa/`; [the commands](docs/commands.md) describes it. `node scripts/trial.ts` runs the PR review flow once with a real agent and costs what the agent costs; the tests never call a model. Run `npm run docs` after changing a flow: it writes the generated documents under `docs/flows/` and `docs/formats/`, which are never edited by hand. Tests live in `test/` as `*.test.ts` files and use Node's own test runner.
