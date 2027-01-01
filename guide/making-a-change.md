# Making a change

You say what you want in a sentence or two. An agent plans the change, you approve the plan, and other agents make it and review it. Automa runs the steps in between: it commits the work, runs your checks and integrates the result into your branch. There are two points where you can be asked: about the plan, and about the result when it carries a risk. You are asked again at a point when you send something back. When the base moved while the change was made, you may be asked about the result again, when [the move concerns the change or a check then fails](#when-the-base-moved).

Automa is not published yet. In a clone of Automa, `automa` is `node src/cli.ts`.

## The flow

```mermaid
flowchart TB
  start["start<br>You: say what you want"]
  plan["plan<br>Agent: proposes a plan"]
  approve{{"approve<br>You: approve the plan?"}}
  work["work<br>Agent: implements the plan"]
  check["check<br>Automa: commits and runs the checks"]
  review["review<br>Agents: review the result"]
  accept{{"accept<br>You: accept the result?"}}
  integrate["integrate<br>Automa: integrates the change"]
  finish["finish<br>You: commit the log, and push"]
  rejected(["rejected"])
  stopped(["stopped"])
  start -- "1: started" --> plan
  plan -- "2: a plan" --> approve
  approve -- "3: revise" --> plan
  approve -- "4: approve" --> work
  approve -- "5: reject" --> rejected
  work -- "6: committed" --> check
  check -- "7: failed, again" --> work
  check -- "8: passed" --> review
  check -- "9: failed, limit" --> stopped
  review -- "10: new faults, again" --> work
  review -- "11: no faults, no risk" --> integrate
  review -- "12: risk or faults left" --> accept
  accept -- "13: change" --> work
  accept -- "14: accept" --> integrate
  accept -- "15: reject" --> rejected
  integrate -- "16: base moved" --> check
  check -- "17: carried over" --> integrate
  integrate -- "18: integrated" --> finish
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class check,integrate runtime
  class plan,work,review worker
  class start,approve,accept,finish judge
```

| Step | Who | What it does |
|---|---|---|
| start | You | `automa start change --request '...' --base main` |
| plan | Agent | proposes a plan with acceptance criteria, and Automa checks the plan against the project |
| approve | You | approve the plan, ask for another or reject the change |
| work | Agent | implements the plan with its tests |
| check | Automa | commits the work, runs the checks and looks at what was changed |
| review | Agents | review the result |
| accept | You | accept the result, ask for a change or reject it |
| integrate | Automa | integrates the change into the base and removes its branch |
| finish | You | commit the log of the run, and push |

| | From | When | To |
|---|---|---|---|
| 1 | start | the run is started | plan |
| 2 | plan | the plan holds against the project | approve |
| 3 | approve | revise, with your reason | plan |
| 4 | approve | approve | work |
| 5 | approve | reject: Automa removes the branch of the change | rejected |
| 6 | work | Automa committed the work | check |
| 7 | check | failed, rounds left | work |
| 8 | check | passed | review |
| 9 | check | failed, no rounds left: Automa removes the branch of the change | stopped |
| 10 | review | new faults, rounds left | work |
| 11 | review | no faults, and the result carries no risk: the policy accepts | integrate |
| 12 | review | the result carries a risk, the reviews only repeat faults, or no rounds are left | accept |
| 13 | accept | change, with your reason | work |
| 14 | accept | accept | integrate |
| 15 | accept | reject: Automa removes the branch of the change | rejected |
| 16 | integrate | the base moved: Automa brings the change up to date and runs the checks again | check |
| 17 | check | passed after the base moved, and the move does not concern the change. When it does, the result is reviewed again (8) | integrate |
| 18 | integrate | integrated | finish |

Blue steps are Automa's, yellow steps are an agent's, and red steps are yours. Each line has a number, and the second table says when a run takes it. The diagram leaves out steps you do not notice. [The change flow, step by step](../docs/flows/change.md) has all of them.

## What you set up once

Three things, all committed to the repository:

- **The workers**, in `.automa/workers.json`: which agent and model takes each role. The change flow needs a `planner`, an `implementer` and one role for each review. A harness is `claude-code` or `opencode`, and it must be installed on the computer where you start the run.
- **The policy**, in `.automa/policies/change.json`: the checks to run, how many plans and rounds a change gets, how long each step may take, which reviews are made, and who decides.
- **A vision and goals**, in `docs/`. Automa recommends them and does not require them. A plan is held against them, and without them you are told that it could not be.

A workers file with two reviews, made by other models than the one that does the work:

```json
{
  "format": 1,
  "roles": {
    "planner": { "harness": "claude-code", "model": "claude-opus-5-6", "name": "opus-planner" },
    "implementer": { "harness": "claude-code", "model": "claude-sonnet-5-6", "name": "sonnet-implementer" },
    "reviewer": { "harness": "claude-code", "model": "claude-opus-5-6", "name": "opus-reviewer" },
    "code-reviewer": { "harness": "opencode", "model": "openrouter/deepseek/deepseek-v4.1-flash-1214", "name": "deepseek-code-reviewer" }
  }
}
```

A policy that runs two checks, asks you about every plan and accepts a result by itself when it carries no risk:

```json
{
  "format": 1,
  "attempts": 3,
  "checkRounds": 3,
  "reviewRounds": 3,
  "planTimeoutMs": 1200000,
  "workTimeoutMs": 1800000,
  "reviewTimeoutMs": 1200000,
  "reviews": [
    { "kind": "plan", "role": "reviewer" },
    { "kind": "code", "role": "code-reviewer" }
  ],
  "checks": [
    { "name": "install", "run": "npm ci", "timeoutMs": 300000 },
    { "name": "check", "run": "npm run check", "timeoutMs": 900000 }
  ],
  "tests": ["test/**"],
  "testBasis": ["package.json", "package-lock.json", "tsconfig.json", ".github/workflows/**"],
  "setup": [],
  "planApproval": { "mode": "ask", "judges": ["person"] },
  "acceptance": { "mode": "auto", "judges": ["person"] }
}
```

### When your checks need more of the environment

Your checks do not see the whole environment of your shell. They get common variables such as `PATH`, `HOME`, `LANG` and the temporary directory ([the full list](../docs/specs/check-environment.md)), so that a key you hold is not handed to the code of a change. When a check needs another variable, name it in the policy:

```json
"environment": ["CI", "DATABASE_URL"]
```

Typical ones are `CI`, the proxy variables, `NODE_EXTRA_CA_CERTS`, `JAVA_HOME`, the address of a database and the token of a package registry. The commands of the controlled faults get the same.

- Write names only, never values. The value is the one your shell has when the run takes the step.
- A run follows the policy of its base. A change that adds the names can therefore fail on the checks it is meant to repair, so commit the names directly on the branch you integrate into.
- The code of a change can read what you name. If a check prints it, it is committed with the log.
- An older Automa refuses a policy with this setting, so update Automa first. A run that has not ended when you update cannot be taken up.
- This does not isolate your checks. They run as you, and hostile code can still reach your keys, such as through your login files. Check a stranger's code only as another user, in a container, or where there are no keys.

The policy has three limits:

- `attempts`: how often a plan is asked for.
- `checkRounds`: how many rounds may fail, through a failing check, work that is refused or not valid, a verification that does not hold, a test that no fault could make fail or a review without a valid result. At the limit the run stops, except for such a test: you are asked about it with the result.
- `reviewRounds`: how many rounds the reviews may report a fault in. At the limit you are asked about the result.

With 3, the third such round is not sent back. All three are required.

One check can also name the report of your tests, such as `"report": { "form": "junit", "path": "test-report.xml" }`. The check then passes only when the tests of every new and reworded criterion ran and passed, by that report. Without it, Automa knows that a test names each criterion and that the checks passed, and the request to accept the result says so. [Evidence from the tests](../docs/change-flow.md#evidence-from-the-tests) says how to have the report written.

With a test report, the policy can also turn on [controlled faults](../docs/change-flow.md#controlled-faults) under `faults`, for JavaScript and TypeScript. Automa then puts small faults into the code a change touched and runs each new or altered test alone against them. A test that no fault can make fail, in [code it is about](../docs/change-flow.md#what-a-test-is-about), goes back to the implementer while failed rounds are left, and is a risk you are asked about after that. Name the criterion a test is about in its name: a test without one answers for all changed code it runs. A test the project already had that names at least one accepted criterion is not sent back when the plan changes none of the criteria it names; it is a risk you are asked about. You are asked about a test that could not be decided, with one risk for each reason. Faults should reach only code where one can do no harm, because these runs are not isolated: name it under `files`, and list under `except` the files among them that are never given one.

`planApproval` and `acceptance` can each also have `"person"`. Leave it out, or set it to `"declared"`, to answer with `automa answer`. With `"verified"` a person who answers there has to be verified. Nothing in Automa can do that yet, so nobody can answer as a person there, and a run that asks a person waits. The requirement is about persons: an agent that `judges` names, and the policy in `auto` mode, still decide. If only verified people shall decide, leave `agent` out of `judges` and use `ask`. Think twice before you set it at either point, as one is enough to keep you from changing it back through this flow: a change to the policy needs a person's answer there, so you have to edit the file directly on the branch you integrate into.

[The commands](../docs/commands.md#what-a-project-needs-first) says more about both files, and [the formats](../docs/formats/) have a schema for each.

## 1. Start the change

```sh
automa start change --request "Let a user export the list of runs as CSV" --base main
```

`--request` is what you want, in your own words. `--base` is the branch the change is integrated into. The command runs until it has a question for you, which takes a few minutes while the planner works.

When the work is an item of the inbox that was taken up, name it with `--item` instead, or with `--request` beside it to say how much of it you want:

```sh
automa start change --item de891fd8:3.1 --base main
```

The planner and whoever decides are then given the item, with those that say the same, and `automa inbox --decided` shows how the change went. [A change for an item](../docs/commands.md#a-change-for-an-item) says more.

If your project states milestones, `automa next --base main` names the item that comes next and prints this command for it ([the order of the work](../docs/commands.md#the-order-of-the-work)).

## 2. Approve the plan

The command prints a decision request. It holds what you need to decide, so you do not have to look anything up:

- **The plan**: a title, a summary of what will be done, and what you should know before approving.
- **The acceptance criteria**: each with an ID such as `EXPORT-001`, a title and a text of the form "Given ..., when ..., then ...". The result is measured against these, so read them closely.
- **The alternatives** the planner considered, each with what speaks for it and against it.
- **The goal** the plan serves, and the documents it refers to.
- **The risks**, a recommendation, and the options.

Answer with one of the three options and your reason:

```sh
automa answer --option approve --reason "The criteria say what I want"
automa answer --option revise --reason "Leave out the header line, and name the columns in the spec"
automa answer --option reject --reason "We do not need this"
```

A command without the name of a run works when one run has not ended. With several, put the identifier of the run, or the start of it, after `answer`, `show` or `resume`.

Your answer is recorded with your name from Git, or from `--by`, as declared: Automa does not check who you are.

With `revise`, the planner makes a new plan from your reason and you are asked again. With `approve`, Automa writes the criteria into the specs of the project and the work starts.

## 3. Wait

The implementer writes the code and its tests in a directory of its own, without access to your repository. It cannot remove a file itself; it names the files that shall go, and [Automa removes them](../docs/change-flow.md#removing-and-moving-files). Automa commits what it wrote on a branch named `automa/<run>`, runs your checks and has the reviews made. A failed check or a fault that a reviewer finds sends the work back to the implementer, up to the number of rounds in your policy. The reviews after a correction look at what the correction changed, and say for each earlier fault whether it is corrected; earlier verdicts on unchanged code are kept ([a review of a correction](../docs/change-flow.md#a-review-of-a-correction)). A fault the implementer was already given is not sent back again. When the reviews report only such faults, you are asked about the result at once. [The same fault twice](../docs/change-flow.md#the-same-fault-twice) says how Automa tells.

This can take from a few minutes to an hour. You do not have to keep watching:

```sh
automa runs      # where each run stands, and what its tasks cost
automa show      # the decision request a run waits on
automa resume    # take up a run that was interrupted
```

Automa does not tell you when a run waits for you. Look with `automa runs`.

## 4. Accept the result, when you are asked

A result without a risk is accepted by the policy and integrated, and you are not asked. You are asked when the result carries a risk, such as:

- it changes what later changes are judged by: the files your policy lists as `setup`, the configuration of the checks, or the vision, a goal, the milestones, the strategy or a decision record,
- it alters or removes a test that the base already had,
- it has a new or altered test that no fault could make fail although the failed rounds are used, or one for which it could not be decided whether it can fail, where controlled faults are on,
- a reviewer reported a fault that the rounds did not correct. A fault the implementer could not correct is listed by itself.

The request then holds the plan, the verdict of the plan review for each criterion (`shown`, `not shown` or `not verified`, with a reason), the findings of each review, the results of the checks, the files that changed and the risks:

```sh
automa answer --option accept --reason "The reviews show every criterion"
automa answer --option change --reason "CSV fields with a comma must be quoted"
automa answer --option reject --reason "This went in the wrong direction"
```

With `change`, the implementer does another round from your reason, and the checks and the reviews run again. The reviews look at the correction and are given your reason. When you are asked again, the request says which candidate each finding and verdict was made on.

### When the base moved

Someone else may commit to your base branch before the change is integrated. Automa then brings the change up to date and runs your checks on the result.

A file the change touches includes one that the updated result changes compared with the new base. So when your base branch was reset or amended, and the change would bring dropped work back, the reviews are made again.

- If the checks pass and nothing that came in is a file the change touches, the goal the plan names, a spec or a decision record the plan refers to, the change is integrated under the reviews and the acceptance it already has. You are not asked. The log says what was carried over and why.
- If the checks pass and something that came in is one of those, every review is made again, of the whole change, and the result is accepted again.
- If a check fails, also when nothing that came in concerns the change, the implementer corrects it, when your policy leaves a round. The corrected result is reviewed and accepted again. With no round left, the run stops and the branch of the change is removed.

A change on the base can alter how a file behaves that the change uses but does not touch. No reviewer looks at that combination again, so only your checks can catch it.

## 5. Commit the log and push

When the run ends as integrated, the change is on your base branch on this computer, and the branch of the change is gone. Two things are left to you, on the base branch:

```sh
git switch main
git add .automa/runs/<run>.jsonl
git commit -m "Record the run that added the CSV export"
automa check --base origin/main --candidate main
git push
```

The log is the record of the run: the plan, who decided what and from which evidence, the reviews and the results of the checks. [The integration check](../docs/integration-check.md) reads it from the branch the change was integrated into, so commit it there, before you commit anything else: a check of the push can only tie a run to its change when one commit holds the log and the content the run accepted. The command above runs that check before the push. Run it with [the Automa of the base](../docs/integration-check.md#which-automa-runs-the-check): the version your project used before the change, which matters when the change updates Automa.

## What a change leaves in your repository

- The code and its tests.
- The acceptance criteria, in the specs under `docs/specs/`.
- The documentation and decision records that the change affected.
- The log of the run, in `.automa/runs/`.

## What Automa does not do yet

- It is not installed as a package. You run it from a clone.
- It does not commit the log of the run or push.
- It does not notify you when a run waits for your answer.
- It does not continue the conversation of an agent that was interrupted. The implementer gets its unfinished files back with `automa resume`, or in the next round after a time-out, and goes on from them.
- It does not remove the unfinished files of a run that is never taken up again. They stay among your application data, outside the repository. [Unfinished work](../docs/change-flow.md#unfinished-work) says where.
- It does not remove the temporary checkout of the checks when a run is interrupted during them. Remove the `automa-checks-*` directory in the temporary directory of the computer, or `automa-faults-*` when the run was interrupted while faults were tried, and then run `git worktree prune`.
- It does not isolate the checks or the agents from the rest of the computer. A container around them is recommended as an extra safety.

## Where to read more

- [The commands](../docs/commands.md): every command and its options.
- [The change flow](../docs/change-flow.md): the design and its reasons.
- [The spec of the change flow](../docs/specs/change-flow.md): the accepted behavior, criterion by criterion.
- [The glossary](../docs/glossary.md): the words Automa uses.
