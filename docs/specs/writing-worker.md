# A worker that writes

A project lets an agent change its code and needs to know that the agent changed only what it was allowed to, and that nothing reaches the repository except through the runtime. [The change flow](../change-flow.md#how-a-worker-writes) describes how the runtime does it.

## Acceptance criteria

### WRITE-001: The worker works in a directory of its own

Given a task that lets a worker write, when the worker runs, then it has a copy of the files of the commit it starts from, with the unfinished work of an earlier attempt where WRITE-011 gives it back, outside the repository and without a repository of its own, and the user's working tree, index and checked-out branch are unchanged afterwards.

### WRITE-002: The runtime makes the commit

Given a worker that changed, added and removed files, when it is done, then the runtime commits exactly those changes on the branch of the change, on top of the commit the work started from, and the result names that commit and those files whatever the worker answered. A file that only the machine or the clone ignores is committed, and a file that a `.gitignore` of the project ignores is not, so the same work gives the same commit on every machine.

### WRITE-003: A change to a protected file is refused

Given a task that names files the worker may not change, when the worker changes, adds or removes one of them, then the task fails with the files named and nothing is committed. A file whose name starts with a dot is protected like any other.

### WRITE-004: The logs of runs are always protected

Given any task that lets a worker write, when the worker changes a file under `.automa/runs/`, or puts a file where that directory or `.automa` belongs, then the task fails and nothing is committed. The same holds for those names in other capitals and small letters, which some file systems read as the same.

### WRITE-005: Work without a change has failed

Given a worker that is done, when its files do not differ from the commit the work started from, then the task fails and nothing is committed. A worker that continues unfinished work and finds nothing left to change has not failed, because the changes of the earlier attempt count.

### WRITE-006: Failed work is discarded

Given a worker that fails for another reason than an interruption or running out of its time, such as an error of its harness, an answer that is not valid or a result that is refused, when the task is given again, then the new attempt starts from the files of the same commit, and no file of the failed attempt is part of its result. A commit of an earlier attempt that was never recorded is not part of the new result, however that attempt ended.

### WRITE-007: The directory is removed when it is no longer needed

Given a task that lets a worker write, when it ends, whether it succeeded or failed for another reason than running out of its time, then the directory the worker had is gone. The directory of an attempt that was interrupted or ran out of its time is gone when a later attempt at the task has ended in that way.

### WRITE-008: A link out of the files is refused

Given a worker that adds a symbolic link or a repository inside the repository, or changes or removes one that the commit holds, when it is done, then the task fails and nothing is committed. Those that the commit holds and the worker left alone stay in the new commit as they were.

### WRITE-009: The runtime writes only to its own branches

Given a task that names a branch outside `automa/`, when it is given to a worker, then it is refused before the worker runs, and the branch is unchanged.

### WRITE-010: The branch of a change is removed

Given a change that was integrated or given up, when the runtime removes its branch, then the branch is gone, and removing it again is not an error.

### WRITE-011: Interrupted work is continued

Given a worker that was interrupted because the process or the computer that ran it stopped, or that ran out of its time, when the same run gives the task again, on being taken up or in its next round, then the worker's directory holds the files as the earlier attempt left them: changed, added and removed. When the worker is done, the runtime makes one commit on top of the commit the work started from, with the changes of both attempts. The same holds when the work is interrupted more than once.

### WRITE-012: The worker is told that it continues its own work

Given a worker that is given unfinished work, when it gets its task, then the task says that the files hold its own unfinished work from an earlier attempt, that it shall go on from there, and that a file may have been left half written. A worker that starts from the files of the commit alone is not told so.

### WRITE-013: Unfinished work is held against the rules before it is given back

Given unfinished work in which a file the worker may not change was changed, added or removed, or a link or a repository inside the repository was added, changed or removed, when the work is given back, then each of these is as the commit has it, the other changes are kept, and the worker is told which paths were left out. Nothing outside the directory is read or changed through a link in the unfinished work.

### WRITE-014: Unfinished work is not on the branch of the change

Given a worker that was interrupted or ran out of its time before it was done, when the branch of the change is read before a later attempt has finished, then it points to the commit the work started from, and no commit on it holds the unfinished changes.

### WRITE-015: What was kept is removed when the run ends

Given a run for which the runtime kept unfinished work, when the run ends as integrated, rejected or stopped, then nothing the runtime kept for that run is left on the computer, also when the run was interrupted while it was being removed and was then taken up. What was kept for another run is left as it is.

### WRITE-016: Work that cannot be continued starts again from the commit

Given unfinished work that is gone, cannot be read, belongs to another start commit, or was interrupted before the runtime had written out all files of the commit, when the task is given again, then the worker starts from the files of the commit, and the run goes on without a fault. A file the runtime had not yet written out is never taken as one the worker removed.

### WRITE-017: An earlier attempt cannot write into the one that continues it

Given an agent process of an earlier attempt that still runs when the task is given again, when it changes files in the directory it was given after the runtime has handed the unfinished work over, then the files and the result of the new attempt do not hold those changes, because the new attempt has a directory of its own. The runtime does not look for such a process and does not stop it. What it writes while the runtime copies from its directory can reach the new attempt, and is held against the rules like the rest of the unfinished work (WRITE-013).
