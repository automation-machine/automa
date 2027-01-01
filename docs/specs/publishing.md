# Publishing to a host

A maintainer needs to see what a run asks, and whoever proposed something needs to learn what was decided, in the place where each of them reads. A project chooses that place, and nothing may be published twice when a run is interrupted. [The five tasks of a host](../host-tasks.md#a-candidate-is-shown) gives the design.

## Acceptance criteria

### PUBLISH-001: The question of a run is published unchanged before a judge is asked

Given a policy of the inbox, change, PR review or place flow that names a host for its questions, when a judge is to be asked about an item, a plan, the result of a change, a review or a place, then the host holds the question before the run waits for the judge. The publication has the name of the run and the whole decision request, equal in every field to the one the run then waits on and the log records with the answer. The log holds the host, the key and how the host names the publication. When a run asks a judge again, such as about a new plan or a new result, that question is published as one of its own with another key.

### PUBLISH-002: The answer to a proposal is published for each place the decided items came from

Given a policy of the inbox that names a host and a group in which items have references, when a judge takes the group up, drops it or puts it off, then one answer is published for each different reference, before the run ends. It holds the reference, the names of the items that came in with it, the choice, the reason and who decided, and nothing of the other items of the group. Nothing is published for an item without a reference, so a group in which no item has one is decided without an answer being published. The log holds each publication with the reference it answers, its key and how the host names it.

### PUBLISH-003: Each publication is made once for its key, also after an interruption

Given a run that is interrupted while it publishes an approval, a question or the answers to proposals, before or after the host stored any of them, when the run is taken up, then the host holds exactly one publication for each key. What the host already held is recorded as found and is not published again, and what it did not hold is published. Of several answers, each has a key of its own that is the same every time the run is taken up.

### PUBLISH-004: The local host keeps every kind of publication as a file on this computer

Given a policy that names the host `local`, when an approval, a question or an answer to a proposal is published, then the whole publication is in one file of its own in the Git directory of the repository, with its kind and its key, and what the log records leads to that file. The working tree gets no file from it. The reference of an item is kept in the file as it was given and is not looked up or written to.

### PUBLISH-005: No judge is asked while the question could not be published

Given a policy of the inbox, change, PR review or place flow that names a host for its questions and a host that fails when a question is published, when a judge is to be asked, then the run stops with a fault that says what failed and how the run is taken up, and an answer to the run is refused. When the host works again and the run is taken up, the question is published and the run waits for a judge, without a worker or a check being run again.

### PUBLISH-006: A decision counts also when its answer could not be published

Given a judge's answer about a group that is recorded and a host that fails when the answer to a proposal is published, when the command ends, then it reports the fault and does not end with 0, and the inbox already counts the decision. When the run is taken up and the host works, the answer is published and the run ends as the judge chose, without a judge being asked again.

### PUBLISH-007: A policy without a host for its questions publishes none, and runs from before the setting still hold

Given a policy of the inbox, change, PR review or place flow that names no host for its questions, when a run of it asks a judge and is answered, then no question and no answer to a proposal is published, the log holds no event about publishing one, and the run takes the same steps as before the setting. The approval of a PR review is still published to the host its policy names for it. A log of one of these flows from before the setting replays as it did, its decision counts, a run that waited for a judge then can still be answered, and a run that was under way goes on.

### PUBLISH-008: The GitHub host refuses a question and an answer to a proposal

Given the host for GitHub, when it is asked to find or to publish a question or the answer to a proposal, then it fails with a message that names the kind and says that it publishes only approvals, and nothing is asked of GitHub or written there.

### PUBLISH-009: The terminal shows the same whether or not something is published

Given the same work done once under a policy of the inbox, change, PR review or place flow that names a host for its questions and once under one that names none, when no publication fails, then the commands print the same question with its evidence, options and the command that answers, and after the answer the same outcome and the same next commands, and they end with the same exit code. Only the names and times of the runs, the identifiers of commits and contents, and the setting itself where the evidence shows the policy, differ.

### PUBLISH-010: No question is published when the policy answers by itself

Given a policy of the change flow or the PR review flow that names a host for its questions and has a control point in the mode `auto`, when the request lists no risk and has a recommendation, so that the policy takes it, then no question is published for that control point and the log goes on to the answer of the policy without an event about publishing a question. When the request lists a risk, a judge is asked and the question is published as PUBLISH-001 says.

### PUBLISH-011: A policy names only a host that can publish a question, apart from the host of an approval

Given a policy of the change, PR review or place flow that names `github` or an unknown host for its questions, when a run is started, then the policy is not valid and no run goes on under it. Given a policy of the PR review flow that names `github` for the approval and `local` for its questions, when a judge is asked and approves, then the question is kept by the local host only and the approval is published to GitHub only.
