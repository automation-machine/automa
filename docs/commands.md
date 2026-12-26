# The commands

What a person types to run a flow in a repository: start a run, read what it waits on, answer, and check a candidate before it is integrated. Automa is not published yet; in a clone of Automa, `automa` is `node src/cli.ts`.

```text
automa start <flow> --<input> <value> ...
automa runs
automa show [<run>]
automa answer [<run>] --option <id> --reason <text> [--by <name>]
automa resume [<run>]
automa suggestions
automa check --base <name> [--candidate <name>]
```

Every command works in the current directory unless `--repository <directory>` names another. A run is named by its identifier or the start of it, and the name may be left out when one run has not ended.

| Exit code | Meaning |
|---|---|
| 0 | The command did what was asked, and the answer is yes: the run waits or was accepted, the candidate may be integrated |
| 1 | The answer is no, or something failed: the run ended as rejected or stopped, an answer was refused, a fault stopped the run |
| 2 | The command was called wrongly |

## What a project needs first

Two files, both committed:

- **The policy of the flow**, on the base. For the PR review flow that is `.automa/policies/pr-review.json` ([the PR review flow](flows/pr-review.md)). Its `host` says where an approval is published: `github` writes a comment on the pull request of the candidate, and `local` keeps a file in the repository's Git directory on this computer.
- **The workers**, in `.automa/workers.json`: which agent takes each role ([DR-0019: A project's workers are named in a file in the repository](decisions/DR-0019-a-projects-workers-are-named-in-a-file-in-the-repository.md)). [workers.schema.json](formats/workers.schema.json) describes the file.

```json
{
  "format": 1,
  "roles": {
    "reviewer": { "harness": "opencode", "model": "openrouter/z-ai/glm-5.3", "name": "glm-reviewer" }
  }
}
```

The harness is `claude-code` or `opencode` ([the harness adapters](adapters.md)), and it must be installed where the run is started.

## A review from start to integration

```text
$ automa start pr-review --candidate change --base main
Started run f6542f5c-79ed-4cfc-9740-d1d7179c61a0 of the flow pr-review.

Decision needed: Approve the review of change
Do the review and the checks show that change is acceptable against main?

Evidence:
  files: greet.mjs
  review:
    summary: The candidate adds a default value to the name that greet() takes. ...
    findings:
      - severity: remark
        file: greet.mjs
        line: 1
        text: The new default is not covered by a test. ...
  checks:
    isolated: false
    results:
      - name: test
        run: node check.mjs
        exitCode: 0
        timedOut: false
        output: ok

Changes:
  ...
  -export function greet(name) {
  +export function greet(name = "world") {

Risks: none listed.

Recommendation: approve. The review reports no faults and 1 remark, and every required check passed.

Options:
  approve: The run ends as approved for this candidate. A later change to the candidate needs a new review.
    + Every required check passed: test.
    + The reviewer found nothing that must be corrected.
    - One reviewer has read the changes, and that judgment can be wrong.
  reject: The run ends as rejected.
    + The remarks can be followed before the candidate is integrated.
    - The work waits for a new candidate, which needs a run of its own.

Answer with: automa answer f6542f5c-79ed-4cfc-9740-d1d7179c61a0 --option <approve|reject> --reason "<why>"

$ automa answer --option approve --reason "The change does what it says."
Recorded the answer "approve" by Ada Lovelace.
The run ended as approved.
Commit .automa/runs/f6542f5c-79ed-4cfc-9740-d1d7179c61a0.jsonl so the integration check can read it.

$ git add .automa/runs && git commit -m "Record the run"
$ automa check --base main
Accepted by run f6542f5c-79ed-4cfc-9740-d1d7179c61a0, recorded in .automa/runs/f6542f5c-79ed-4cfc-9740-d1d7179c61a0.jsonl.
The candidate may be integrated.
```

This sequence was run on December 24 and 25, 2026 with OpenCode and GLM 5.3 as the reviewer. The evidence is shortened here.

## Automa reviews its own changes

The Automa repository has its own policy and workers file. The policy requires `npm ci` and `npm run check`. It approves a change by itself when the reviewer reports no fault and both checks pass. It asks a person when there is a fault, or when the change touches the policy, `package.json`, `package-lock.json`, `tsconfig.json` or a CI workflow. A change to a test does not ask a person, because nearly every change has one, so a weakened test is found only if the reviewer sees it. Changes go directly to `main` while Automa is in draft, so there is no pull request to comment on, and the approval stays on the computer that ran the flow. Commit a change, then review it against what is already pushed:

```sh
node src/cli.ts start pr-review --candidate main --base origin/main
```

## What each command does

| Command | What happens |
|---|---|
| `start` | Starts a run of a flow and takes steps until the run ends or waits. The options are what the run is about; the flow defines them. For `pr-review`: `--candidate` and `--base` |
| `runs` | Lists the runs in `.automa/runs/` of the working tree: the identifier, the flow, the state, and what a waiting run waits for. For a run that has not ended and waits for no decision, it shows when the last event was recorded. The log does not tell whether a process is working on that run or was interrupted |
| `show` | Prints the decision request a run waits on: the question, the evidence, the changes, the risks, the recommendation, and the options with what speaks for (`+`) and against (`-`) each. Of the changes it prints the first 200 lines and the command that shows them all. Characters that could hide or reorder text in a terminal are printed as codes, such as `<U+001B>`. The evidence is written as indented lines, one field on each, whatever the flow put there. Text of more than twelve lines, such as the output of a check, is shortened in the middle; the log has all that was recorded |
| `answer` | Records a person's answer and goes on. The name is `--by`, or the `user.name` of Git. The runtime refuses an option the request does not have, and an answer from a person where the policy names none |
| `resume` | Takes up a run that was interrupted or stopped with a fault |
| `check` | Runs [the integration check](integration-check.md) |

A fault, such as a role without a worker or a harness that is not installed, stops the command and leaves the run in its state. Nothing is recorded, and `resume` takes the run up when the fault is gone.

## What is not there yet

- **An answer from a judge agent.** `answer` records a person.
- **A command that writes a first policy and workers file.**

## Suggestions

A reviewer answers one more question with every review: what would have made the review go better? The answer is about the process, such as an input the reviewer missed or work that was wasted, and it does not count against the candidate. A policy approves as before, and a judge who is asked sees the suggestions with the review. [Suggestions](specs/suggestions.md) states the behavior.

`automa suggestions` lists what the runs in the working tree hold, oldest first:

```text
$ automa suggestions
7af629be:3.1  Give the reviewer the spec of the changed capability
  I had to search for the spec. Name it in the inputs of the task.
  From the reviewer of a pr-review run, 2026-12-26.
```

The name in front is the start of the run, the number of the event in its log, and the place of the suggestion in that event. Good and poor suggestions are kept alike. Nothing decides between them yet: a flow in which a judge accepts or rejects a suggestion, with the decision recorded like any other, is the next step, and an accepted suggestion then becomes a change to the setup.
