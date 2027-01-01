# A judge's answer

Whoever relies on a decision needs to know how the person who gave it was recognized, and a project needs to be able to require more than a name that anybody can type. [The five tasks of a host](../host-tasks.md#a-decision-is-given) gives the design.

## Acceptance criteria

### ANSWER-001: An answer given with the command is recorded as declared

Given a run that waits for a judge, when a person answers with `automa answer`, then the log holds with the name that it is declared, and whether it came from Git, was given with `--by`, or was missing in both. The command says that the name is declared and not verified. Nothing that is given to the command makes it record a verified person.

### ANSWER-002: A verified person is recorded with who verified them, their right and where the answer is

Given code around the runtime that has verified a person, when it hands over that person's answer, then the log holds that the person was verified, by whom, the right they had there, and where the answer is. An answer that says verified and lacks one of these is refused, and so is an answer of an agent or a policy that says how a person was recognized. Nothing is recorded for a refused answer.

### ANSWER-003: A control point that requires a verified person refuses a declared answer

Given a policy that requires a verified person at a control point, which can be the approval of a plan, the acceptance of a change, the approval of a PR review, the decision of an item or the decision of a place, when a person's declared answer arrives there, then it is refused with the reason, nothing is recorded, the run still waits, and the command does not end with 0. An answer of a verified person is accepted there. A control point of the same policy that does not require it still takes a declared answer.

### ANSWER-004: The requirement does not change what an agent or the policy may decide

Given a control point that requires a verified person, when an agent answers where the policy names agents as judges, or the policy takes the recommendation in the mode `auto` of a request that lists no risk, then the answer is accepted or refused exactly as it would be without the requirement.

### ANSWER-005: A request says when it takes only a verified person

Given a run that waits at a control point that requires a verified person, when its request is printed, then it says that a person has to be verified and that `automa answer` cannot give such an answer, and it does not show the command that answers. The recorded request holds the requirement.

### ANSWER-006: A log with a declared answer where a verified person is required does not count

Given a log in which a person's answer is declared, or does not say how the person was recognized, at a control point whose recorded policy requires a verified person, when the log is replayed or the integration check reads it, then it is refused at that answer, and it does not let a candidate be integrated.

### ANSWER-007: Policies and logs from before the record still hold

Given a policy that does not say how a person has to be recognized, when a run follows it, then a declared answer is enough and the decision request has no new field. A log of the same version of its flow from before the record replays as it did, its answers by persons count as declared, and a run that waited then can still be answered.
