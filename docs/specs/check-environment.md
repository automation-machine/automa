# The environment of the checks

Whoever runs Automa where a key or a token is in the environment needs to know that the runtime does not hand it to the code of a candidate, and a project needs to say which variables its checks use. [The five tasks of a host](../host-tasks.md#the-work-is-run) gives the design.

## Acceptance criteria

### ENVIRONMENT-001: A command on a candidate is given only the common variables and those the policy names

Given a runtime whose environment holds common variables (ENVIRONMENT-002), variables the policy of the flow names and others, when the runtime runs a command of the policy on the code of a candidate, whether a check of the PR review flow, a check of the change flow, or the command that prepares the checkout or the one that runs a test for the controlled faults, then the command is given the common variables and the named ones with the values the runtime has, and none of the others. The commands of the controlled faults are also given the variables the runtime sets for them, and such a variable has the value the runtime sets also when it is common or named.

### ENVIRONMENT-002: The common variables are one fixed list

Given any project and any operating system, when the runtime decides which variables are common, then they are exactly these: PATH, HOME, USER, LOGNAME, SHELL, TZ, LANG, LANGUAGE, every name that begins with LC_, TMPDIR, TEMP, TMP, PATHEXT, SYSTEMROOT, SYSTEMDRIVE, WINDIR, COMSPEC, OS, USERPROFILE, HOMEDRIVE, HOMEPATH, USERNAME, USERDOMAIN, LOGONSERVER, APPDATA, LOCALAPPDATA, PROGRAMDATA, ALLUSERSPROFILE, PROGRAMFILES, PROGRAMFILES(X86), PROGRAMW6432, COMMONPROGRAMFILES, COMMONPROGRAMFILES(X86), COMMONPROGRAMW6432, PROCESSOR_ARCHITECTURE and NUMBER_OF_PROCESSORS. On Windows a name, common or named by the policy, matches whatever its case is, and on other systems only as it is written.

### ENVIRONMENT-003: A policy names variables without their values, or leaves the setting out

Given a policy of the PR review flow or of the change flow, when a run is started, then the policy is valid without the setting for the environment, which then names nothing, and with a list of names. A policy in which a name is empty or holds an equals sign or a zero character is not valid, so a value cannot be written into it beside a name, and no run goes on under it.

### ENVIRONMENT-004: A named variable that the runtime does not have is left out

Given a policy that names a variable the environment of the runtime does not hold, when a command is run on the code of a candidate, then it is run without that variable, which is not set to an empty text, and its absence is no fault of the run by itself. Whether the check passes follows from the command as always.
