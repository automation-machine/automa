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

Given an approved plan, when the work starts, then the runtime has written the criteria the plan adds into the specs on the branch of the change, together with what the plan rewords and retires there (CHANGE-055). A worker that changes a spec has failed its task, is told why, and nothing of that attempt is committed.

### CHANGE-009: The setup changes only when the plan says so, and a person then accepts

Given a plan that does not say that it alters the setup, when a worker changes, adds or removes a policy, the file of the workers or a file the policy names as setup, then the task has failed. Given a plan that says so, when the result is to be accepted, then a person is asked, whatever the mode and the judges of the policy are, and a removed file of the setup is listed in the risk as a changed one is.

### CHANGE-010: Every new criterion has a test that names it

Given work in which a new criterion is named by no test, when the runtime verifies it, then the work goes back to the implementer with the criteria that lack a test, the next round goes on from the work that was done, and no reviewer is asked meanwhile. What the tests and the specs of the base already had wrong is not held against the change.

### CHANGE-011: A failing check sends the work back, and the limit stops the run

Given work on which a required check fails, when failed rounds are left, then the implementer gets the output of the check. When the failed rounds of the policy are used, the run ends as stopped, the base is unchanged and the branch of the change is removed. A run that stops says why in its last event, and the command prints it.

### CHANGE-012: The workers correct faults between themselves, up to the limit

Given a review that reports faults of which at least one is not repeated (CHANGE-063), when rounds with faults are left, then the implementer gets the faults that are not repeated and the judge is not asked. When those rounds are used and faults remain, a judge is asked, with the faults as a risk, and the policy does not accept on its own. A planner or an implementer that fails its task is told again what it was asked to correct, with why the attempt failed. A reviewer whose answer is not valid is asked again with what was wrong with that answer, whatever the kind of the review and whether it is of the whole change or of a correction. This includes an answer in which a finding or a suggestion names an item that the task did not list, and the reviewer is then told which name was wrong.

### CHANGE-013: A change to the documents that frame the work asks a person

Given work that changes, adds or removes the vision, a goal, the milestones, the strategy or a decision record, when the result is to be accepted, then a person is asked, whatever the mode of the policy is.

### CHANGE-014: A base that moved brings the change up to date

Given an accepted result whose base branch has new commits, when the runtime integrates, then it does not integrate the candidate that was accepted. It brings the change up to date with the base, and the workers have their rounds again for the updated candidate. CHANGE-046 to CHANGE-052 state what runs again on that candidate and when a judge is asked again.

### CHANGE-015: A change that cannot be brought up to date is refused

Given an accepted result and a base that changed the same lines, such as another change that took the same acceptance ID, when the runtime integrates, then the run ends as stopped, the base is unchanged and the branch of the change is removed.

### CHANGE-016: The user's uncommitted work is left as it is

Given an accepted result and uncommitted work of the user in a file the change touches, when the runtime integrates, then nothing is changed and the run stays where it is. When the work is out of the way and the run is taken up, the change is integrated.

### CHANGE-017: A run ends cleanly

Given a rejected plan, when the run ends, then nothing in the repository is changed. Given a run that was interrupted after the base was moved and before that was recorded, when it is taken up, then it ends as integrated without integrating twice, also when the base has gone on since.

### CHANGE-018: A run does not go on under a policy the base no longer has

Given an accepted result and a base on which the policy of the flow changed meanwhile, when the runtime integrates, then the run ends as stopped with the reason, the base is unchanged and the branch of the change is removed. The same holds when the base no longer has a policy that can be read.

### CHANGE-019: The integration check verifies the log of a change

Given the log of a change in the candidate, when the integration check runs, then what the log says about the policy, the commits, the files, which of them are removed, the content, and the tests, the test basis, the setup and the framing documents that the candidate changes or removes is compared with the repository, and a log that says otherwise, or that names another base than its run recorded, does not let the candidate be integrated. The check names the base as it was before the change, and a change that altered the policy and was accepted by a person passes it.

### CHANGE-020: A change that can weaken the checks asks a person

Given work that alters or removes a test the base already had, or a file the policy names as test basis, when the result is to be accepted, then it is listed as a risk and a person is asked, whatever the mode of the policy is. A test that the work adds is not a risk.

### CHANGE-021: What the work is measured by stays with a person

Given a policy that lets an agent judge, when a request lists a change to the setup, to the tests the base had or the test basis, or to the vision, a goal, the milestones, the strategy or a decision record, then only a person may answer it, and an answer from an agent is refused. Any other risk, such as a plan that names no goal or a fault the workers did not correct, is answered by the judges the policy names.

### CHANGE-022: A worker that reviews its own work is a risk

Given a project whose implementer and reviewer are the same worker, by name, harness and the model the file of the workers names, whatever effort each reasons with and whatever models their harnesses reported, when the result is to be accepted, then the request lists it as a risk without naming the worker, and the policy does not accept on its own.

### CHANGE-023: The policy says which reviews run and which role does each

Given a policy that names a plan review and a code review, each with a role, when the checks have passed on a candidate, then each review is given as a task of its own to the worker of the role the policy names for it. A policy that names no review, names a kind of review twice, or names a kind the flow does not have is not valid, and no run goes on under it.

### CHANGE-024: A policy that names one review gives one review

Given a policy that names one review, when the checks have passed on a candidate, then one review task is given out, and what follows does not wait for a review of another kind. Without a fault or a risk the result goes to acceptance, and with a fault it goes back to the implementer or to a judge as CHANGE-012 and CHANGE-062 say.

### CHANGE-025: A plan review gives a verdict for each criterion it is asked about

Given a plan review, when it is answered, then the answer holds exactly one verdict for each acceptance criterion it was asked about: shown, not shown or not verified, each with a reason, and a verdict of shown also with at least one file it was made on. A review of the whole change is asked about every criterion the approved plan added, and a review of a correction about those whose earlier verdict is not kept (CHANGE-065). An answer that lacks a criterion, has one twice, names one it was not asked about, or gives a verdict of shown without a file is not a valid review, and the reviewer is asked again with what was wrong with its answer, within the failed rounds the policy allows.

### CHANGE-026: A criterion that is not shown is a fault

Given a plan review whose verdict for a criterion is not shown, when the reviews are done, then the verdict counts as a fault, also when the review lists no other finding. When the work goes back for it, the implementer is given the acceptance ID and the reason. When a judge is asked instead, it is counted among the faults the judge sees as a risk.

### CHANGE-027: A criterion that is not verified is a risk

Given a plan review whose verdict for a criterion is not verified, and no fault from any review, when the reviews are done, then the work does not go back to the implementer. The request to accept the result lists the criterion as a risk, and the policy does not accept on its own. The judges the policy names may answer it.

### CHANGE-028: A code review looks for what is wrong in the code itself

Given a policy that names a code review, when its task is given out, then the task asks for faults in correctness, in security and in how the changes fit the code around them. Its answer holds findings, each a fault or a remark, and no verdicts on the criteria.

### CHANGE-029: A review is made without the findings of the others

Given a policy that names several reviews, when a review task is given out after another review of the same candidate was returned, then it names the same candidate and base as that review, and its inputs hold none of the findings, verdicts or summary of the other review and do not say that it reported a fault.

### CHANGE-030: The faults of all reviews go back together

Given several reviews of which at least one reports a fault that is not repeated, when rounds with faults are left, then the work goes back to the implementer only after every review has been returned, with the faults of all of them that are not repeated, and this uses one round with faults. When a judge asks for a change, every fault the reviews still reported goes along in the same way, the repeated ones included.

### CHANGE-031: After a correction, every review runs again on the correction

Given a candidate that was reviewed and went back to the implementer, for faults or because a judge asked for a change, when the checks have passed on the next candidate and the base has not moved in between, then every review the policy names runs again, also one that reported no fault before. Its task names the last reviewed candidate, gives the files and the changes that differ between that candidate and the new one, whatever number of rounds of work lies between them, and asks about those changes and not about the rest of the change. The runtime computes the difference from the two commits. No earlier finding or verdict is given to the judge as one made on the new candidate.

### CHANGE-032: A review that fails is asked for again alone

Given several reviews of which one gives no valid result, when failed rounds are left, then only that review is asked for again, this uses a failed round, and the reviews of the same candidate that were returned are kept. When no failed rounds are left, the run ends as stopped, and its reason says which review gave no valid result.

### CHANGE-033: A judge is given every review and not who made it

Given several reviews of a result, when a judge is asked to accept it, then the request holds the summary, the findings and the verdicts of every review, each under its kind. What the runtime writes about the reviews does not name the worker, the harness or the model of any of them.

### CHANGE-034: Each review by the worker that did the work is a risk

Given several reviews of which at least one was made by the same worker as the implementer, as CHANGE-022 compares them, when the result is to be accepted, then the request lists a risk for each such review by its kind, without naming the worker, and the policy does not accept on its own, also when another worker made the other reviews.

### CHANGE-035: A planner that is asked to revise is given the plan it proposed

Given a judge who asked for another plan, when the planner is given its task again, then the inputs hold the whole plan it proposed last, with its criteria, its references and its alternatives, and the task says to change what the reasons ask for and to keep the rest. The first time a plan is asked for, the inputs hold no earlier plan.

### CHANGE-036: A planner is given every reason the judges gave, in order

Given a run in which judges asked for another plan one or more times, when the planner is given its task, then the inputs hold the reason of every such answer, oldest first. The reasons are still there when an attempt after them failed or gave a plan that does not hold against the project, together with what was wrong with that attempt.

### CHANGE-037: A result without a plan review is a risk

Given a policy that names no plan review, when the result is to be accepted, then the request lists as a risk that no review held the result against the approved plan, and the policy does not accept on its own. The policy is still valid, and the judges it names may answer. With a policy that names a plan review, this risk is not listed.

### CHANGE-038: A review is not given the suggestions made in its own run

Given a run of the change flow in which workers have made suggestions, when a review task of that run is given out, then what the reviewer is told of the suggestions made before is the same as if the log of that run did not exist: no title, text or name from the run, and no count or group that it changed. The suggestions of other runs are given as before. An answer that names a suggestion of its own run under repeats is not a valid result, as when nobody had made it.

### CHANGE-039: Every role has a worker before the planning starts

Given a project whose file of the workers lacks a worker for the planner, for the implementer or for a role the policy names for a review, when a run is started, then it stops with a fault before any task is given out, and the fault names every role that is missing. No attempt is used and no branch exists. When every role has a worker, the planning starts.

### CHANGE-040: A run that lacked a worker goes on when the role has one

Given a run that stopped with a fault because a role had no worker, when the file of the workers names one for every role the run needs and the run is taken up, then the same run goes on to the planning, with all the attempts the policy allows.

### CHANGE-041: A planner is given a list of the existing specs

Given a project with specs, when the planner is given its task, then the inputs hold one entry for each spec of the base commit, with its file as a plan names it, its title, its purpose, its prefix and its highest acceptance ID. A spec that is only in the working tree, or was changed there without a commit, does not alter the list.

### CHANGE-042: The highest acceptance ID counts retired criteria and does not depend on their order

Given a spec whose criterion with the highest number is retired or does not stand last in the file, when the planner is given the list of the specs, then the entry of that spec names that criterion's ID as the highest. Numbers are compared as numbers, so EXPORT-1000 is above EXPORT-999.

### CHANGE-043: A spec that cannot be read in full is still in the list

Given a base with a spec that breaks the format, when the planner is given the list of the specs, then the spec has an entry with its file, what could be read of it and what is wrong with it. A prefix or a highest acceptance ID that could not be found is given as missing and is not made up. The other specs are listed as usual, and the run goes on.

### CHANGE-044: A project without specs gives the planner an empty list

Given a project whose base has no specs, when the planner is given its task, then the list of the specs is there and is empty, and the flow runs as usual.

### CHANGE-045: A planner that is asked again is given the same list of the specs

Given a planner that is asked for a plan again, because its attempt failed, its plan did not hold against the project or a judge asked for another, when it is given its task, then the inputs hold the same list of the specs as the first time. The list comes from what the run recorded with its base, so it is also the same when the run is taken up after the specs of the base branch changed.

### CHANGE-046: The checks run again on every candidate that was brought up to date

Given an accepted result whose base moved under an unchanged policy, when the change has been brought up to date, then the verification and every required check run on the updated candidate before anything is integrated, whether or not a review runs again. A result of a check on an earlier candidate is not used for the updated one.

### CHANGE-047: A moved base that touches nothing the reviews rest on repeats no review

Given an accepted result and a moved base, when none of the files that differ between the base the run had recorded and the new base is one that CHANGE-048 names, and the checks pass on the updated candidate, then no review task is given out.

### CHANGE-048: A moved base that touches what the reviews rest on repeats every review of the whole change

Given an accepted result and a moved base that changed, added, removed or renamed a file the reviews rest on, when Git could bring the two together and the checks have passed on the updated candidate, then every review the policy names runs again on that candidate, and a judge is asked to accept it before it is integrated. These reviews are of the whole change against the new base, also when the implementer had to correct the updated candidate before the checks passed, and no earlier verdict, finding or answer about a fault counts for it. The reviews rest on two kinds of file: a file the change touches, and a file the reviews were made against, which is the file of the goal the plan names, of a spec that holds a criterion the plan refers to, or of a decision record the plan refers to. One file of either kind is enough.

### CHANGE-049: A review that runs again is given the texts of the new base

Given a moved base that changed the goal the plan names or a criterion or decision record it refers to, when the reviews run again, then the reviewers, and the judge who is asked afterwards, are given the title and text as the new base has them. One that the new base no longer has is given as missing, and its old text is not given as if it still held.

### CHANGE-050: The record says which reviews were carried over and why

Given a moved base after which no review runs again, when the log of the run is read, then it names each review that was carried over by its kind, the candidate it was made on, the updated candidate, the files that came in from the base, and the reason that none of them is a file of the change or one the reviews were made against. The recorded reviews still name the candidate they were made on, and nothing in the log says that they were made on the updated one.

### CHANGE-051: A judge who accepted the change is not asked again when its reviews are carried over

Given an accepted result whose reviews are carried over to the updated candidate, when the checks have passed on it, then it is integrated without another decision request, whether a person, an agent or the policy accepted it and whether or not that request listed a risk. The log says that the earlier acceptance was applied to the updated candidate, and records no new answer of a judge.

### CHANGE-052: A correction after a moved base ends the carry-over

Given an updated candidate whose reviews would be carried over, when a new criterion lacks its test or a required check fails on it and the implementer makes a new candidate, then every review the policy names runs again on the new candidate, on the whole change against the new base, and a judge is asked to accept it. Neither the earlier reviews, with their verdicts and findings, nor the earlier acceptance count for it.

### CHANGE-053: The integration check verifies a carry-over against the repository

Given the log of a change whose reviews were carried over, when the integration check runs, then it computes from the repository which files came in from the base and whether any is a file of the change or one the reviews were made against. A log that leaves out such a file, names other incoming files, or names another candidate as the one the reviews were made on does not let the candidate be integrated. A log that agrees with the repository passes.

### CHANGE-054: A planner is told that every criterion is unique

Given a run that asks for a plan, when the planner is given its task, then the task says that every criterion must be unique among the new and the accepted ones: two cases with the same outcome are one criterion, what follows from other criteria gets none, and a criterion that speaks of the same situation as an existing one rewords or retires that one.

### CHANGE-055: The runtime writes approved rewordings and retirements into the specs

Given an approved plan that rewords or retires existing criteria, whether or not it also adds any, when the work starts, then the specs on the branch of the change hold each reworded criterion with its new title and text under the same ID and in the same place, and each retired criterion marked as retired with its title and text kept. Every criterion the plan does not name is as it was.

### CHANGE-056: A plan whose edits of existing criteria do not make sense goes back

Given a plan that rewords or retires a criterion that is already retired, names the same existing criterion in more than one edit, gives a rewording that leaves both title and text as they were, or neither adds, rewords nor retires a criterion, when the planner has returned it, then the planner is told what is wrong and no judge is asked, within the attempts the policy allows.

### CHANGE-057: The old and the new text of a changed criterion are shown together

Given a plan that rewords or retires a criterion, when a judge is asked to approve the plan or to accept the result, then the request holds for each such criterion its ID, its old title and text, its new title and text or that it is retired, and the reason. The implementer and the reviewers are given the same. The old text is the one in the base the run goes by, so after a moved base whose reviews run again it is the text of the new base, or is given as missing when that base no longer has the criterion.

### CHANGE-058: The tests follow the criteria a plan rewords and retires

Given work in which a test still names a criterion the plan retired, or no test names a criterion the plan reworded, when the runtime verifies it, then the work goes back to the implementer with the ID, and with the file of the test where there is one, while failed rounds are left. This holds also when the reworded criterion had no test in the base.

### CHANGE-059: A plan review gives a verdict for each reworded criterion it is asked about

Given an approved plan that rewords criteria, when a plan review is asked for verdicts, then it is asked about the reworded criteria by the same rules as about the added ones (CHANGE-025), and each is held against its new text. A retired criterion gets no verdict.

### CHANGE-060: Failed rounds and rounds with faults are counted apart

Given a policy with one limit for failed rounds and one for rounds with faults, when something goes wrong after the plan was approved, then it uses a round of one limit only. Work that is not valid or is refused, a verification that does not hold, a failing check and a review without a valid result each use a failed round. Reviews of a candidate that send the work back for a fault use a round with faults. A run that has used all but the last of one kind still has every round of the other. A judge who asks for a change gives the rounds of both kinds again.

### CHANGE-061: The policy holds a limit for plans, for failed rounds and for rounds with faults

Given a policy that lacks the limit for plans, the limit for failed rounds or the limit for rounds with faults, or gives one that is not a whole number of at least one, when a run is started, then the policy is not valid and no run goes on under it. The limit for plans does not limit the rounds of work, and the two limits for rounds do not limit the plans.

### CHANGE-062: A repeated fault is not sent back

Given reviews of a candidate that report a repeated fault, as CHANGE-063 defines it, when every review has been returned, then the implementer is not given that fault again on account of the reviews. When every fault they report is repeated, a judge is asked at once, also when rounds with faults are left. When they also report a fault that is not repeated and such rounds are left, the work goes back with only the faults that are not repeated.

### CHANGE-063: The runtime tells from the recorded events whether a fault is repeated

Given a fault that a review reported on the previous candidate that was reviewed, and that the implementer was given then or earlier, when any review reports a fault on the next candidate that is reviewed, then the fault is repeated in three cases: it names the same file, no round of work has changed that file between the two candidates, and the two reports do not name different lines; it names the same file and has the same text apart from capitals and spacing; or it is a verdict of not shown for the same acceptance ID. Every other fault is not repeated, also one with another text in a file that was changed. After a moved base that repeats the reviews of the whole change (CHANGE-048, CHANGE-052), no fault from before it counts, so a fault that is reported again is sent back as a new one. No worker is asked, and a replay of the log gives the same answer.

### CHANGE-064: A judge is told which faults the worker could not correct

Given a result with a repeated fault, when a judge is asked to accept it, then the request lists each repeated fault as a risk of its own that says the worker could not correct it, with the file and the text of the finding, or with the acceptance ID and the reason of the verdict. Faults that are not repeated are not named as such.

### CHANGE-065: A verdict of shown is kept while the files it was made on are unchanged

Given a review of a correction (CHANGE-031) and an earlier verdict of shown, when none of the files the verdict names and no test that names the criterion differs between the candidate the verdict was made on and the new one, then the verdict still counts and the plan review is not asked for it again. The plan review is asked for a new verdict when one of those files was changed, added or removed, when the verdict names a file that the candidate it was made on does not have, and when the earlier verdict was not shown or not verified. The runtime decides this from the commits and the recorded verdicts, and asks no worker.

### CHANGE-066: An earlier remark is kept while its file is unchanged

Given a remark that a review made on an earlier candidate, when a judge is asked to accept a candidate that was reviewed as a correction, then the request holds the remark if its file is the same in both candidates, and does not hold it if the file was changed or removed since.

### CHANGE-067: A review of a correction says whether each earlier fault is corrected

Given a review of a correction, when its task is given out, then it holds every finding that a review of the same kind reported as a fault on the last reviewed candidate, also one that was repeated and not sent back again, and none that only a review of another kind reported. The answer says exactly once for each whether it is corrected or not corrected, with a reason, and not corrected is also the answer when the reviewer cannot tell. An answer that lacks one, gives one twice or names another is not a valid review. A fault that is not corrected counts as reported again in the same file and at the same line, with the reason as its text when CHANGE-063 compares it. When it goes back, the implementer is given the earlier text together with the reason.

### CHANGE-068: A judge sees which candidate each finding and verdict was made on

Given a result that was reviewed as a correction, when a judge is asked to accept it, then the request names for each finding and each verdict the candidate it was made on, also for those that were kept from an earlier candidate. It names the candidate the last reviews compared the result with and the files that differ between the two, and it holds the answers on whether the earlier faults are corrected.

### CHANGE-069: The reviews after a judge asked for a change are given the judge's reason

Given a judge who asked for a change to the result, when the next candidate is reviewed, then the task of every review holds the judge's reason and asks to report a fault when the correction does not do what the reason asks for.

### CHANGE-070: The integration check verifies what a review of a correction rests on

Given the log of a change in which a candidate was reviewed as a correction, when the integration check runs, then it computes from the repository which files differ from the last reviewed candidate and which earlier verdicts may be kept. A log that names another candidate as the last reviewed one, names other files, or keeps a verdict that CHANGE-065 does not keep does not let the candidate be integrated. A log that agrees with the repository passes.

### CHANGE-071: The reviews and the judge are told which files are removed

Given work that removes a file, when a review task is given out or a judge is asked to accept the result, then the inputs or the request list the removed files by path, apart from the list of all files that differ. The runtime computes the list from the commits: against the base for the judge and for a review of the whole change, and against the last reviewed candidate for a review of a correction. A file that was moved is listed as removed under its old path.

### CHANGE-072: A plan says of each rewording whether the behavior changes

Given a plan that rewords a criterion, when the planner returns it, then it is a valid plan only if it says for each rewording whether the behavior changes or only the text is corrected. The judge of the plan, the implementer, the reviews and the judge of the result are given that statement with the old and the new text.

### CHANGE-073: The judge of the plan and the implementer are told which tests name the criteria a plan rewords and retires

Given a plan that rewords or retires criteria, when a judge is asked to approve it or the implementer is given its task, then the request or the inputs hold, for each such criterion, every test of the base that names it, by file, line and name, or that there is none. A test names a criterion by the acceptance ID in its own name or in that of a group around it. Where a test file holds the ID and the runtime finds no test in it that names the criterion, the file is listed in place of a test. In a round after a verification, the implementer is given the record of CHANGE-074 instead, computed against the base the run goes by.

### CHANGE-074: The runtime records what became of each test of a reworded or retired criterion

Given work on a plan that rewords or retires criteria, when the runtime verifies it, then the log holds for each such criterion every test of the base that names it with exactly one outcome. It is kept when the same file holds it with the same text under the same groups, and moved when only another test file does. It is altered when it is found in another form that names the criterion, and no longer naming the criterion when it is found in another form that does not. Otherwise it is removed. A test is found in another form when a test of the candidate that equals none of the base has the same name apart from acceptance IDs, or the same text apart from its name, and a test of the candidate stands for at most one of the base. The record says where a test that was found now is, gives the old text of one that is altered, removed or no longer naming the criterion, and lists the tests that name the criterion and stand for none of the base. A file that is listed in place of a test gets its outcome by its path, its content and whether it holds the ID. No worker is asked, and the same commits, policy and plan give the same record.

### CHANGE-075: A rewording that changes the behavior needs a test the base did not have

Given a criterion that the plan rewords with a change of behavior, when every test that names it in the candidate has, apart from its name, the text of a test of the base, then the verification does not hold, and the work goes back to the implementer with the ID and those tests, while failed rounds are left. A test file that stands in place of its tests is enough when it is new or its content was changed. Old tests that were kept beside such a new or altered test do not send the work back. For a rewording that only corrects the text, the work is not sent back because its tests were kept.

### CHANGE-076: A judge is told which tests of a changed criterion were dropped

Given a result in which a test of a reworded or retired criterion was removed or no longer names it, when a judge is asked to accept the result, then the request lists one risk for each such criterion. The risk gives the ID, whether the criterion was reworded or retired, and each such test by its old file and name with what became of it. For each test it also names the other accepted criteria that the test named in the base, saying which of them no test names any more, and the accepted criteria that the test names now.

### CHANGE-077: The reviews and the judge are given what became of the tests, and the plan review holds them to the criteria

Given a plan that rewords or retires criteria, when a review task is given out or a judge is asked to accept the result, then the inputs or the request hold the record of CHANGE-074 for the candidate, compared with the base, also for a review of a correction. The task of the plan review asks it to hold each kept or moved test of a reworded criterion against the new text, and not to give a verdict of shown because such a test passes when the test does not show the new text. It also asks it to report a fault when a test that was removed or no longer names its criterion showed behavior that an accepted criterion still promises and no remaining test shows.

### CHANGE-078: The integration check holds what became of the tests to the repository

Given the log of a change that rewords or retires criteria, when the integration check runs, then it computes from the commits, the policy and the plan which tests of the base name these criteria and what became of each. A log that lacks a test or names another, gives another outcome, place or old text, or went on with work that CHANGE-058 or CHANGE-075 sends back does not let the candidate be integrated. A log that agrees with the repository passes.

### CHANGE-079: A change can be started for an item that was taken up

Given an item of the inbox whose group was taken up, when a change is started with the name of that item, then the run goes on to the planning. A request that was given with it is the request for the change. Without one, the text of the named item is. Any item of the group can be named, not only the earliest.

### CHANGE-080: The items a change is started for are recorded before any task

Given a change started for an item that was taken up, when the first task is given out, then the log of the run already holds every item of the group with its name, its kind, its title where it has one, its whole text and where it came from, and the reason it was taken up. It does not name the worker that made an item. Whatever the run gives of the items later comes from that record, also when it is taken up after items joined the group or logs were removed.

### CHANGE-081: The planner and the judges are given the items a change is started for

Given a change started for an item that was taken up, when the planner is given its task, also when it is asked again, or a judge is asked to approve the plan or to accept the result, then the inputs or the request hold every recorded item of the group with its kind, its text and, where it has one, its reference on one line, and the reason the group was taken up. The runtime puts a reference only in that list, and neither in the objective of the task nor in the request for the change. A change that was started without an item gives no such list.

### CHANGE-082: A change for an item that is not taken up does not start

Given a name that no log holds, or an item whose group was dropped or is open, whether it was put off, never decided, waits for a judge or was opened again by an item no judge was given, when a change is started for it, then the run ends as stopped and says which of these is the case. This holds also when a request was given. No task was given out, and no branch exists.

### CHANGE-083: A judge of a result sees what a finding repeats

Given a review with a finding that names items of the inbox it repeats, when a judge is asked to accept the result, then the request holds for each named item its name, its kind and its text, as the reviewer was given them. This holds also for a remark that was kept from an earlier candidate and for an earlier fault that was answered as not corrected. The runtime records the kind and the text with the result of the review, from the list the task gave and not from the answer, so the request is the same when the inbox has changed since.
