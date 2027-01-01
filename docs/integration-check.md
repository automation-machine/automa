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

## Which Automa runs the check

**Run the check with the Automa of the base.** That is the Automa whose flows the run followed and that the candidate has not touched. The check replays a log with the flows of the Automa that runs it. It reads no flow from the candidate, and it does not fall back to another version. The policy is read from the base for the same reason: a candidate must not choose the rules it is judged by ([DR-0009: A refusal is enforced where work is integrated](decisions/DR-0009-a-refusal-is-enforced-where-work-is-integrated.md)). A candidate that alters Automa can change a flow without giving it a new version, and can change the code of the check, so the candidate's Automa must not be the one that judges it.

The check cannot tell whether the Automa that runs it is the one of the base. Whoever sets up the command or the job has to ensure it.

**In a project that uses Automa**, it is the version of Automa that the base names, such as in its lock file, and not the newest one.

**In Automa's own repository**, it is a checkout of the base with its own dependencies installed, pointed at the repository with `--repository`. Before a push, from the root of the repository:

```sh
git worktree add --detach ../automa-base origin/main
(cd ../automa-base && npm ci)
node ../automa-base/src/cli.ts check --repository . --base origin/main --candidate main
git worktree remove --force ../automa-base
```

What a job does on a push is described under [the check of a push](#the-check-of-a-push).

### A log of another version

A log that follows another version of its flow than this Automa has does not let the candidate be integrated. That holds for the version of the candidate, and for a version that neither the base nor the candidate has. When no run was accepted for the candidate, and the base does not hold the log as it is, the check also says which version the run followed, which version this Automa has, and that the check has to be run with the Automa of the base. It says nothing of this for a log the base already holds, because a project keeps the logs of earlier versions.

A change that gives a flow a new version passes the check of the Automa of the base, because its own run followed the version of the base. If the base got a new version of the flow after the run, the candidate needs a new run.

When one push holds several integrated changes, each is checked against the base it had: with the commit before the change as `--base`, the Automa of that commit, and as `--candidate` the commit that holds the log of its run and no later change.

### Checking a change the change flow integrated

The change flow integrates as its last step, so the base branch already holds the change when the check runs. Name what the change was integrated into, which is the base as it was before, and commit the log of the run on the base branch first:

```sh
automa check --base origin/main --candidate main
```

Before a push, `origin/main` is that earlier base. In a job that runs on a push, it is the commit the push started from. Where the change alters Automa itself, run the command with [the Automa of that base](#which-automa-runs-the-check). Naming the branch itself, as in `--base main`, compares the change with itself: the check then reads the policy from the result, and a change that altered the policy is refused although a person accepted it.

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

## The check of a push

Automa's own CI checks every push to `main` with [the job `check-push`](../.github/workflows/integration.yml). It checks out the commit the push started from with the full history, installs that commit's dependencies with `npm ci --ignore-scripts` and no cache, and runs `scripts/check-push.ts` from there:

```sh
node scripts/check-push.ts --repository . --before "$BEFORE" --after "$AFTER"
```

`BEFORE` and `AFTER` are the commits before and after the push. The job's token can only read the repository and is not kept in the checkout, and the job uses no secret. The pushed commits are read as Git objects. One of them is checked out and installed only to check a later change that has it as its base, when its Automa differs from that of the start and everything pushed up to it was found accepted.

**One check over the whole push is not enough.** `check --base BEFORE --candidate AFTER` compares the content of the candidate and the policy. It does not ask whether the run covered everything since the base, so a direct commit followed by an accepted change would pass as a whole. The script therefore splits the push into its changes, one for each log that stands for pushed content, and runs `automa check` once for each. A log that the push brings several versions of is checked in each version that stands for pushed content, so a later version does not hide a refused one. The candidate is the first pushed commit that holds that version and has the content the run recorded. The base is the one the run recorded when that is a pushed commit, and otherwise the commit the push started from. A run is credited only with the commits between the base and the candidate it recorded.

| What the push holds | Result |
|---|---|
| A change whose log holds | Reported as accepted, with its run |
| Work no run accepted, such as a direct correction | Reported with a warning. Does not fail while Automa is in draft |
| A change whose base holds another Automa that came in with unaccepted work | Reported as not checked. Does not fail |
| A log that stands for pushed content and is refused, or a file among the logs that is no readable log | Fails |
| A push that cannot be compared, such as one whose start is missing | Fails |

A job that passes therefore does not mean that everything was accepted, and the last line of the report says so.

**Which Automa runs.** A later change in a push has an earlier pushed commit as its base. When `src/`, `package.json` and `package-lock.json` are the same there as where the push started, the Automa that is already installed is used. Otherwise the Automa of that base is installed, and only when every pushed commit up to it that changes more than logs was found accepted. The job also fails when that Automa cannot be installed or its check does not run to its end.

Limits:

- The job reports after the fact and refuses nothing. The workflow file comes from the pushed commit, so whoever can push can change the job. A refusal needs a required check before integration.
- A log has to be committed before the next change. Otherwise no commit holds both the log and the accepted content, and the work is reported as accepted by no run, with this reason.
- The job runs the script of the commit the push started from, so the push that brings the script fails once.
- The job has not run on GitHub before the push that brings it. The tests run the script on real repositories and read the text of the workflow.

## An example for GitHub Actions

The example checks a pull request. A run that covered only a part of the pull request also passes there, for the reason given under [the check of a push](#the-check-of-a-push). The example has not been run, because it needs a published Automa. It assumes that the project's `package.json` and lock file name the version of Automa it uses.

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
          ref: ${{ github.base_ref }}
          fetch-depth: 0
          persist-credentials: false
      - name: Fetch the candidate without checking it out
        env:
          GH_TOKEN: ${{ github.token }}
          NUMBER: ${{ github.event.pull_request.number }}
        run: git -c credential.helper= -c credential.helper='!gh auth git-credential' fetch --no-tags origin "pull/$NUMBER/head"
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci --ignore-scripts
      - env:
          BASE: ${{ github.base_ref }}
          CANDIDATE: ${{ github.event.pull_request.head.sha }}
        run: npx --no @automation-machine/automa check --base "origin/$BASE" --candidate "$CANDIDATE"
```

Four choices in it matter:

- **`pull_request_target` does not take the workflow from the pull request.** With `pull_request`, the workflow file comes from the pull request, and a candidate could change the check that judges it. With `pull_request_target`, GitHub takes it from a branch of the repository: from the default branch, also for a pull request into another branch. Such a job is given the token of the repository and its secrets, also when the pull request comes from a fork, which is why nothing from the candidate is run in it. The example also limits the token to `contents: read` and sets `persist-credentials: false` on the checkout. Keep both lines when you copy it. Since December 2, 2026 GitHub blocks `pull_request_target` by default in the public repositories it names as affected, until a policy of the repository allows the event. [The announcement](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/) says which repositories that is and where the policy is set, so read it before relying on the example in a public repository. [Securely using pull_request_target](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target) describes the event. Both were read on January 1, 2027.
- **The base branch is checked out, by name.** The Automa that is installed, and every file and setting that `npm` reads in the directory, are those of the base. The version of Automa is the one the base uses, and `npx --no` does not fetch another.
- **The head commit of the candidate is fetched and not checked out, with the full history.** The check reads the logs and the content from Git objects. The merge commit that GitHub builds has other content.
- **Nothing from the candidate is run.** The job installs what the base names, and neither installs nor tests the candidate.

A project then makes the job `check` a required status check for its integration branch.

## Keeping the logs out of the way

The logs appear in the diff of a pull request. A project can mark them as generated, and GitHub then collapses them:

```gitattributes
.automa/runs/** linguist-generated
```
