# The integration check

A project that lets a provider refuse what no run accepted needs to know which flow a log is held to, so that a change to a flow can be integrated and a candidate cannot choose the rules it is judged by. [The integration check](../integration-check.md) describes the command and who runs it.

## Acceptance criteria

### INTEGRATION-001: A change that gives its flow a new version passes the check of the Automa of the base

Given a candidate that changes the definition of a flow and gives it a new version, and the log of a run that followed the version of the base and accepted exactly this candidate, when the integration check is run with the Automa of the base, then the candidate may be integrated and the command exits with 0.

### INTEGRATION-002: A flow that the candidate changed without a new version does not count

Given a candidate that changes the definition of a flow and keeps its version, and a log that the changed flow allows and the flow of the base does not, when the integration check is run with the Automa of the base, then the log is refused at the first event the flow of the base does not allow, and the candidate may not be integrated.

### INTEGRATION-003: A log of another version is refused, and the check says which Automa has to run it

Given a log that follows another version of its flow than the Automa that runs the check has, whether that is the version of the base, of the candidate or of neither, when the integration check runs, then the log does not let the candidate be integrated. When no run was accepted for the candidate and the base does not hold that log, the check also says which version the run followed, which version this Automa has, and that the check has to be run with the Automa of the base. It does not say so for a log the base already holds, or when another run was accepted for the candidate.

### INTEGRATION-004: Each change in a push is checked against the base it had

Given a push that brings the logs of one or more runs, each committed before the next change, when the push is checked, then each such run is checked by itself: the candidate is the pushed commit that holds the log and has the content the run recorded, and the base is the one the run recorded when that is a pushed commit, and otherwise the commit the push started from. A change whose log holds is reported as accepted, with its run.

### INTEGRATION-005: The check of a push runs no Automa that came in with work no run accepted

Given a change in a push whose base is an earlier commit of the same push, when the push is checked, then the Automa of that base makes the check. When the source and the dependencies of Automa are the same there as where the push started, the Automa of the start counts as that one. When they differ, the Automa of that base is run only if every pushed commit up to it that changes more than logs was found accepted. Otherwise it is not run, the change is reported as not checked with the reason, and this alone does not fail the check of the push.

### INTEGRATION-006: Pushed work that no run accepted is reported and does not fail

Given a push with a commit that changes more than logs and does not lie between the base and the candidate of a run found accepted, when the push is checked, then the commit is named as accepted by no run, also when a later change in the same push was accepted. The report says that not everything was accepted, and this alone does not fail the check of the push. That includes a commit whose run has not ended or ended as something else than accepted, and one whose log no pushed commit holds beside the content the run recorded.

### INTEGRATION-007: A refused log fails the check of a push

Given a push that brings a log, and a pushed commit that holds it beside the content the run recorded, when the integration check refuses that log for another reason than that the run has not ended or ended as something else than accepted, then the check of the push fails and names the log and the reason. It also fails when the push brings a file into the directory of the logs that is not a log or cannot be read as one. The other changes of the push are still checked and reported.

### INTEGRATION-008: A push that cannot be compared with its start fails

Given a push whose start names no commit in the repository, or a commit that the pushed commit does not descend from, when the push is checked, then the check fails and says why, and it reports no change as accepted.

### INTEGRATION-009: Automa's own CI checks a push to main from a checkout of its start

Given the workflows of Automa's own repository, when commits are pushed to main, then a job checks the push from a checkout of the commit the push started from, with the full history and the dependencies that commit names. The job does not check out, install or test the commit that was pushed, its token can only read the contents of the repository and is not kept in the checkout, and it uses no secret and no cache.
