# A worker that writes

A project lets an agent change its code and needs to know that the agent changed only what it was allowed to, and that nothing reaches the repository except through the runtime. [The change flow](../change-flow.md#how-a-worker-writes) describes how the runtime does it.

## Acceptance criteria

### WRITE-001: The worker works in a directory of its own

Given a task that lets a worker write, when the worker runs, then it has a copy of the files of the commit it starts from, outside the repository and without a repository of its own, and the user's working tree, index and checked-out branch are unchanged afterwards.

### WRITE-002: The runtime makes the commit

Given a worker that changed, added and removed files, when it is done, then the runtime commits exactly those changes on the branch of the change, on top of the commit the work started from, and the result names that commit and those files whatever the worker answered. A file that only the machine or the clone ignores is committed, and a file that a `.gitignore` of the project ignores is not, so the same work gives the same commit on every machine.

### WRITE-003: A change to a protected file is refused

Given a task that names files the worker may not change, when the worker changes, adds or removes one of them, then the task fails with the files named and nothing is committed. A file whose name starts with a dot is protected like any other.

### WRITE-004: The logs of runs are always protected

Given any task that lets a worker write, when the worker changes a file under `.automa/runs/`, or puts a file where that directory or `.automa` belongs, then the task fails and nothing is committed. The same holds for those names in other capitals and small letters, which some file systems read as the same.

### WRITE-005: A worker that changes nothing has failed

Given a worker that answers without having changed a file, when it is done, then the task fails and nothing is committed.

### WRITE-006: Unfinished work is discarded

Given a worker that fails, is stopped or is interrupted, when the task is given again, then the new attempt starts from the same commit, and no file or commit of the earlier attempt is part of its result.

### WRITE-007: The directory is removed

Given a task that lets a worker write, when it ends, whether it succeeded or failed, then the directory the worker had is gone.

### WRITE-008: A link out of the files is refused

Given a worker that adds a symbolic link or a repository inside the repository, or changes or removes one that the commit holds, when it is done, then the task fails and nothing is committed. Those that the commit holds and the worker left alone stay in the new commit as they were.

### WRITE-009: The runtime writes only to its own branches

Given a task that names a branch outside `automa/`, when it is given to a worker, then it is refused before the worker runs, and the branch is unchanged.

### WRITE-010: The branch of a change is removed

Given a change that was integrated or given up, when the runtime removes its branch, then the branch is gone, and removing it again is not an error.
