---
status: accepted
---
# DR-0024: A worker that writes has files and no repository

Accepted by an Automa maintainer on December 26, 2026 (the maintainer answered "enig", agreed, to each of the four points below), when the mechanism had passed its hard cases with a simulated agent. A real agent writes through it in a later step of [the change flow](../change-flow.md#order-of-the-work), and this record is amended if that shows something else.

## Context

A reviewer only reads, and the runtime verifies it ([DR-0018: The runtime verifies that a worker only read](DR-0018-the-runtime-verifies-that-a-worker-only-read.md)). The change flow needs an agent that changes code. In the predecessor the agent worked in the user's checkout with every permission the user had, and the rules were instructions to the agent. Other tools let the agent run commands and put it in a container, a virtual machine or a sandbox of the operating system. Automa cannot require a container on every machine, and an agent that runs commands without one can reach everything the user can.

## Considered options

- **The agent reads and changes files, and the runtime runs the checks.** Chosen. The agent cannot start a program, and the result can take more rounds because the agent sees a failing test only when the runtime reports it.
- **The agent also runs commands.** It tests as it works and finishes sooner. Without isolation it can delete files, read keys and push, and the runtime sees only what ends in the change.
- **The agent runs commands in a container.** It tests as it works and cannot reach the rest of the machine. It needs a container runtime wherever Automa is used.

## Decision

**The runtime sets up where an agent works.** A worker that writes gets a copy of the files in a directory the runtime made, with tools that read and change files and nothing else. It has no repository and runs no commands.

**The runtime makes the commit.** It reads what the worker changed, refuses a change to a file the task protects, and commits the rest on a branch under `automa/`. The runtime makes that branch, and removes it when the change is integrated or given up.

**A change to the setup always asks a person.** A change may alter a flow, a policy or the workers only when its approved plan says so, and a person accepts the result, also when the policy is `auto`.

**A container is recommended as an added safeguard and is not required.** When Automa can run a worker or the checks in one, an agent may run commands there.

**The runtime removes what the worker names.** Amended on December 30, 2026, approved with the plan of the change that built it. The worker still has only tools that read and change files, so it can empty a file and not remove it. Its answer lists the files to be removed, and the runtime removes them under the same rules as any other change ([removing and moving files](../change-flow.md#removing-and-moving-files)).

[A worker that writes](../specs/writing-worker.md) states the behavior.

## Consequences

- An agent cannot commit, push or change a file outside its directory through the tools it is given, and what it does to its directory reaches the repository only through the runtime's verification.
- Correcting a failing test takes a round through the runtime. The logs show how many rounds a change takes, which tells whether commands in a container are worth building.
- The restriction to file tools rests on each harness. The runtime verifies the directory, and does not see what an agent did elsewhere if a harness let it.
- The checks run code the agent wrote, on the user's machine and without isolation. A container closes that as well.
- A project cannot let a policy accept a loosening of the policy itself.
