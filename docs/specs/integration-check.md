# The integration check

A project that lets a provider refuse what no run accepted needs to know which flow a log is held to, so that a change to a flow can be integrated and a candidate cannot choose the rules it is judged by. [The integration check](../integration-check.md) describes the command and who runs it.

## Acceptance criteria

### INTEGRATION-001: A change that gives its flow a new version passes the check of the Automa of the base

Given a candidate that changes the definition of a flow and gives it a new version, and the log of a run that followed the version of the base and accepted exactly this candidate, when the integration check is run with the Automa of the base, then the candidate may be integrated and the command exits with 0.

### INTEGRATION-002: A flow that the candidate changed without a new version does not count

Given a candidate that changes the definition of a flow and keeps its version, and a log that the changed flow allows and the flow of the base does not, when the integration check is run with the Automa of the base, then the log is refused at the first event the flow of the base does not allow, and the candidate may not be integrated.

### INTEGRATION-003: A log of another version is refused, and the check says which Automa has to run it

Given a log that follows another version of its flow than the Automa that runs the check has, whether that is the version of the base, of the candidate or of neither, when the integration check runs, then the log does not let the candidate be integrated. When no run was accepted for the candidate and the base does not hold that log, the check also says which version the run followed, which version this Automa has, and that the check has to be run with the Automa of the base. It does not say so for a log the base already holds, or when another run was accepted for the candidate.
