<!-- Generated from src/flows/pr-review.ts by `npm run docs`. Do not edit. -->
# The PR review flow

Reviews a candidate against its base without changing it. Flow `pr-review`, version 12.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: records the candidate and the base"]
  testing["testing<br>Runtime: runs the required checks"]
  reviewing["reviewing<br>Worker: reviews the changes, read-only"]
  publishingCandidate["publishingCandidate<br>Runtime: publishes the candidate"]
  publishingQuestion["publishingQuestion<br>Runtime: publishes the question"]
  deciding{{"deciding<br>Judge: approves or rejects"}}
  confirming["confirming<br>Runtime: confirms what was approved"]
  publishing["publishing<br>Runtime: publishes the approval to the host, once"]
  publishingOutcome["publishingOutcome<br>Runtime: publishes how the run ended"]
  approved(["approved"])
  rejected(["rejected"])
  stopped(["stopped"])
  recording -- "1: recorded" --> testing
  testing -- "2: every check passed" --> reviewing
  testing -- "3: check failed" --> publishingOutcome
  testing -- "4: check failed" --> rejected
  reviewing -- "5: show candidate" --> publishingCandidate
  reviewing -- "6: to publish" --> publishingQuestion
  reviewing -- "7: a valid review" --> deciding
  reviewing -- "8: no review, again" --> reviewing
  reviewing -- "9: no review, limit" --> publishingOutcome
  reviewing -- "10: no review, limit" --> stopped
  publishingCandidate -- "11: to publish" --> publishingQuestion
  publishingCandidate -- "12: published" --> deciding
  publishingQuestion -- "13: published" --> deciding
  deciding -- "14: approve" --> confirming
  deciding -- "15: reject" --> publishingOutcome
  deciding -- "16: reject" --> rejected
  confirming -- "17: unchanged" --> publishing
  confirming -- "18: changed" --> testing
  publishing -- "19: published" --> publishingOutcome
  publishing -- "20: published" --> approved
  publishingOutcome -- "21: approved" --> approved
  publishingOutcome -- "22: rejected" --> rejected
  publishingOutcome -- "23: stopped" --> stopped
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,testing,publishingCandidate,publishingQuestion,confirming,publishing,publishingOutcome runtime
  class reviewing worker
  class deciding judge
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | records the commits of the candidate and the base, and reads the policy from the base |
| testing | Runtime | runs the required checks on the candidate and records the evidence |
| reviewing | Worker | reviews the changes of the candidate, read-only |
| publishingCandidate | Runtime | publishes the candidate to the host, once |
| publishingQuestion | Runtime | publishes the question to the host, once |
| deciding | Judge | approves or rejects from a decision request |
| confirming | Runtime | confirms that the content of the candidate and the policy are what was approved |
| publishing | Runtime | publishes the approval to the host, once |
| publishingOutcome | Runtime | publishes how the run ended to the host, once |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded | testing |
| 2 | testing | every check passed | reviewing |
| 3 | testing | a required check failed, and the policy names a host for how a run ended | publishingOutcome |
| 4 | testing | a required check failed | rejected |
| 5 | reviewing | a valid review, and the policy names a host for candidates | publishingCandidate |
| 6 | reviewing | a valid review, a judge is to be asked, and the policy names a host for the question | publishingQuestion |
| 7 | reviewing | a valid review of the candidate | deciding |
| 8 | reviewing | no valid review, attempts left | reviewing |
| 9 | reviewing | no valid review, attempt limit reached, and the policy names a host for how a run ended | publishingOutcome |
| 10 | reviewing | no valid review, attempt limit reached | stopped |
| 11 | publishingCandidate | published, a judge is to be asked, and the policy names a host for the question | publishingQuestion |
| 12 | publishingCandidate | published | deciding |
| 13 | publishingQuestion | published | deciding |
| 14 | deciding | approve | confirming |
| 15 | deciding | reject, and the policy names a host for how a run ended | publishingOutcome |
| 16 | deciding | reject | rejected |
| 17 | confirming | unchanged | publishing |
| 18 | confirming | changed: the approval does not apply | testing |
| 19 | publishing | published, and the policy names a host for how a run ended | publishingOutcome |
| 20 | publishing | published | approved |
| 21 | publishingOutcome | published, approved | approved |
| 22 | publishingOutcome | published, rejected | rejected |
| 23 | publishingOutcome | published, stopped | stopped |

The reviewer reports findings. A finding is a fault, when something is wrong and should be corrected before the candidate is integrated, or a remark, for anything else worth saying. Only a fault is a risk: it turns the recommendation to reject and keeps the policy from deciding. Remarks are shown to the judge and change nothing.

A policy that names a host under `questionHost` has the question published before a judge is asked, one under `candidateHost` the candidate before it is decided, and one under `outcomeHost` how the run ended as the last step. Where the approval goes is said by `host`. [Publishing to a host](../specs/publishing.md) states the behavior.

A project sets the policy of this flow in `.automa/policies/pr-review.json`. The run reads it from the base, never from the candidate. [pr-review-policy.schema.json](../formats/pr-review-policy.schema.json) describes the file.
