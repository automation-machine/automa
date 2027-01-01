# The change flow

**Status: built, and used on one real change to Automa.** The hard cases are tested with simulated workers. On December 28, 2026 real agents took a change from a request to an integrated result ([order of the work](#order-of-the-work), step 6). An Automa maintainer agreed to the design on December 25, 2026 ([DR-0022: The change flow asks a person for the plan](decisions/DR-0022-the-change-flow-asks-a-person-for-the-plan.md)). [Order of the work](#order-of-the-work) says how far it is.

The change flow takes a change from a request to an integrated result. The PR review flow judges work that already exists. This flow also plans the work and has an agent do it. It is step 3 of [the strategy](strategy.md).

## The flow

```mermaid
flowchart TB
  staffing["staffing<br>Runtime: checks the workers"]
  planning["planning<br>Worker: proposes a plan"]
  approving{{"approving<br>Judge: approves the plan"}}
  implementing["implementing<br>Worker: implements the plan"]
  checking["checking<br>Runtime: verifies and checks"]
  reviewing["reviewing<br>Workers: review the result"]
  accepting{{"accepting<br>Judge: accepts the result"}}
  integrating["integrating<br>Runtime: integrates the result"]
  integrated(["integrated"])
  rejected(["rejected"])
  stopped(["stopped"])
  staffing -- "1: workers found" --> planning
  planning -- "2: a plan" --> approving
  approving -- "3: revise" --> planning
  approving -- "4: approve" --> implementing
  approving -- "5: reject" --> rejected
  implementing -- "6: committed" --> checking
  checking -- "7: not in order, again" --> implementing
  checking -- "8: in order" --> reviewing
  checking -- "9: limit" --> stopped
  reviewing -- "10: new faults, again" --> implementing
  reviewing -- "11: no new faults" --> accepting
  accepting -- "12: change" --> implementing
  accepting -- "13: accept" --> integrating
  accepting -- "14: reject" --> rejected
  integrating -- "15: base moved" --> checking
  checking -- "16: carried over" --> integrating
  integrating -- "17: integrated" --> integrated
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class staffing,checking,integrating runtime
  class planning,implementing,reviewing worker
  class approving,accepting judge
```

| Step | Who | What it does |
|---|---|---|
| staffing | Runtime | checks that every role has a worker |
| planning | Worker | reads the request and the documentation, and proposes a plan with acceptance criteria |
| approving | Judge | approves the plan |
| implementing | Worker | implements the plan with its tests |
| checking | Runtime | verifies what the worker changed, commits it and runs the checks, and tries controlled faults on the new and altered tests when the policy turns them on |
| reviewing | Workers | make the reviews the policy names of the result, one after the other |
| accepting | Judge | accepts the result |
| integrating | Runtime | integrates the candidate that was accepted, and removes the branch of the change |

| | From | When | To |
|---|---|---|---|
| 1 | staffing | every role has a worker | planning |
| 2 | planning | a plan | approving |
| 3 | approving | revise | planning |
| 4 | approving | approve: the runtime writes the approved criteria, rewordings and retirements into the specs, on a branch of its own | implementing |
| 5 | approving | reject | rejected |
| 6 | implementing | the runtime committed the changes | checking |
| 7 | checking | not in order, or a test survived a fault in the code it is about, and failed rounds are left | implementing |
| 8 | checking | in order, and no test survived, or one did and no failed round is left. After the base moved, only when the move concerns the change | reviewing |
| 9 | checking | not in order, and the limit of failed rounds is reached | stopped |
| 10 | reviewing | new faults, rounds with faults left | implementing |
| 11 | reviewing | no faults, only repeated faults, or no rounds with faults left | accepting |
| 12 | accepting | change | implementing |
| 13 | accepting | accept | integrating |
| 14 | accepting | reject | rejected |
| 15 | integrating | the base moved | checking |
| 16 | checking | in order after the base moved, and the move does not concern the change. This is tried before line 8: the reviews and the acceptance are carried over, and the controlled faults are not tried again | integrating |
| 17 | integrating | integrated | integrated |

The agents correct faults between themselves. A judge sees the result when the reviews have no faults left to report, when they only [repeat faults](#the-same-fault-twice) the implementer was given, or when the rounds with faults are used up.

The diagram shows the design, and joins or leaves out steps that the code keeps apart. `checking` stands for three steps: verifying the result, running the checks and trying the controlled faults. The writing of the specs is part of line 4. The steps that record the base, read the item of the inbox, check the plan against the project, carry the reviews over and remove the branch are left out. [The generated page of the flow](flows/change.md) shows every step and transition as the code has them, in five parts, and [the spec](specs/change-flow.md) states the behavior as acceptance criteria.

**A change can be started for an item of [the inbox](commands.md#a-change-for-an-item)** that was taken up. After the base is recorded, the runtime reads the item's group from the logs in the working tree and records every item with its kind, title, text and origin, and the judge's reason for taking it up. The worker that made an item is not named. Without a request, the text of the named item is the request. The planner, the judge of the plan and the judge of the result are given the items; the implementer and the reviewers work from the approved plan. Everything comes from that record, so a replay gives the same run whatever has happened to the inbox since. A name no log holds, and a group that was dropped, put off, never decided, waits for a judge or was opened again by an unseen item, ends the run as stopped with the reason, before any task and without a branch. In a request the items are evidence like any other: indented, without the `>` marks of the inbox, and shortened when printed if a text has more than twelve lines. The log holds all of it.

**Before the planning**, the runtime checks that the planner, the implementer and the role of each review have a worker. When one is missing, the run stops with a fault that names all of them, and `resume` takes it up when the file of the workers names them. No task has been given out, no attempt is used and no branch exists. A role that is misspelled in the policy needs a new run, because the run has recorded its policy. The check does not try the harness or the model of a worker.

**The planner is given a list of the existing specs**, as `specs`: for each one its file under `docs/specs/`, its title, its purpose, its prefix and its highest acceptance ID, retired criteria included. It chooses the spec, the prefix and the number of a new criterion from the list, and reads a spec whose behavior the change touches. A spec that cannot be read in full is in the list with what is wrong with it, and a prefix or an ID that could not be found is `null`. The runtime makes the list from the base commit when it records the base, so every attempt of a run is given the same one. The list holds no criteria, and it replaces no check: the plan is still checked against the specs.

**When a judge asks for another plan**, the planner is given the plan it proposed last, as `previous`, and every reason the judges gave, oldest first, as `reasons`. It is asked to change what the reasons ask for and to keep the rest. What was wrong with the last attempt is given apart from them, as `correct`.

## What a plan does to the specs

A spec says one thing about each situation. A plan therefore does three things to the specs, and each list may be empty, though not all three:

- `criteria`: the criteria it adds, to a spec that exists or to a new one.
- `rewords`: existing criteria, each with its ID, the new title, the new text, the reason and, under `behavior`, whether the behavior `changes` or the rewording is `text only`.
- `retires`: existing criteria that no longer hold, each with its ID and the reason.

The planner is told that every criterion is unique among the new and the accepted ones: two cases with the same outcome are one criterion, what follows from other criteria gets none, and a criterion that speaks of the same situation as an existing one rewords or retires that one. A plan goes back before a judge is asked when an edit names a criterion the project does not have or one that is already retired, when two edits name the same criterion, when a rewording changes neither title nor text, and when its text would not be read back from the spec as stated.

The judge of the plan, the judge of the result, the implementer and the reviewers are given each edit under `changed`: the old title and text beside the new ones or beside `retired`, with the reason and, for a rewording, `behavior`. A plan that only adds criteria gives them no `changed`. The runtime writes the approved edits in the commit that holds the new criteria. A reworded criterion keeps its ID and its place, and a retired one keeps its title and text and is marked `(retired)` ([the format of a spec](formats/spec.md)). The reason stays in the log of the run and is not written into the spec.

A criterion that is reworded or retired is one the plan refers to, so [a moved base](#a-moved-base) that touches its spec repeats the reviews, and they are given the old text as the new base has it, or as missing. The tests follow in the same change: a reworded criterion needs a test that names it, as a new one does, and a test that still names a retired one sends the work back. Correcting such a test alters a test the base had, so a person accepts the result.

## What becomes of the tests

A reworded criterion can keep tests that were written for the old text, and a retired one can lose tests that also showed something else. The runtime therefore follows the tests of each criterion a plan rewords or retires, from the commits, the plan and the specs, without asking a worker ([DR-0030: The tests of a changed criterion are followed](decisions/DR-0030-the-tests-of-a-changed-criterion-are-followed.md)).

**Which tests.** A test names a criterion by the acceptance ID in its own name or in that of a group around it. Tests are told apart one by one in JavaScript and TypeScript, with the scanner of [controlled faults](#controlled-faults). Where a test file holds the ID and no test in it names the criterion, as in other languages, the file stands for its tests. The judge of the plan and the implementer are given these tests of the base under `testsOfChanged`, each by file, line and name, or an empty list.

**What became of each.** When the runtime verifies the work, it records under `tests` in `work.verified` one outcome for each test of the base:

| Outcome | When |
|---|---|
| `kept` | The same file holds it with the same text under the same groups |
| `moved` | Only another test file does |
| `altered` | It is found in another form that names the criterion |
| `no longer names it` | It is found in another form that does not |
| `removed` | Otherwise |

A test is found in another form when a test of the candidate that equals none of the base has the same name apart from acceptance IDs, or the same text apart from its name. A test of the candidate stands for at most one of the base, and one with the very same name is taken first. Apart from acceptance IDs, a name of nothing but IDs is empty, so such tests under the same groups have the same name. The record says where a test that was found now is, gives the old text of one that is altered, removed or no longer naming the criterion, and lists the tests that name the criterion and stand for none of the base. A file in place of a test gets its outcome by its path, its content and whether it holds the ID. A test that was both renamed and rewritten cannot be recognized: it is recorded as removed, and the new tests are listed beside it.

**What follows.**

- A rewording that `changes` the behavior needs a test that names the criterion and whose text, apart from its name, no test of the base has. A new name is not enough. A file in place of its tests is enough when it is new or its content changed, also when another test file holds the same content. A file that was only moved is neither. Otherwise the work goes back in a failed round. Old tests kept beside the new one send nothing back.
- A rewording that is `text only` sends nothing back for tests that were kept.
- A test that was removed or no longer names its criterion is a risk, one for each criterion, when the result is to be accepted. It names each test, what became of it, the other accepted criteria it named, which of those no test names any more, and the criteria it names now.
- After a verification the implementer is given the record under `testsOfChanged`, and so are the reviews and the judge of the result, also for a review of a correction. The plan review is asked to hold each kept or moved test of a reworded criterion against the new text, and to report a fault when a dropped test showed behavior that an accepted criterion still promises and no remaining test shows.
- The integration check computes the record again from the commits, the policy and the plan.

**What is not built:**

- Telling whether a kept test really shows the new text, or whether the behavior of a removed test is shown elsewhere. The plan review and the judge decide.
- Telling a real alteration from one in spacing or a comment, or noticing one made in a helper outside the test.
- Sending work back because another accepted criterion lost its last test. The risk says so.
- Repeating the reviews because a moved base brought a new test of a reworded criterion in a file the reviews do not rest on. The record lists it, but no reviewer has seen it.
- Following the tests of criteria the plan leaves alone.

## The choices

### 1. Where a person is asked

The predecessor asked a person twice in every change: to approve the plan and to accept the result. In practice that makes a person the bottleneck.

**Chosen:** a person approves the plan, and the policy accepts the result when the checks pass, the reviews report no fault and no risk is listed. The plan is short to read, and a wrong direction is cheapest to correct there. A project can set either point to `ask` or `auto`.

A project can also set `person` to `verified` at either point. A declared name, which is all `automa answer` records, is then refused there ([a control point](kernel.md#a-control-point)). Nothing in Automa can verify a person yet, so a run that asks a person there waits. An agent the policy names, and the policy in `auto` mode, decide as before. Setting it at either point is enough to lock the project out of changing it back through this flow: a change to the policy is a change to the setup, which only a person may answer at that point, and that person cannot be verified. The policy then has to be edited directly on the branch the work is integrated into. Automa's own policies do not set it.

A policy that names a `host` has both questions published there, the plan's and the acceptance's, each time a judge is about to be asked: a new plan after `revise` and a new result after `change` are new questions. In `auto` mode without a risk the policy answers and nothing is published. While a question cannot be published, the run stops and no judge is asked; taking it up publishes it without doing any work again ([publishing to a host](specs/publishing.md)). The only host is `local`. Adding the setting is a change to the policy, so change runs under way stop when they come to integrate after the base has it. Automa's own policies do not set it either.

A policy can also name a `candidateHost` and an `outcomeHost`, each on its own. The candidate is published there once its reviews are done and it goes on to acceptance, before the question, also when the policy then accepts by itself; one that goes back between the workers is not, and neither is one whose reviews are carried over after the base moved. How the run ended is published as the last step, after the work was integrated or its branch removed. A run that cannot publish it has not ended until it is taken up. Automa's own policies set neither.

### 2. What happens to small changes

Both predecessors ended with two routes, because a full plan for a typo made people go around the process. One question separated them: does the change alter accepted behavior?

**Chosen:** keep the question, and add no third flow. A change that alters accepted behavior takes the change flow. A correction, a refactoring or an edit of a text is made directly and takes the PR review flow that exists. Whoever starts the work chooses, and the choice is not recorded as a decision.

### 3. What a change leaves in the repository

OpenSpec keeps a folder for each change with a proposal, a design, tasks and a copy of the spec changes, which are merged into the specs afterwards. Cliewen wrote such a folder and deleted it again. In a sample from its first user, the two full changes wrote 144 lines of it for 76 lines of lasting documentation.

**Chosen:** no folder. Two things remain after a change:

- **The spec**, one Markdown file for each capability under `docs/specs/`, with its acceptance criteria. The change edits it on its branch, and Git shows the difference.
- **The log of the run**, which already holds the plan, the answers, the review and the evidence.

An acceptance criterion has an ID, such as `EXPORT-003`, that is never reused. The name of a test that shows the criterion contains the ID.

### 4. How far the runtime goes when a result is accepted

**Chosen:** the runtime moves the local base branch to the accepted candidate and does not push. If the base has moved in the meantime, the candidate is brought up to date, and it is verified and checked again. [A moved base](#a-moved-base) says when the reviews and the acceptance are repeated too. Pushing stays with the person until the flow has been used on real changes. The alternative was to stop at an accepted branch that a person merges.

## A moved base

With several people on a base, it often moves between the acceptance and the integration, mostly with work that has nothing to do with the change. The runtime lists the files that differ between the base the run had recorded and the new one, and compares them with what the reviews rest on:

- the files the change touches, and
- the files the reviews were made against: the goal the plan names, each spec that holds a criterion the plan refers to, and each decision record it refers to.

A file the change touches is one that the candidate changes against the recorded base, or that the updated candidate changes against the new one. The second covers a base that was reset or amended: the updated candidate brings back the work the base dropped, which no one accepted as part of the change.

The verification and the checks run on the updated candidate in every case.

- **None is hit:** when the checks pass, the change is integrated under the earlier reviews and the earlier acceptance, and no judge is asked again. The log records `acceptance.carried`: each review with the candidate it was made on, the updated candidate, the files that came in and why that repeats nothing. The reviews keep naming the candidate they were made on.
- **One is hit:** every review runs again, on the whole change against the new base, and a judge is asked again. No earlier verdict, finding or answer about a fault counts: the difference since the last reviewed candidate would mix the work of others with the correction, and the texts the reviews are held against may have changed. A fault the implementer was given before the move is therefore new when these reviews report it, and goes back. The reviewers and the judge get the goal and the referred texts as the new base has them, and one the new base no longer has is given as missing. All reviews run again or none does, because every review is given the same plan, goal and references.

A base that moves again is handled the same way. A correction ends the carry-over: when a check fails on the updated candidate and the implementer makes a new one, every review runs on it, on the whole change, and a judge is asked. As above, nothing earlier counts for these reviews. The integration check computes the comparison from the repository, so a log cannot claim a carry-over that the repository does not support.

**What is accepted as a risk:** the base can change the behavior of a file that the change uses and does not touch. No reviewer sees that combination, and only the checks can catch it. The vision and the strategy do not count, because the reviews are not given them. Comparing only the referred texts, and not whole files, would repeat fewer reviews and would miss a new criterion in a referred spec that contradicts the change. Repeating the reviews when an incoming file is used by a file of the change would need the runtime to know the dependencies of every language.

## Evidence from the tests

That a test file names a criterion and that every check ended with 0 does not show that the test ran: it can be skipped, filtered out or never picked up. One check of the policy can therefore name the report of the tests, and [the spec](specs/test-evidence.md) states what follows as acceptance criteria.

```json
{ "name": "check", "run": "npm run check", "timeoutMs": 900000, "report": { "form": "junit", "path": "test-report.xml" } }
```

The path is from the root of the checkout the runtime makes of the candidate, and may not lead out of it. At most one check names a report. The runtime removes what is at the path before it starts the check, and reads the file when the check has ended. No agent takes part ([DR-0027: The runtime reads the report of the tests](decisions/DR-0027-the-runtime-reads-the-report-of-the-tests.md)).

The check then passes only when it ended with 0 and the report shows every criterion the plan added or reworded: at least one test names it, and every test that names it passed. A skipped test and one marked as still to be done have not passed. A test names a criterion by the acceptance ID in its own name or in that of a group around it. A check that does not pass in this way is a failing check like any other: it uses a failed round, later checks are not run, and the implementer gets the output and, for each criterion that is not shown, the tests that name it. A report that is missing or cannot be read fails a check that ended with 0.

The event of the checks records, under `evidence`, the tests of each criterion with their outcomes. The reviews and the judge are given them under `tests`, with the candidate they ran on, and the integration check holds them to the plan, the policy and the candidate. Without a report in the policy a check passes on its exit code, and the request to accept the result says that no report shows that the tests ran. That is not a risk.

**The form is JUnit XML.** The test runner of Node writes it with its `junit` reporter, beside its usual output:

```
node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=junit --test-reporter-destination=test-report.xml
```

Keep the file out of Git, so that a worker's copy of it is not committed.

**What the report does not show:**

- A test that the runner never picked up is not seen as missing when another test of the same criterion ran and passed.
- The report of Node has no result of its own for a group that holds tests. A failure of the group itself shows only in the exit code, which the check still needs to be 0. A group without any test looks in that report like a test. A test in a group that is marked as still to be done is reported with that mark, so it has not passed.
- A group that is marked as skipped is reported as one skipped test under the name of the group, and the tests inside it are not in the report. A test in it whose own name holds the ID is then not seen as missing when another test of the same criterion ran and passed.
- The checks are not isolated and run code that the implementer wrote, so a candidate can write a report of its own making. The integration check runs no test and cannot tell whether a recorded outcome is what happened.

## Controlled faults

A test that ran and passed can still assert nothing. When the policy has the setting `faults`, the runtime therefore puts small faults into the code the change touched and records, for each test the change creates or alters, whether a fault made it fail on an assertion. It does so in a step of its own, after the checks have passed and before the reviews ([DR-0028: Controlled faults show that a new test can fail](decisions/DR-0028-controlled-faults-show-that-a-new-test-can-fail.md)). No agent takes part, and the rest of the tests are not run for it. [The spec](specs/controlled-faults.md) states the behavior.

```json
"faults": {
  "run": "node scripts/test.ts --one",
  "prepare": "npm ci",
  "files": ["src/**"],
  "except": ["src/adapters/**", "src/runtime/git.ts"],
  "runTimeoutMs": 60000,
  "timeoutMs": 900000,
  "faultsPerTest": 15
}
```

- `run` runs one test and writes the test report that a check of the policy names, so a check has to name one. `AUTOMA_TEST_FILE` holds the file of the test, and `AUTOMA_TEST_NAME` its name with the names of the groups around it before it, with a space between them. Neither is put into the command line. With the runner of Node, a script passes the name to `--test-name-pattern`, with the characters of a pattern escaped, as `scripts/test.ts` of Automa does.
- `prepare`, which may be left out, prepares the checkout, such as by installing the dependencies.
- Both commands, like the checks, are given the common variables and those the policy names under `environment`, and not the rest of the runtime's environment ([checks and evidence](kernel.md#checks-and-evidence)). The variables the runtime sets for them, such as its temporary directory and `AUTOMA_TEST_FILE`, win over the policy.
- `files` names the files that may be given faults. Tests and the test basis never are.
- `except`, which may be left out, names files that are never given faults. It wins over `files`, so a file that both match is left out. A new file that `files` matches is given faults at once, and a run follows the policy of its base: a new file in which a fault could do harm has to be excepted before the change that adds it.
- The three numbers limit one run, the whole step and the faults tried on one test.

**The tests** are found in the two commits: each call of `test` or `it` in a JavaScript or TypeScript file of tests, with the groups around it. A test is new or altered when no test file of the base holds one with the same text under the same groups, so a test that was only moved is left alone. A test inside another belongs to the outer one.

**The faults** are of five kinds, on lines the change added or altered and inside a function: a comparison becomes its opposite, `&&` and `||` change places, `true` and `false` change places, the condition of an `if` is negated, and a `return` with a value returns nothing. A type behind that value in TypeScript, such as `as T`, `as const`, `satisfies T` or `!`, is taken away with it.

**Each test is run alone**, first without a fault, while the coverage of Node records which functions ran. Faults in those functions are then tried one at a time, until one makes an assertion of the test fail. Each test ends in one of three ways:

| Outcome | When | What follows |
|---|---|---|
| Shown | A fault made it fail on an assertion | Nothing |
| Survived | Every fault it exercises was tried, none made an assertion fail, and at least one left it passing on a line that [belongs to it](#what-a-test-is-about) | While failed rounds are left, the work goes back with each such test and the faults on its lines that left it passing, in one failed round. [At the limit](#a-test-that-survives-at-the-limit), a judge is asked |
| Not decided | For one of [these reasons](#tests-that-are-not-decided) | A risk, which the judges of the policy may answer. The policy does not accept on its own |

**Only a failed assertion counts.** A run in which the code does not load, that runs out of time, that leaves no result or in which the test fails on another error is recorded as such. A test that only calls the code would otherwise be credited when a fault makes the code throw.

### A test that survives at the limit

A surviving test is a doubt about a test and no broken build, so it does not stop a run that has used its failed rounds. The reviews follow as usual, and are given the record that says the test survived. The request to accept the result lists one risk for each such test, by file and name, with the faults on its lines that left it passing. The policy does not accept on its own, and the judges it names may answer. When the work goes back after all, for a fault of a review or because the judge asks for a change, the implementer is given these tests with their faults beside what it goes back for.

A failing check, and a criterion the test report does not show, still stop the run at the limit. So does a review without a valid result: a run that reaches the reviews at the limit has no spare attempt for that. **What is accepted as a risk:** a judge can accept a change with a test that no fault could make fail.

### What a test is about

A test can run code it says nothing about. It is therefore held only to the lines that belong to what it is about ([DR-0029: A test is held to the code it is about](decisions/DR-0029-a-test-is-held-to-the-code-it-is-about.md)). The criteria a test is about are the accepted ones whose ID its name, or that of a group around it, holds. A retired criterion does not count.

For a test that the next paragraph does not leave alone, the rule is:

- A changed line belongs to the criteria named by the tests that a fault on it made fail on an assertion.
- A line on which no such test found a fault belongs to every test that runs it.
- A line therefore does not belong to a test only when a fault on it made another test that names a criterion fail on an assertion, and none made a test fail that shares a criterion with this one.
- To a test that names no accepted criterion, every changed line it runs belongs.

**A test the base had is left alone when the plan leaves its criteria alone.** No changed line belongs to a test that stands for a test of the base and names at least one accepted criterion, when the plan neither adds a criterion it names nor rewords one with a change of behavior. A test stands for a test of the base when a test file of the base holds one with the same name under the same groups that no test of the candidate equals in groups and text. At most one test stands for each test of the base, so a copy beside an unchanged test, and a new test, stand for none. Such a test that survives is [not decided](#tests-that-are-not-decided) and a risk by name, and no further run is made for it. A test that is altered only to follow a number is then not made to assert something else.

A test stops at the first fault that shows it, so it may not have been tried on the line in question. The faults that left a survivor passing are then also tried on the shown tests that run them, as far as is needed. These runs count towards the same limits and are recorded with the test they are made on. The answer follows from the commits, the plan and the recorded results, and no agent is asked.

For a new test, naming more criteria makes it answer for more code. Naming an unrelated one helps only where a test of another criterion finds a fault on the same line, and the test is then still a risk by name.

### Tests that are not decided

- It survived, but it stands for a test of the base and names only criteria whose behavior the plan leaves alone ([what a test is about](#what-a-test-is-about)).
- For any other test: every fault that left it passing is on a line that belongs only to other criteria.
- The only changed code it runs that has a place for a fault is in files the policy leaves out: ones `files` does not match, or `except` does. These files are named.
- It runs no place that can be given a fault in any file.
- A limit was reached before every fault was tried, or before it was known whether a line belongs to it.
- No fault left it passing and none made an assertion fail.
- It does not pass alone without a fault.
- Its name is computed.
- The checkout could not be prepared, or a file in it could no longer be given a fault, such as one that a command removed or made read-only.

The judge's request holds one risk for each reason, with the reason, the number of the tests and each by file and name. Files that are left out stay a risk and not a note: otherwise a test could avoid the step by touching nothing else. A test file and a file of the test basis are not counted among them, because no fault is ever made in one whatever the policy allows. A test that runs changed code only in such files runs no place that can be given a fault.

### The record of the faults

The record names the candidate the faults were made in. The log holds it in the event `faults.finished`, the reviews and the judge are given it under `controlledFaults`, and it is carried over with the reviews after [a moved base](#a-moved-base). The integration check computes the tests, the criteria they name, which of them stand for a test of the base and the possible faults from the commits and the policy, takes from the approved plan which criteria it adds or changes, and holds the record to them, including the three reasons of criteria the plan leaves alone, of other criteria and of files that are left out. It refuses a record that gives another outcome to a test that survived, and a run that went on to the reviews with such a test while a failed round was left. It runs no test. A change that creates or alters no test makes no checkout. Without the setting the reviews follow the checks, and the request to accept the result says that it was not tried whether the tests can fail.

### What controlled faults do not do

**What is not built:**

- Other languages than JavaScript and TypeScript, JSX, and code that is compiled or bundled into other files before the tests run. Such tests are not decided.
- Faults in arithmetic, numbers, texts, removed calls and code outside any function, and for lines a change only removed.
- Noticing that a test was altered through a helper outside it.
- Finding a test that is not a plain call of `test` or `it`, or of their `skip`, `only` and `todo` forms: one made with `test.each`, called through a namespace or under another name. Such a test is not found, so it is not tried and not listed as not decided.
- Faults in a TypeScript file that Node cannot run by removing its types, such as one with an `enum`, a namespace or a parameter property. No fault is made in such a file, and a test that exercises only that file is not decided.
- Telling a fault that changes no behavior from one a test should have found.
- Asking a test the change left alone what a line is about. Only created and altered tests are run, so when the test that is about a changed line was not altered, nobody claims the line, and another test can be sent back for it.
- Anything smaller than a line. A weak test on a line that a test of another criterion covers is a risk and is not sent back.
- Telling which of several criteria a changed line was written for. A test of the base that is emptied of its assertions, and names only criteria the plan leaves alone, is a risk and is not sent back, and so is one whose criterion the plan should have reworded and did not.
- Telling a flaky failure from one the fault caused, or a load failure in a program that the test starts itself from a failed assertion.
- Isolation: a candidate can still forge a report. A test that was shown can fail for one fault and still miss others.

The scanner that finds tests and places reads text and is no parser. A fault it places wrongly gives code that does not load, which gives no credit.

## The reviews

One reviewer can miss what another finds. The policy therefore lists the reviews of a result under `reviews`, each with a kind and the role that does it. There is at least one, and each kind occurs at most once.

| Kind | What it asks | What it answers |
|---|---|---|
| `plan` | Does the result do what the approved plan says? | A summary, findings, and one verdict for each criterion it is asked about: `shown`, `not shown` or `not verified`, with a reason, and with `shown` the files it was made on. A retired criterion gets none |
| `code` | What is wrong in the code itself: in correctness, in security, and in how the changes fit the code around them? | A summary and findings, without verdicts |

Every review also gets the result of each check with the end of its output, and can read [the full output as files](adapters.md#the-output-of-the-checks).

A review is also given the items of [the inbox](commands.md#the-inbox) other than suggestions: each group that holds one, with its name, the kind and the text of its earliest item, and whether it is open, was taken up or was dropped. The decided ones are given too, because a dropped remark would otherwise come back as a new item with every review that sees it. The review reports what it sees all the same, and a finding can name under `repeats` the items it says the same as. An answer in which a finding or a suggestion names an item the task did not list is not a valid review, and the reviewer is told which name was wrong. The runtime records, with the result of a review, the kind and the text of each item its findings name, from the list the reviewer was given, and the judge of the result is shown them as `repeatedItems`, also for a remark that is kept and for an earlier fault that was not corrected. When the change is integrated, its remarks and the faults it was accepted with come into the inbox, in the groups those names give.

A finding is a fault or a remark. A plan review that lacks a verdict, gives one twice, names a criterion it was not asked about or gives `shown` without a file is not a valid review. A reviewer whose answer is not valid is asked again with what was wrong with it, whatever the kind of the review and whether it is of the whole change or of a correction. A harness that fails, a time-out and a reviewer that changed files are failures of the worker instead.

**Chosen:**

- **Every review is made before anything goes back.** They run one after another on the same candidate, and the implementer gets the faults of all of them in one round. A review is given nothing of what another one said. After a correction, every review runs again [on the correction](#a-review-of-a-correction). When [the base moved](#a-moved-base) and touched what the reviews rest on, every review runs again on the whole change.
- **A criterion that is not shown is a fault. One that is not verified is a risk**, and is not sent back: the implementer may have nothing to correct. The policy then does not accept on its own, and a judge of the policy reads the verdict.
- **A review that fails is asked for again alone**, which uses a failed round. The reviews that were returned are kept.

Other choices were not taken. An optional list with today's single review as the default would not say in the policy what runs. Sending the work back at the first review with a fault would cost more rounds. Running the reviews at the same time needs a step with more than one effect, which the kernel does not have; it can be added later without changing what the reviews mean.

A policy may name only a code review. Nobody then holds the result against the approved plan, so the request to accept it lists that as a risk and the policy does not accept on its own. The judges the policy names may answer.

The planner and the implementer are given all the suggestions made before. A review is given only those of other runs, as if the log of its own run did not exist: a suggestion of another review, or a count it raised, would show that it spoke.

Automa's own policy asks for both kinds ([the commands](commands.md#automa-changes-itself-through-the-change-flow)). The role of the code review has a neutral name, because the judge sees the policy.

### A review of a correction

Reviewing the whole change again after every correction costs much time, and each full review tends to find something small and new. After reviews sent the work back, or a judge asked for a change, every review the policy names therefore runs on the next candidate and looks at the difference since the last reviewed one. The runtime computes the difference from the two commits, so rounds with a failing check in between are included. A reviewer can read every file of the candidate for context, and is given only the difference to review.

- **Earlier faults.** A review is given the faults that a review of its own kind reported on the last reviewed candidate, repeated ones included, and answers `corrected` or `not corrected` for each, with a reason. It answers `not corrected` also when it cannot tell. Such a fault counts as reported again in the same file and at the same line, with the reason as its text, so the rules for [the same fault twice](#the-same-fault-twice) and the limit of rounds apply unchanged. The implementer is given the earlier text with the reason. An answer that lacks one of the faults, gives one twice or names another is not a valid review, and the reviewer of either kind is asked again with what was wrong.
- **Verdicts.** A verdict of `shown` is kept while the files it names, and every test that names the criterion, are the same in the candidate it was made on and in the new one. The plan review is asked for a new one when one of those was changed, added or removed, when a named file does not exist in the candidate the verdict was made on, and when the verdict was `not shown` or `not verified`.
- **Remarks.** A remark is kept while its file is unchanged.
- **The judge.** The request names the candidate that each finding and verdict was made on, the candidate the last reviews compared with, the files that differ and the answers on the earlier faults. After a judge asked for a change, every review of the next candidate is given the judge's reason and reports a fault when the correction does not do what it asks.
- **The integration check** recomputes from the repository which files differ, which of them are removed and which verdicts may be kept.

After [a moved base](#a-moved-base) that touched what the reviews rest on, or when the updated candidate had to be corrected, the reviews are of the whole change.

**Chosen:** the plan review names the files each verdict of `shown` rests on, at the time it gives the verdict, before any correction exists. No agent is asked what has to be looked at again. Asking for every verdict again when a correction touches any file that is not a test would avoid relying on those names, and would repeat nearly every verdict. Skipping the review that reported no fault would let a correction for one review break what the other holds. Never sending back a new fault in a file the correction did not touch would ask a person about faults the implementer can correct. Adding a full review before the acceptance would bring the cost back.

**What is accepted as a risk:** a reviewer can leave out a file, and a verdict is then kept although that file changed; both reviews still see the file in the difference. A fault the first full review missed in code that no correction touches is no longer looked for. A reviewer who sees one anyway reports it, and it goes back like any other.

## Rounds and their limits

The policy has three limits. `attempts` limits how often a plan is asked for. The rounds of work after the approval have two, counted apart:

| Limit | What uses a round | When it is used up |
|---|---|---|
| `checkRounds` | What the runtime finds wrong itself: work that is refused or not valid, a verification that does not hold, a failing check, a [surviving test](#a-test-that-survives-at-the-limit) and a review without a valid result | The run stops, except for a surviving test, which a judge is asked about |
| `reviewRounds` | Reviews that send the work back for a fault | A judge is asked |

With a limit of 3, the third such round is not sent back. A run that has used all but the last round of one kind still has every round of the other. Both start again when a judge asks for a change and after [a moved base](#a-moved-base). With one common limit, failing checks could leave no round for the faults of a review.

### The same fault twice

A worker is sometimes given a fault it cannot correct, such as one that asks for a command to be run. Sending it back again costs a round and changes nothing. A repeated fault is therefore left out of what the implementer is given. When every fault the reviews report is repeated, a judge is asked at once, also when rounds are left. When there is a new fault as well, the work goes back for the new ones alone.

The runtime tells from the log alone, without asking a worker. It compares each fault with those of the previous candidate that was reviewed that the implementer was given, then or earlier. [A moved base](#a-moved-base) ends this: no fault reported before it is compared with one reported after it. A fault is repeated when:

- it is in the same file, no round of work has changed that file since, and the two reports do not name different lines,
- it is in the same file and has the same text, apart from capitals and spacing, or
- it is a verdict of not shown for the same acceptance ID.

The judge's request lists each repeated fault as a risk that says the worker could not correct it. When the judge chooses `change`, the repeated faults go to the implementer with the judge's reason.

**What is accepted as a risk:** a fault that is worded differently in a file that was changed counts as new, and can go back until `reviewRounds` is used. A new fault without a line, in a file the worker left alone, can count as repeated; the judge sees it and can choose `change`. A criterion that is still not shown after one correction goes to the judge, also when the worker made progress.

## The frame around a change

A project's vision, goals and strategy set the frame for its changes, in Automa's own repository and in a project that uses Automa ([DR-0011: Durable documentation in known places](decisions/DR-0011-durable-documentation-in-known-places.md)). The flow uses them in three places:

- **The planner** gets the texts of the vision, the goals and the strategy from the runtime. Its plan names the goal it serves, or says that it serves none.
- **The judge** sees that goal in the decision request, with the text of the vision and of the strategy to hold the plan against. Nothing points out where a plan goes outside them; that is for the judge to see.
- **Every review** gets the plan with its goal, and the plan review holds the result against the purpose as well as the criteria.

An agent that finds one of these documents out of date proposes a new text. A change to the vision or the goals always asks the owner, also when the policy is `auto`, because an agent that could change a goal could make any change look right. The [milestones](formats/milestones.md) frame the work as well. The change flow hands them to no worker and no judge, and a change to them always asks a person in the same way.

A project without these documents can still use the flow. The decision request then says that there was nothing to hold the plan against.

## What comes from OpenSpec and Cliewen

The behavior is taken over and written again ([DR-0006: Start from scratch and cover what Cliewen does](decisions/DR-0006-start-from-scratch-and-cover-cliewen.md)). The files and the commands are not, so a project cannot run its OpenSpec or Cliewen setup in Automa.

| Kept | From | Here |
|---|---|---|
| Agree on the change before the code is written | Both | The plan and its approval |
| Accepted specs, one for each capability | Both | `docs/specs/` |
| Acceptance criteria with lasting IDs that tests name | Cliewen | The spec, and the runtime's check of the link |
| Small changes go around the plan | Both | The PR review flow |
| An agent review that repeats until the faults are corrected | Cliewen | The way back from the reviewer to the implementer |
| Acceptance of exactly one candidate | Cliewen | The approval is bound to the content |

| Left out | Why |
|---|---|
| A folder for each change, and the archive | The branch and the log of the run hold the same |
| A separate design document for each change | A lasting choice goes into a decision record, and the rest is in the plan |
| Instructions that tell an agent which step comes next | The runtime decides that |

## What the runtime enforces

- **The implementer cannot change what it is measured by.** The runtime writes the approved criteria, rewordings and retirements itself. A result that edits a spec or a log is refused, and so is one that edits the setup when the plan did not say so.
- **The implementer works in a directory of its own.** The runtime commits the result. The user's working tree is not touched until the accepted change is integrated.
- **What the runtime makes, it removes.** The directory of a worker is gone when its task ends, except after a time-out or an interruption, when [its work is kept](#unfinished-work) until a later attempt has ended or the run ends. The branch of a change is removed when the change is integrated, rejected or stopped.
- **Every new and every reworded criterion has a test that names it, and no test names a retired one.** The runtime checks the link. Where the policy names [a test report](#evidence-from-the-tests), it also checks that these tests ran and passed. Whether the test shows the behavior is a question for the plan review, which gives a verdict for each.
- **A judge gets the whole basis for a decision.** The runtime writes out the goal, the criteria and the decisions that a plan refers to, with their titles and text. A plan that had alternatives gives the arguments for and against each ([DR-0007: A judge decides from a decision request](decisions/DR-0007-a-judge-decides-from-a-decision-request.md)).
- **A reviewer that is the implementer is a risk.** A project chooses its workers, and the same agent can be named for both roles. The runtime compares who did the work with who made each review, lists each match as a risk by the kind of the review, and the policy then does not accept on its own. A review gets the plan together with the changes.

## How a worker writes

The runtime sets up where an agent works, so that the rules do not rest on the agent following them ([DR-0024: A worker that writes has files and no repository](decisions/DR-0024-a-worker-that-writes-has-files-and-no-repository.md)). [A worker that writes](specs/writing-worker.md) states the behavior as acceptance criteria.

```mermaid
flowchart TB
  E["Runtime: writes the files of the commit, with any unfinished work, to a new directory outside the repository"] --> W["Worker: reads and changes files there, with no repository and no commands"]
  W -- "interrupted or out of time" --> K["Runtime: keeps the directory for the next attempt"]
  K --> E
  W -- "done, naming the files to be removed" --> R["Runtime: checks every name, then removes the files"]
  R -- "a name is not a file there, or may not be removed" --> F["Runtime: records task.failed, and commits nothing"]
  R --> V["Runtime: reads what was changed"]
  V -- "nothing changed, a protected file changed, or a link or an inner repository added or changed" --> F
  V -- "in order" --> C["Runtime: commits the changes on the branch automa/..."]
  C --> D["Runtime: removes the directory"]
  F --> D
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  class E,R,V,F,C,D,K runtime
  class W worker
```

- **The task names what is protected.** The flow gives the patterns of the files the worker may not change, such as the specs and the policies. The logs of runs are protected in every task.
- **The worker has no repository.** It cannot commit, switch branch or read the history. The runtime states the commit and the changed files on the result, whatever the worker answered.
- **The runtime writes only to branches under `automa/`.** A task cannot make it move `main` or a branch of the user.
- **An interrupted attempt leaves nothing in the repository**, and its work is not lost. [Unfinished work](#unfinished-work) says how it is continued.

### Removing and moving files

The tools of a worker read and change files. None removes one, and emptying a file does not remove it. The answer of every task that lets a worker write therefore has a list `remove` with paths from the root of the files, and the task says what the runtime does with it. A file is moved by writing it under its new path and naming the old one. The runtime takes the list out of the answer, so the log keeps the result: `files` of the work, and `removed` in the verification.

When the worker is done, the runtime checks every name before it removes anything. It then removes the files, with the directories they leave empty, and verifies and commits the whole.

| Named | What follows |
|---|---|
| Exactly the path of a regular file in the worker's directory, one the worker added itself among them, also in an earlier attempt | It is removed |
| A file of the start commit that is already gone from the directory, with nothing else at its path | It counts as removed: an attempt can have been interrupted just after the runtime removed it |
| Anything else: a file that is not there, a directory, a path that leads out, a name in other capitals | The task fails with all such names, and the next attempt is told |
| A file the worker may not change, a log, a link, an inner repository or a path through one | Refused like any other change to it. No link is followed |

A wrong name discards the work of that attempt and uses a failed round, as every refused result does. Leaving it out and keeping the rest was not chosen: the file the worker meant would stay without anyone being told.

The reviews and the judge are given the list `removed` beside `files`, which the runtime computes from the commits: against the base, and for a review of a correction against the last reviewed candidate. A moved file is listed under its old path. The integration check compares the recorded lists with the repository. A removed test, test basis file or setup file is a risk as an altered one is, so moving a test the base had asks a person.

**Limits:**

- A move by an agent writes the text again. A binary file cannot be moved, and the right to be executed is not carried to the new path.
- A name that changes only in capitals cannot be moved safely on a file system that reads both as the same.

### Unfinished work

Work that was interrupted may have cost much time and many tokens. When the process or the computer stops, or the worker runs out of its time, the next attempt of the same run goes on from the files the earlier one left, when the run is taken up or in its next round.

- **Where it is kept.** Each run has a place for its workers' directories, among the user's own application data and outside the repository: `%LOCALAPPDATA%\automa\work\<run>` on Windows, `~/Library/Application Support/automa/work/<run>` on macOS and `~/.local/share/automa/work/<run>` elsewhere. `XDG_DATA_HOME`, when set, replaces the last two. The temporary files are not used, because some systems empty them at a restart. The place follows from the identifier of the run, so the log records nothing about it.
- **A new directory for every attempt.** It gets the files of the commit and then the unfinished changes, and the worker is told that it continues its own work. The new directory is written through to the disk before the runtime records it as the one that holds the work, and the old directory is removed only after that, so an interruption during the hand-over loses nothing, also when the computer stops.
- **An earlier process that still runs keeps its own directory.** An agent process can outlive the run that started it. The runtime does not look for it and does not stop it. What it writes after the hand-over does not reach the new attempt, which has another directory. While the runtime copies from the old directory, the process can still write there, and such a write can reach the new attempt. It is then still the same worker's unfinished work, and the same rules apply to it.
- **The rules apply before the hand-over.** A protected file, a log of a run, a link or an inner repository is left as the commit has it, and the worker is told which paths were left out of the work it is given. No link is followed, and when a directory is replaced by a link while the work is read, the work is not continued. A new link or repository also keeps what the commit has under the same name in other capitals and small letters. The finished result is verified as any other.
- **No removal is carried over.** A worker names [the files to be removed](#removing-and-moving-files) only in its finished answer, so an interrupted attempt has named none. The next attempt is told that a file the earlier one meant to remove may still be there, and names every file that shall go. Files the runtime had already removed stay removed.
- **Only finished work is committed.** A time-out still uses a failed round, and the continued attempt has the full time limit.
- **Other failures discard the work:** an error of the harness, an answer that is not valid and a refused result. If a stopping session ends the harness first and the runtime has time to record that, it counts as one of these. Work whose commit was made just before an interruption, and not yet recorded, is done again.
- **Work that cannot be continued**, because it is gone, cannot be read, started from another commit or was not completely written out, starts again from the commit.
- **What is kept is removed when the run is integrated, rejected or stopped.** While another program holds the files, the run stops with a fault, and they are removed when it is taken up. Files that are read-only or closed to their owner are given access first, without following a link. On macOS, a directory its owner may not read cannot be given access in this way, and the run stops with a fault until someone has done so. A run that is never taken up has not ended, so its files stay on the computer.

The files the project ignores are part of no result. The conversation of the agent is not continued: the agent reads its files and goes on from them. The log does not say that an attempt continued earlier work, and the cost of an interrupted attempt is not known.

The agent runs no commands, so it cannot run the tests. The runtime runs the checks on the commit and gives a failure back as a new task. This costs rounds, and the logs show how many.

### What this does not cover

The harness is what keeps an agent to its file tools. The runtime verifies the directory afterwards and does not see what an agent did elsewhere on the machine if its harness let it. The checks also run code that the agent wrote, without isolation. They are [not given the runtime's environment](kernel.md#checks-and-evidence) beyond the common variables and those the policy names, but they run as the same user as the runtime and can still reach its keys in other ways. Running the worker and the checks in a container closes both, and Automa recommends it as an added safeguard when it can do so. A container is not required, because not every machine has one. An agent may run commands only inside one.

## A change to the setup

A project improves its [setup](glossary.md#projects-and-documentation) through a flow like any other change ([the goal of measuring and improving a setup](goals/a-project-can-measure-and-improve-its-setup.md)). The setup is also what a change is judged by, so two rules apply:

- A change may alter a flow, a policy or the workers only when its approved plan says so. Otherwise those files are protected.
- A person accepts the result of such a change, also when the policy is `auto`. A policy could otherwise accept its own loosening. The run itself follows the policy of the base.

## What a run teaches

Every worker of the flow, each review among them, is asked for [suggestions](glossary.md#running-a-flow) with its result, as the reviewer of the PR review flow is: what in the task, its inputs, the checks or the flow would make the work go better. The runtime keeps them in the log, and `automa inbox` lists them with the other items ([the commands](commands.md#suggestions)). A judge decides each in [the inbox flow](flows/inbox.md) ([DR-0025: A judge decides each suggestion in a flow](decisions/DR-0025-a-judge-decides-each-suggestion-in-a-flow.md)), and a suggestion that is taken up becomes a change to the setup. A project that uses Automa gets the same, because the suggestions are part of the flows it runs.

## Hard cases

Each is a test with simulated workers, in `test/change.test.ts`, `test/moved-base.test.ts`, `test/reviews.test.ts`, `test/corrections.test.ts`, `test/changed-tests.test.ts`, `test/rounds.test.ts`, `test/evidence.test.ts`, `test/mutation.test.ts` and `test/writing.test.ts`, before a real agent runs the flow. A decision request with an option that lacks arguments is refused by the kernel for every flow, and `test/run-log-schema.test.ts` has that case. The cases of [the first trial](strategy.md#the-first-trial) also apply.

| Case | Expected behavior |
|---|---|
| The implementer starts before the plan is approved | Not possible: the flow gives out no such task |
| The implementer loosens an acceptance criterion | The result is refused |
| The implementer changes the policy when the plan did not say so, or writes a log | The result is refused |
| A plan changes the setup under an `auto` policy | A person is asked to accept the result |
| The implementer adds a symbolic link or a repository inside the repository | The result is refused |
| The implementer changes nothing and answers that it is done | The task has failed |
| The implementer names a file to be removed that is not there | The task fails with the name, and nothing is committed |
| The implementer names a protected file, a log or a link to be removed | The result is refused |
| The implementer moves a file | The reviews and the judge are told that the old path is removed |
| A task names `main` as the branch to commit to | The task is refused before the worker runs |
| A change is rejected or stopped | Its branch is removed |
| A new or reworded criterion has no test that names it | The result goes back to the implementer |
| A test still names a criterion the plan retired | The result goes back to the implementer with the file |
| A rewording changes the behavior, and every test of the criterion has the text of one of the base, also under a new name | The result goes back to the implementer with those tests |
| A rewording only corrects the text, and its tests are kept | Nothing is sent back, and nobody is asked for that reason |
| A test of a retired or reworded criterion is removed or no longer names it | A judge is asked, with one risk for the criterion that names each such test |
| A plan edits a retired criterion, names one twice, rewords nothing or does nothing at all | The plan is refused before a judge is asked |
| The base moves and no longer has a criterion the plan rewords, and Git can bring the two together | The reviews run again, and the old text is given as missing |
| A review is made by the implementer's worker | The request lists it as a risk, and the policy does not accept on its own |
| One of several reviews reports a fault | The other reviews are made first, and the faults of all go back together |
| A plan review leaves out a criterion, names one it was not asked about, or gives `shown` without a file | It is asked for again with what was wrong |
| A correction leaves the files and tests of a verdict of `shown` alone | The verdict is kept and not asked for again |
| A review of a correction leaves an earlier fault unanswered | It is asked for again with what was wrong |
| A criterion is not verified, and no review reports a fault | A judge is asked, with the criterion as a risk |
| One of several reviews gives no valid result | Only that one is asked for again; at the limit of failed rounds the run stops and says which |
| The implementer and the reviewers never agree | The flow stops trying at the limit of rounds with faults and asks a judge; the policy does not accept on its own |
| The reviews report only faults the implementer was already given | A judge is asked at once, with each as a risk the worker could not correct |
| The reviews report a repeated fault and a new one | The work goes back with the new one alone |
| Failing checks have used all failed rounds but one | A fault a review reports is still sent back |
| The plan is revised after an approval | The earlier approval does not apply |
| Two changes use the same acceptance ID | The second is refused before it is integrated: the run stops, and its branch is removed |
| The base moves and touches nothing the reviews rest on | The checks run on the updated candidate, and it is integrated under the earlier reviews and acceptance |
| The base moves and touches what the reviews rest on | The checks and every review run again, and a judge is asked |
| A check fails on an updated candidate whose reviews would be carried over | The correction is reviewed and accepted anew |
| The base moves, and its policy of the flow changed | The run stops: it does not go on under a policy the base no longer has |
| The process stops while an agent writes, or the agent runs out of time | Nothing reaches the repository, and the next attempt goes on from the work that was done |
| The agent of an interrupted attempt still runs when the task is given again | The next attempt has a directory of its own, and what the earlier agent writes after the hand-over does not reach it |
| A change edits, adds or removes the vision, a goal, the milestones, the strategy or a decision record under an `auto` policy | A person is asked |
| The policy lets an agent judge, and the request lists a change to the setup, the checks or the documents that frame the work | Only a person may answer |
| The policy lets an agent judge, and the request lists another risk, such as a fault that was not corrected | The agent may answer |
| A change alters or removes a test the base had, or the configuration of the checks, under an `auto` policy | A person is asked. A test the change adds is not a risk |
| A plan names a goal that does not exist | The plan is refused before a judge is asked |
| A plan refers to a criterion or a decision that does not exist | The plan is refused before a judge is asked |
| A decision request has an option without arguments for and against | The request is refused |
| A change is started for an item that was not taken up, or that no log holds | The run stops and says which, with no task given out and no branch |
| A log of an item is removed, or an item joins the group, after the change started | The run goes on with what it recorded |
| A review of the whole change names an item the task did not list | It is not a valid result, and the reviewer is told which name |
| The project has no vision or goals | The flow runs, and the decision request says so |
| The user has uncommitted work | It is left as it is, and the integration waits |
| The base is checked out in another working tree of the repository | The files there are brought along, and uncommitted work in the way there makes the integration wait |
| Someone has the branch of the change checked out when it is removed | They keep the files and the commit, without the branch |
| A worker fails its task after it was asked to correct something | The next attempt is told both |
| The text of a planned criterion holds a heading of its own | The plan is refused before a judge is asked |
| The base already has a test or a spec that does not hold | It is not held against the change |
| A judge asks for another plan | The planner is given its last plan and every reason |
| The policy names no plan review | A judge is asked, with that as a risk |
| A review names a suggestion of its own run as repeated | It is not a valid result |
| A role has no worker | The run stops with a fault before any task, and goes on when the role has one |
| Every check ends with 0, and a test of a new criterion was skipped or did not run | The result goes back to the implementer with the criterion and its tests |
| The candidate holds a report that the check does not write anew | The report counts as missing, and the check fails |
| A new test calls the code and asserts nothing | No fault makes it fail on an assertion, and it goes back to the implementer |
| A test survives when no failed round is left | The reviews follow, and a judge is asked, with one risk for each such test |
| The work goes back while a test has survived at the limit | The implementer is given the test and its faults too |
| A new test runs only code the change did not touch | It is not decided, and a judge is asked |
| A test of the base is altered to follow a number, and survives, and the plan leaves its criteria alone | It is not sent back, and a judge is asked |
| A new test that asserts nothing names a criterion the plan leaves alone | It stands for no test of the base, and is held as any new test |
| A new test survives only faults on lines where a test of another criterion found one | It is not sent back, and a judge is asked |
| Several new tests run only files the policy leaves out | A judge is asked, with one risk that names the files and the tests |

## Left out of the first version

- Plans across several changes, and selecting the next piece of work.
- Planning again when the base moved and the change cannot be brought up to date. The run stops, and the work that was done is given up with its branch.
- Closing an item when its change is integrated, and one change for several groups of the inbox. [A change for an item](commands.md#a-change-for-an-item) says what is built.
- Investigations that end without a delivery.
- A choice between several workers for the same role. `.automa/workers.json` names one worker for each role, so the planner, the implementer and each review can already be different agents.
- Other forms of a test report than JUnit XML, and more than one check with a report. [Evidence from the tests](#evidence-from-the-tests) says what is built.
- Help to write a first vision and first goals. An agent can ask and suggest, and only the owner can state them.
- A container for the worker and the checks, and with it an agent that runs commands. [What this does not cover](#what-this-does-not-cover) says what is open until then.
- A limit on what a run may cost, and numbers across runs. What a task used is in the log when its harness reported it, and `automa runs` shows the sum for a run. A task that was stopped or ran out of time records none.

## Order of the work

1. The format of a spec and its acceptance criteria. Done on December 25, 2026: [the format of a spec](formats/spec.md), tried on two capabilities of Automa in `docs/specs/`.
2. The whole basis in a decision request. Done on December 25, 2026 for the PR review flow: arguments for and against each option, the titles of the commits, the policy and the changes. The reviewer now gets the results of the checks. The runtime writes out what a plan refers to when there is a plan, in step 4.
3. A worker that writes: a directory of its own, what it may change, and the commit by the runtime. Done on December 26, 2026 with a simulated agent: [how a worker writes](#how-a-worker-writes). The adapters refuse such a task until step 5.
4. The flow with simulated workers and the hard cases. Done on December 26, 2026: `src/flows/change.ts`, with [the spec](specs/change-flow.md).
5. Writing with the adapters for OpenCode and Claude Code, and the cost of a task in the log. Done on December 27, 2026: [a task that lets a worker write](adapters.md#a-task-that-lets-a-worker-write). In a trial that day, an agent in each harness changed a file and added a test in a small repository, and the runtime committed both; Claude Code with Sonnet 5.6 reported $0.047 for it and OpenCode with DeepSeek 4.1 Flash $0.001. The trial did not have an agent try to run a command or to write outside its directory, so that the tools are withheld is shown by what each adapter passes to its harness, which the tests check.
6. A small real change to Automa, made through the flow. Done on December 28, 2026, in the run `cdeda6a7`, whose log gives its times in UTC and therefore says December 27: a review that a later run has decided is now listed as superseded ([the list of runs](specs/runs.md)). From now on, a change to Automa's accepted behavior takes the flow, and what is awkward in use is corrected before more is built.

### The first real change

| Step | Who | Time | Result |
|---|---|---|---|
| The plan | Claude Code with Opus 5.6 | 78 seconds | Seven acceptance criteria and four alternatives that were not chosen |
| The approval of the plan | A person | | Approved |
| The criteria written into a new spec | The runtime | 1 second | `docs/specs/runs.md` |
| The work | Claude Code with Sonnet 5.6 | 110 seconds | Six files, with a new module and a new file of tests |
| The verification | The runtime | 4 seconds | Every criterion has a test, and no test the base had, test basis, setup or framing document was changed |
| The checks | The runtime | 4 minutes | Both passed, in the first round |
| The review | Claude Code with Opus 5.6 | 32 seconds | No fault, two remarks |
| The acceptance | The policy | | No risk was listed |
| The integration | The runtime | 1 second | The base branch moved, and the branch of the change was removed |

From the approval of the plan to the integration it took six and a half minutes, and the harness reported $2.33 for the three tasks. The implementer said in its answer that it had not been able to run the tests or the type check. One run is one run: it shows that the flow holds together with real agents on a small change, and nothing about how often a first round passes.

What the run showed that is not solved:

- The run of an integrated change is recorded in a log that the flow does not commit. A person committed it afterwards.
- The two remarks of the reviewer were not acted on by anyone, because the flow sends only faults back to the implementer.
- The planner had to search for the specs and their acceptance IDs, and for example runs, and said so in two suggestions. It is now given [a list of the specs](#the-flow); example runs it still has to search for.
