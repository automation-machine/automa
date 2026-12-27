# The change flow

A project wants a change made by agents and needs to know that it was agreed before it was built, that the result was held against what was agreed, and that nothing was integrated that nobody accepted. [The change flow](../change-flow.md) gives the design, and [the generated page](../flows/change.md) shows every step.

## Acceptance criteria

### CHANGE-001: A change goes from a request to an integrated result

Given a request, a plan a judge approved, work that passes the checks and a review without faults, when the result is accepted, then the base branch holds the approved criteria in its specs and the work, the branch of the change is gone, and nothing is pushed. The files follow in the working tree that has the base checked out, whichever of the repository's working trees that is, and a user who is on another branch keeps their files as they are. Whoever has the branch of the change checked out when it is removed keeps the files and the commit.

### CHANGE-002: No work is handed out before the plan is approved

Given a run that waits for the plan to be approved, when anything but the judge's answer arrives, then it is refused, no worker has been given the work, and no branch exists.

### CHANGE-003: A judge is given the whole basis for the plan

Given a plan that holds, when a judge is asked to approve it, then the request holds the request for the change, the plan with every criterion and alternative, the goal it serves with its title and text, the text of the vision and of the strategy, and each criterion and decision record it refers to with its title and text. The planner is given the texts of the vision, the strategy and the goals. The implementer and the reviewer are given the goal and what the plan refers to written out, and so is the judge who accepts the result.

### CHANGE-004: A plan that names what the project does not have goes back

Given a plan that names a goal, an acceptance criterion or a decision record the project does not have, when it is checked, then the planner is given what is wrong and no judge is asked. A plan that still does not hold when the attempts of the policy are used ends the run as stopped. A goal is named by its file among the goals, as the planner was given it, whatever letters the name has and whether or not it lies in a directory of its own.

### CHANGE-005: A plan that breaks the rules for acceptance IDs goes back

Given a plan whose acceptance ID is taken, is not above the earlier numbers, or has a prefix that does not belong to its spec, when it is checked, then it goes back like any plan that does not hold. The rules are checked also when a spec the base already had cannot be read. So does a plan whose criterion would not be read from the spec as the plan states it, or whose text would add a criterion or a section the plan does not list.

### CHANGE-006: A project without a vision and goals can use the flow

Given a project without goals, when a judge is asked to approve a plan, then the request says that there was nothing to hold the plan against, and the flow runs as usual. In a project that has goals, a plan that names none is listed as a risk.

### CHANGE-007: An approval is for one plan

Given a judge who asked for another plan, when the new plan is proposed, then the judge is asked again, an answer to the request for the earlier plan is refused, and the planner has its attempts again.

### CHANGE-008: Only the runtime writes a spec

Given an approved plan, when the work starts, then the runtime has written the new criteria into the specs on the branch of the change. A worker that changes a spec has failed its task, is told why, and nothing of that attempt is committed.

### CHANGE-009: The setup changes only when the plan says so, and a person then accepts

Given a plan that does not say that it alters the setup, when a worker changes a policy, the file of the workers or a file the policy names as setup, then the task has failed. Given a plan that says so, when the result is to be accepted, then a person is asked, whatever the mode and the judges of the policy are.

### CHANGE-010: Every new criterion has a test that names it

Given work in which a new criterion is named by no test, when the runtime verifies it, then the work goes back to the implementer with the criteria that lack a test, the next round goes on from the work that was done, and no reviewer is asked meanwhile. What the tests and the specs of the base already had wrong is not held against the change.

### CHANGE-011: A failing check sends the work back, and the limit stops the run

Given work on which a required check fails, when rounds are left, then the implementer gets the output of the check. When the rounds of the policy are used, the run ends as stopped, the base is unchanged and the branch of the change is removed. A run that stops says why in its last event, and the command prints it.

### CHANGE-012: The workers correct faults between themselves, up to the limit

Given a review that reports faults, when rounds are left, then the implementer gets the faults and the judge is not asked. When the rounds are used and faults remain, a judge is asked, with the faults as a risk, and the policy does not accept on its own. A planner or an implementer that fails its task is told again what it was asked to correct, with why the attempt failed. A reviewer is asked again as before, because a review has nothing to correct.

### CHANGE-013: A change to the documents that frame the work asks a person

Given work that changes the vision, a goal, the strategy or a decision record, when the result is to be accepted, then a person is asked, whatever the mode of the policy is.

### CHANGE-014: A base that moved voids the acceptance

Given an accepted result whose base branch has new commits, when the runtime integrates, then it brings the change up to date, the verification, the checks and the review run again on the new candidate, and a judge accepts that candidate before it is integrated. The workers have their rounds again for it.

### CHANGE-015: A change that cannot be brought up to date is refused

Given an accepted result and a base that changed the same lines, such as another change that took the same acceptance ID, when the runtime integrates, then the run ends as stopped, the base is unchanged and the branch of the change is removed.

### CHANGE-016: The user's uncommitted work is left as it is

Given an accepted result and uncommitted work of the user in a file the change touches, when the runtime integrates, then nothing is changed and the run stays where it is. When the work is out of the way and the run is taken up, the change is integrated.

### CHANGE-017: A run ends cleanly

Given a rejected plan, when the run ends, then nothing in the repository is changed. Given a run that was interrupted after the base was moved and before that was recorded, when it is taken up, then it ends as integrated without integrating twice, also when the base has gone on since.

### CHANGE-018: A run does not go on under a policy the base no longer has

Given an accepted result and a base on which the policy of the flow changed meanwhile, when the runtime integrates, then the run ends as stopped with the reason, the base is unchanged and the branch of the change is removed. The same holds when the base no longer has a policy that can be read.

### CHANGE-019: The integration check verifies the log of a change

Given the log of a change in the candidate, when the integration check runs, then what the log says about the policy, the commits, the files, the content, and the tests, the test basis, the setup and the framing documents that the candidate changes is compared with the repository, and a log that says otherwise, or that names another base than its run recorded, does not let the candidate be integrated. The check names the base as it was before the change, and a change that altered the policy and was accepted by a person passes it.

### CHANGE-020: A change that can weaken the checks asks a person

Given work that alters or removes a test the base already had, or a file the policy names as test basis, when the result is to be accepted, then it is listed as a risk and a person is asked, whatever the mode of the policy is. A test that the work adds is not a risk.

### CHANGE-021: What the work is measured by stays with a person

Given a policy that lets an agent judge, when a request lists a change to the setup, to the tests the base had or the test basis, or to the vision, a goal, the strategy or a decision record, then only a person may answer it, and an answer from an agent is refused. Any other risk, such as a plan that names no goal or a fault the workers did not correct, is answered by the judges the policy names.

### CHANGE-022: A worker that reviews its own work is a risk

Given a project whose implementer and reviewer are the same worker, by name, harness and model, whatever effort each reasons with, when the result is to be accepted, then the request lists it as a risk without naming the worker, and the policy does not accept on its own.

