# Decisions

Each record holds one choice that matters for Automa, with its reasons.

## How records are named

A record has an identifier of the form `DR-0001`: the type prefix `DR` for decision record and a four-digit number, given in the order the records are written. The file is named after the identifier and the title, such as `DR-0001-a-runtime-in-code-controls-every-flow.md`. Text refers to a record by identifier and title, for example "DR-0001: A runtime in code controls every flow". A file name and a number never change once the record is merged.

## What a record holds

A record holds a choice and what makes it understandable later: the problem, the options that were considered, what was chosen and why, and what follows from it. It does not hold the design. A format, a schema, a list of fields or a description of how the code works lives in its own document under `docs/`, and the record links to it. The test: if a detail can change while the choice stands, it does not belong in the record.

## Status

A record is `proposed` until an Automa maintainer accepts it, and its front matter carries the status. An accepted record is changed by a dated amendment or superseded by a new record; it is not rewritten.

While Automa is in draft, before its first release, any record may be edited directly, including an accepted one. Git keeps the earlier text.

Records DR-0001 to DR-0006 were agreed when this repository was started. Records DR-0007 to DR-0011 carry choices over from the predecessor, rewritten for a runtime that holds the control. DR-0007 to DR-0010 were accepted when the PR review trial closed, and each names the parts the trial did not prove.

| Record | Status |
|---|---|
| [DR-0001: A runtime in code controls every flow](DR-0001-a-runtime-in-code-controls-every-flow.md) | accepted |
| [DR-0002: Automa owns changes and specs, without a change engine](DR-0002-automa-owns-changes-and-specs-without-a-change-engine.md) | accepted |
| [DR-0003: Flows are the backbone](DR-0003-flows-are-the-backbone.md) | accepted |
| [DR-0004: Build a thin kernel on XState](DR-0004-build-a-thin-kernel-on-xstate.md) | accepted |
| [DR-0005: Native TypeScript on Node](DR-0005-native-typescript-on-node.md) | accepted |
| [DR-0006: Start from scratch and cover what Cliewen does](DR-0006-start-from-scratch-and-cover-cliewen.md) | accepted |
| [DR-0007: A judge decides from a decision request](DR-0007-a-judge-decides-from-a-decision-request.md) | accepted |
| [DR-0008: Evidence is bound to what it was produced from](DR-0008-evidence-is-bound-to-what-it-was-produced-from.md) | accepted |
| [DR-0009: A refusal is enforced where work is integrated](DR-0009-a-refusal-is-enforced-where-work-is-integrated.md) | accepted |
| [DR-0010: Agents are replaceable workers](DR-0010-agents-are-replaceable-workers.md) | accepted |
| [DR-0011: Durable documentation in known places](DR-0011-durable-documentation-in-known-places.md) | accepted |
| [DR-0012: A run's log is a file of JSON lines](DR-0012-a-runs-log-is-a-file-of-json-lines.md) | accepted |
| [DR-0013: The kernel validates events through Standard Schema](DR-0013-the-kernel-validates-events-through-standard-schema.md) | accepted |
| [DR-0014: Automa's own flows define their events with Zod](DR-0014-automas-own-flows-define-their-events-with-zod.md) | accepted |
| [DR-0015: A policy is a JSON file read from the base](DR-0015-a-policy-is-a-json-file-read-from-the-base.md) | accepted |
| [DR-0016: An action outside the repository has a key the host is asked for](DR-0016-an-action-outside-the-repository-has-a-key-the-host-is-asked-for.md) | accepted |
| [DR-0017: A run's log is kept on the branch it is about](DR-0017-a-runs-log-is-kept-on-the-branch-it-is-about.md) | accepted |
| [DR-0018: The runtime verifies that a worker only read](DR-0018-the-runtime-verifies-that-a-worker-only-read.md) | accepted |
| [DR-0019: A project's workers are named in a file in the repository](DR-0019-a-projects-workers-are-named-in-a-file-in-the-repository.md) | accepted |
| [DR-0020: GitHub is reached through the gh command](DR-0020-github-is-reached-through-the-gh-command.md) | accepted |
| [DR-0021: A check is a command line in a checkout of the candidate](DR-0021-a-check-is-a-command-line-in-a-checkout-of-the-candidate.md) | accepted |
| [DR-0022: The change flow asks a person for the plan](DR-0022-the-change-flow-asks-a-person-for-the-plan.md) | accepted |
| [DR-0023: A spec is a Markdown file with lasting acceptance IDs](DR-0023-a-spec-is-a-markdown-file-with-lasting-acceptance-ids.md) | accepted |
| [DR-0024: A worker that writes has files and no repository](DR-0024-a-worker-that-writes-has-files-and-no-repository.md) | accepted |
| [DR-0025: A judge decides each suggestion in a flow](DR-0025-a-judge-decides-each-suggestion-in-a-flow.md) | accepted |
| [DR-0026: A flow declares what a project can configure](DR-0026-a-flow-declares-what-a-project-can-configure.md) | accepted |
| [DR-0027: The runtime reads the report of the tests](DR-0027-the-runtime-reads-the-report-of-the-tests.md) | accepted |
| [DR-0028: Controlled faults show that a new test can fail](DR-0028-controlled-faults-show-that-a-new-test-can-fail.md) | accepted |
| [DR-0029: A test is held to the code it is about](DR-0029-a-test-is-held-to-the-code-it-is-about.md) | accepted |
| [DR-0030: The tests of a changed criterion are followed](DR-0030-the-tests-of-a-changed-criterion-are-followed.md) | accepted |
| [DR-0031: Everything that waits for a decision is in one inbox](DR-0031-everything-that-waits-for-a-decision-is-in-one-inbox.md) | accepted |
| [DR-0032: A judge decides the order of the work and the runtime computes what comes next](DR-0032-a-judge-decides-the-order-of-the-work.md) | accepted |
| [DR-0033: A project chooses who does each of the five tasks of a host](DR-0033-github-is-the-first-host-that-carries-a-whole-flow.md) | proposed |
| [DR-0034: Only a run changes the code, and everyone else proposes or decides](DR-0034-only-a-run-changes-the-code.md) | proposed |
| [DR-0035: A policy names what a check may see](DR-0035-a-policy-names-what-a-check-may-see.md) | proposed |
