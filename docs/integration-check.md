# The integration check

A project runs this check before a candidate is integrated. It answers one question: was this exact candidate accepted by a run of a flow, under the policy the base holds? The project makes the check required for its integration branch; that rule belongs to the project and its host ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)).

[How the kernel runs a flow](kernel.md#the-integration-check) describes what the check compares and what it does not show.

## The command

```sh
automa check --base <name> [--candidate <name>] [--repository <directory>]
```

| Option | Meaning |
|---|---|
| `--base` | The branch or commit the candidate is integrated into |
| `--candidate` | The branch or commit that is integrated. Default: `HEAD` |
| `--repository` | The repository. Default: the current directory |

The command reads the logs in `.automa/runs/` of the candidate's commit and prints, for each log that does not count, why. It exits with 0 when the candidate may be integrated, with 1 when it may not, and with 2 when it was called wrongly. [The commands](commands.md) describes the other commands.

```text
$ automa check --base main
Accepted by run 5f0c2a8e-1c0b-4c57-9d53-2f4a1c7e9b10, recorded in .automa/runs/5f0c2a8e-1c0b-4c57-9d53-2f4a1c7e9b10.jsonl.
The candidate may be integrated.
```

Automa is not published yet. In a clone of Automa, the command is `node src/cli.ts check`.

### Checking a change the change flow integrated

The change flow integrates as its last step, so the base branch already holds the change when the check runs. Name what the change was integrated into, which is the base as it was before, and commit the log of the run on the base branch first:

```sh
automa check --base origin/main --candidate main
```

Before a push, `origin/main` is that earlier base. In a job that runs on a push, it is the commit the push started from. Naming the branch itself, as in `--base main`, compares the change with itself: the check then reads the policy from the result, and a change that altered the policy is refused although a person accepted it.

### A change whose base moved

The check computes from the repository what an updated candidate holds: it has to be what Git makes of the new base and the candidate that was verified before, with nothing added, and it is the one that is then verified. The check also computes which files came in from the base, whether the reviews rest on any of them and, when they do, the texts the repeated reviews are given. It refuses a log that says otherwise. When the change flow [carried the reviews over](change-flow.md#a-moved-base), it also refuses a log that names another candidate as the one they were made on.

### A change that was corrected after a review

When a candidate was reviewed and corrected, the change flow [reviews the correction](change-flow.md#a-review-of-a-correction) and keeps earlier verdicts whose files did not change. The check computes the same from the repository: which candidate was reviewed last, which files differ between it and the corrected one, and which verdicts of shown may be kept. It refuses a log that names another candidate or other files, or that keeps a verdict the repository does not support.

### A change that rewords or retires criteria

The check computes from the commits, the policy and the plan which tests of the base name these criteria and [what became of each](change-flow.md#what-becomes-of-the-tests), and what is wrong between the criteria and the tests of each verified candidate. It refuses a log that lacks a test or names another, that gives another outcome, place or old text, or that leaves out why work was sent back and so went on with it.

### A change whose policy names a test report

Where the policy of a change names [a test report](change-flow.md#evidence-from-the-tests), the check holds the evidence the log records to the plan, the policy and the candidate. It refuses a log whose checks lack the evidence, name another candidate than the one that was verified, leave out a criterion the plan added or reworded or hold another, or show a criterion without a test or with one that did not pass. It also refuses one that shows a criterion no test file of the candidate names. The check runs no test, so it cannot tell whether a recorded outcome is what happened.

### A log that names something else than a commit

A log comes with the candidate, so the check trusts nothing it says. Before the check gives Git a base or a candidate that an event names, it holds the name against the full hash of a commit. A log that names one by anything else, such as a branch or a text that Git would read as an option, is refused, and nothing in it is compared with the repository.

## What the check needs

- **Git and the history.** The check reads the base and the commits a run recorded. A shallow clone that lacks them fails the check.
- **The candidate's own commit.** The approval is bound to the content of the candidate, and a merge commit that a host builds for a pull request has other content.
- **The logs committed.** A log that lies in the working tree and is not part of the candidate's commit does not count.
- **A policy on the base** for each flow that a run follows and that accepts a candidate. The log of a run that accepts no candidate, such as a decision about an item of the inbox or an item put into it, is passed over: it neither lets a candidate be integrated nor is reported. The logs of the suggestion flow, which Automa no longer has, are passed over too. The policy of the inbox is not among these: the check does not read it.

## An example for GitHub Actions

The example has not been run, because it needs a published Automa.

```yaml
name: Integration check

on:
  pull_request_target:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx @automation-machine/automa check --base "origin/${{ github.base_ref }}"
```

Three choices in it matter:

- **`pull_request_target` takes the workflow from the base.** With `pull_request`, the workflow file comes from the pull request, and a candidate could change the check that judges it.
- **The head commit is checked out, with the full history.** The merge commit that GitHub builds has other content.
- **Nothing from the candidate is run.** The check reads files and Git objects. It does not install the project or run its tests, which is what makes it safe to run on a workflow that comes from the base.

A project then makes the job `check` a required status check for its integration branch.

## Keeping the logs out of the way

The logs appear in the diff of a pull request. A project can mark them as generated, and GitHub then collapses them:

```gitattributes
.automa/runs/** linguist-generated
```
