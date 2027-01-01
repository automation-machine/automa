---
status: accepted
---
# DR-0021: A check is a command line in a checkout of the candidate

Accepted by an Automa maintainer on December 25, 2026 ("DR-0021 er accepteret"), after the flow had run `npm ci` and `npm run check` on Automa itself. It was written when the PR review flow was first set up for Automa.

## Context

The runtime runs the required checks on the candidate as it is committed ([DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md)). In the first trial a check was a program with a list of arguments, started in a plain copy of the candidate's files. Automa's own checks could not run that way: `npm` is a script on Windows and cannot be started as a program, a test that asks Git which files exist failed because the copy had no Git directory, and no dependencies were installed in the copy.

## Considered options

- **Keep a program with arguments, and translate the commands that are scripts on Windows.** Automa would have to quote arguments for the Windows shell itself, which is easy to get wrong.
- **Keep a plain copy and require that checks need no Git.** Many projects have a check that reads the history or the list of files.
- **A command line that the shell runs, in a Git checkout.** Chosen.

## Decision

**A check is a command line**, written as it would be typed in the root of the repository. The shell of the computer runs it, as it runs a script in `package.json`.

**The checks run in a checkout of the candidate's commit that the runtime makes for them**, with the history. The runtime does not touch the working tree or the index of the repository, and it removes the checkout afterwards.

**The checks run in the order the policy gives.** A project installs its dependencies with the first check. A check after one that failed is not run, and a check that was not run has not passed.

**A check that runs out of time is stopped with everything it started.**

[How the kernel runs a flow](../kernel.md#checks-and-evidence) describes what is recorded.

## Consequences

- A policy can use any command a developer would type, including `npm` on Windows.
- The same command line can behave differently under `sh` and under `cmd`. A project developed on both has to use what both understand, as in its `package.json` scripts.
- The command line comes from the policy of the base, which is trusted. Nothing from a worker or a candidate is put into it.
- A check can reach the repository through its checkout, since the two share their Git objects. The checks are still not isolated, and the evidence says so.
- A check is not given the whole environment of the runtime, only the common variables and those the policy names ([DR-0035: A policy names what a check may see](DR-0035-a-policy-names-what-a-check-may-see.md)).
- Dependencies are installed again for every run, which takes time.
