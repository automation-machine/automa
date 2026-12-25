# Specs

A person approves what a system shall do, an agent builds it, and a test shows it. They need to mean the same behavior by the same name, also years later. [The format of a spec](../formats/spec.md) describes the file.

## Acceptance criteria

### SPEC-001: A spec that follows the format is read

Given a spec in the documented format, when it is read, then its title, its purpose and each criterion with its ID, title and behavior are found.

### SPEC-002: A spec that breaks the format is refused with the place

Given a spec with a missing part or a heading that is not a criterion, when it is read, then every problem is reported with the file, and with the line where there is one.

### SPEC-003: An acceptance ID means one criterion

Given the specs of a project, when two criteria have the same ID or two specs use the same prefix, then it is reported.

### SPEC-004: An acceptance ID is never removed or reused

Given a change to the specs, when it removes an ID, takes a retired one into use again or gives a new criterion a number that is not above the earlier ones, then it is reported.

### SPEC-005: A criterion without a test is found

Given a criterion in use, when no test names its ID, then it is reported.

### SPEC-006: A test for a criterion that does not hold is found

Given a test that names an ID with the prefix of a spec, when the criterion is retired or does not exist, then it is reported.
