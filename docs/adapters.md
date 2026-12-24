# The harness adapters

An adapter connects the runtime to one agent harness, so that an agent can take a worker role. Automa has two, for Claude Code and for OpenCode. Both were run on December 24, 2026 with the PR review flow, on a candidate with a fault that its own check did not catch, and both reviewers found it.

A flow does not know which harness reviews. Replacing one adapter with the other changes neither the flow, nor the policy, nor the events of the run; only the worker named in the log differs ([DR-0010: Agents are replaceable workers](decisions/DR-0010-agents-are-replaceable-workers.md)).

## What happens when an agent takes a task

```mermaid
flowchart TB
  T["Runtime: writes the files of the candidate's commit to a directory of its own"] --> P["Runtime: writes the task as a prompt, with the changes and the form of the answer"]
  P --> H["Worker: the harness runs its agent in the directory, with tools that only read"]
  H --> C["Runtime: compares the directory with the commit"]
  C -- "a file was changed, added or removed" --> F["Runtime: records task.failed"]
  C -- "unchanged" --> V["Runtime: validates the answer against the event the task named"]
  V -- "not valid" --> F
  V -- "valid" --> R["Runtime: records the result with the worker's name, harness and model"]
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  class T,P,C,F,V,R runtime
  class H worker
```

The steps around the harness are the same for every adapter and live in `src/runtime/workspace.ts`. An adapter only starts its harness and reads its answer.

## What is the same for every harness

- **The prompt.** The objective of the task, its inputs, the changes of the candidate against its base, the JSON Schema of the answer, and the values the answer must repeat.
- **The directory.** The agent reads the committed candidate, not the working tree, and never has the repository itself.
- **The comparison afterwards.** A worker that changed anything in a task that only let it read has failed ([DR-0018: The runtime verifies that a worker only read](decisions/DR-0018-the-runtime-verifies-that-a-worker-only-read.md)).
- **The time limit.** The policy says how long a review may take. When the time is up, the runtime stops the harness and records a failed task.
- **The record.** The log names the worker with its harness and model on the result of every task. The decision request a judge is given does not.

## Claude Code

`src/adapters/claude-code.ts` runs `claude --print` with the prompt on standard input.

| Setting | Why |
|---|---|
| `--tools Read,Grep,Glob` | Only the tools that read exist for the session |
| `--permission-mode dontAsk` | Nothing else is asked for or allowed |
| `--setting-sources ""` and `--strict-mcp-config` | Neither the user's nor the candidate's own configuration is loaded |
| `--no-session-persistence` | The session is not kept |
| `--json-schema` | The answer comes back as data in the form the task asks for |
| `--model`, when one is configured | Otherwise Claude Code chooses, and the log records no model |

## OpenCode

`src/adapters/opencode.ts` runs `opencode run` with the prompt on standard input.

| Setting | Why |
|---|---|
| An agent `automa-read`, defined in an `opencode.json` beside the candidate's directory | The agent is denied everything and then allowed to read, glob and grep. The file is not in the candidate, so the comparison is not disturbed |
| `--standalone` and `--archived` | The run uses a server of its own and stays out of the user's session list |
| `--format json` | The answer is read from the events OpenCode writes |
| `--model provider/model` | The model is always named; `#variant` selects a reasoning effort |

OpenCode has no option for a structured answer. The form is part of the prompt, and the adapter takes the JSON object in the last text of the answer.

## What is not there yet

- **A way to configure it.** Which harness and model takes which role is set in code. `scripts/trial.ts` shows how; there is no configuration file and no command that starts a run.
- **A limit on cost.** Nothing limits what a review costs, and the cost a harness reports is not recorded.
- **Isolation.** The comparison shows that the directory is unchanged. It does not show what the agent did elsewhere on the machine.
- **A worker that writes.** Both adapters refuse a task that lets a worker do more than read.
- **A person in a worker role.**
