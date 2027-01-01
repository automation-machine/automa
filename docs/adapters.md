# The harness adapters

An adapter connects the runtime to something outside it. Two adapters connect it to an agent harness, Claude Code and OpenCode, so that an agent can take a worker role, and one connects it to GitHub as a host. Both harnesses reviewed the same candidate on December 24, 2026. It had a fault that its own check did not catch, and both found it.

A project says which harness and model takes which role in `.automa/workers.json` ([the commands](commands.md)). A flow does not know which harness reviews. Replacing one adapter with the other changes neither the flow, nor the policy, nor the events of the run; only the worker named in the log differs ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)).

## What happens when an agent takes a task

```mermaid
flowchart TB
  T["Runtime: writes the files of the candidate's commit to a directory of its own"] --> P["Runtime: writes the task as a prompt, with the changes and the form of the answer"]
  P --> H["Worker: the harness runs its agent in the directory, with tools that only read"]
  H --> C["Runtime: compares the directory with the commit"]
  C -- "a file was changed, added or removed" --> F["Runtime: records task.failed"]
  C -- "unchanged" --> V["Runtime: validates the answer against the event the task named"]
  V -- "not valid" --> F
  V -- "valid" --> R["Runtime: records the result with the worker's name, harness and model, and the models the harness reported"]
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  class T,P,C,F,V,R runtime
  class H worker
```

The steps around the harness are the same for every adapter and live in `src/runtime/workspace.ts`. An adapter only starts its harness and reads its answer.

## The output of the checks

A review is given the full output of each check as a file ([the spec](specs/checks.md)). The runtime writes them to `automa-check-output/` inside the directory the agent reads, so both harnesses reach them with the tools and permissions they already have. When the candidate has something of that name, the directory gets a number, such as `automa-check-output-2/`. The prompt holds the result of each check, the end of its output and the path of its file, and says that the files come from the runtime and are not part of the candidate. When the agent is done, the runtime verifies that these files are as it wrote them, takes them out, and compares the rest with the commit.

## A task that lets a worker write

The same two adapters take a task with the permissions `read` and `write`. The steps around the harness are then those of [a worker that writes](change-flow.md#how-a-worker-writes): the runtime gives the agent a directory of its own, reads what it changed, and makes the commit. An adapter only gives its harness the tools that change files. Neither gives it a tool that runs a command, so the agent cannot run the tests; the runtime does. Neither gives it a tool that is meant to remove a file: the answer names the files, and [the runtime removes them](change-flow.md#removing-and-moving-files). It is not tried whether the editing tool of a harness can delete a file with some models, as a tool that applies a patch may. A file that went missing in that way is held against the same rules: a protected one fails the task, and another file of the start commit counts as removed. Both adapters were tried with a real agent on December 27, 2026, on a small change in a repository made for the trial.

## What is the same for every harness

- **The prompt.** The objective of the task, its inputs, the changes of the candidate against its base (for [a review of a correction](change-flow.md#a-review-of-a-correction), against the last reviewed candidate), and the JSON Schema of the answer. The runtime writes the commit on the result, so the agent does not copy it ([DR-0008: Evidence is bound to what it was produced from](decisions/DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)).
- **The directory.** The agent reads a copy of the committed candidate, and in a review the files with [the output of the checks](#the-output-of-the-checks). It has neither the working tree nor the repository.
- **The comparison afterwards.** A worker that changed anything in a task that only let it read has failed ([DR-0018: The runtime verifies that a worker only read](decisions/DR-0018-the-runtime-verifies-that-a-worker-only-read.md)).
- **The time limit.** The policy says how long a review may take. Time the computer spends on standby does not count. When the time is up, the runtime stops the harness and records a failed task.
- **The record.** The log names the worker with its harness and model on the result of every task, and beside them [the models the harness reported](#the-models-a-harness-reports). The decision request a judge is given holds none of it.

## The models a harness reports

A vendor can change the model behind a name. The log therefore holds, beside the model the file of the workers names, the names the harness reported for each task, in [`reportedModels`](formats/run-log.md#the-models-a-harness-reported). An adapter records only what its harness says. It never copies the model it asked for, which would look like a report.

| Harness | What is recorded |
|---|---|
| Claude Code | The keys of `modelUsage` in the JSON result, one for each model the session used, also when no model is configured and when the session ends with an error |
| OpenCode | `null`. The events the adapter reads name no model, as far as is known |

**What was tried, and what is not verified.** The form for Claude Code was tried on January 1, 2027 with two small calls to Claude Code 2.1.358, outside the tests: the result has `modelUsage` with one key for each model, and the key is the name of the model. With `--model haiku` the key was `claude-haiku-5-5`, so an alias is recorded as the full name it led to. Each entry also holds a `canonicalModel`, which equaled the key in both calls, and a `provider`; the adapter reads neither. The form for OpenCode was not tried and is known only from what is known of the program and from the stand-in in the tests. No recorded output of a real harness is in the repository, and the tests call no model. It is not known whether a key of `modelUsage` is the model the vendor's service answered with, or the name Claude Code resolved and asked for. In the second case the log shows which model an alias or Claude Code's own choice led to, but not a silent change behind a full name.

## Claude Code

`src/adapters/claude-code.ts` runs `claude --print` with the prompt on standard input.

| Setting | Why |
|---|---|
| `--tools Read,Grep,Glob` | Only the tools that read exist for the session. A task that lets a worker write also has `Edit` and `Write`, and still no tool that runs a command or reaches the network |
| `--permission-mode dontAsk` | Nothing else is asked for or allowed. For a task that lets a worker write it is `acceptEdits`: a change to a file in the agent's directory is accepted, and one outside it would ask, which nobody answers |
| `--setting-sources ""` and `--strict-mcp-config` | Neither the user's nor the candidate's own configuration is loaded |
| `--no-session-persistence` | The session is not kept |
| `--json-schema` | The answer comes back as data in the form the task asks for |
| `--model`, when one is configured | Otherwise Claude Code chooses, and the log names no configured model. What the session then used is among [the reported models](#the-models-a-harness-reports) |
| `--effort`, when one is configured | How much the model reasons, such as `medium`. Otherwise Claude Code chooses. The log records it after the model, as in `claude-opus-5-6#medium`, and not at all when no model is configured. The same model at another effort is the same worker when the change flow asks whether a reviewer reviewed its own work |

## OpenCode

`src/adapters/opencode.ts` runs `opencode run` with the prompt on standard input.

| Setting | Why |
|---|---|
| An agent `automa-read`, defined in an `opencode.json` beside the candidate's directory | The agent is denied everything and then allowed to read, glob and grep. The file is not in the candidate, so the comparison is not disturbed |
| An agent `automa-write` in the same file, for a task that lets a worker write | It is also allowed `edit`, which covers writing and patching a file. A command, the network and a file outside the directory stay denied |
| `--standalone` and `--archived` | The run uses a server of its own and stays out of the user's session list |
| `OPENCODE_DISABLE_PROJECT_CONFIG=1` and `OPENCODE_CONFIG` naming that file | OpenCode does not read the configuration of the directory it runs in. It would otherwise add a project's own rules after the agent's, and the last rule decides, so a candidate or a worker could give the agent a tool that runs commands. Tried on December 27, 2026 with OpenCode 2.6.6: with a configuration in the directory and in its `.opencode/` that allowed everything, `opencode debug agents` showed the agent with every permission; with the two variables set it showed only the rules of the runtime |
| `--format json` | The answer is read from the events OpenCode writes |
| `--model provider/model` | The model is always named; `#variant` selects a reasoning effort |

OpenCode has no option for a structured answer. The form is part of the prompt, and the adapter takes the JSON object in the last text of the answer.

## GitHub

An adapter also connects the runtime to a host. `src/adapters/github.ts` publishes an approval to GitHub by running `gh` ([DR-0020: GitHub is reached through the gh command](decisions/DR-0020-github-is-reached-through-the-gh-command.md)). It was run against GitHub on December 25, 2026, on [a pull request made for the trial](https://github.com/automation-machine/automa/pull/1): the approval was published as a comment. To imitate an interruption, the last event was then removed from the log and the run was taken up again. It found the comment and did not write another.

| Call | Why |
|---|---|
| `gh api repos/{owner}/{repo}/commits/<commit>/pulls` | Finds the open pull request that holds the candidate's commit. `gh` fills in the repository it runs in |
| `gh api repos/{owner}/{repo}/issues/<number>/comments --paginate` | Looks for a comment that carries the key of the step, before anything is written |
| `gh api --method POST repos/{owner}/{repo}/issues/<number>/comments --input -` | Writes the comment. The text goes in as data on standard input |

The comment starts with a hidden line, `<!-- automa:<key> -->`, followed by the title and the text of the approval: who approved and why, the commits, and the summary of the review.

`github` can be chosen only for the approval of the PR review flow, under `host` in its policy. The other choice there is `local`, a file on the computer that ran the flow. A question takes only `local`: under `questionHost` in the policy of the PR review flow, and under `host` in the policies of the inbox, change and place flows. A candidate and how a run ended take only `local` too, under `candidateHost` and `outcomeHost` in the policies of the change and PR review flows. The adapter refuses every kind but an approval before it asks GitHub anything.

## What is not there yet

- **A limit on cost.** Nothing limits what a task costs. What a harness reports that a task used is recorded with its result ([the format of the log](formats/run-log.md#what-a-task-used)), and `automa runs` shows the sum for a run.
- **Isolation.** The comparison shows that the directory is unchanged. It does not show what the agent did elsewhere on the machine.
- **A person in a worker role.**
