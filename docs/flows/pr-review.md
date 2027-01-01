<!-- Generated from src/flows/pr-review.ts by `npm run docs`. Do not edit. -->
# The PR review flow

Reviews a candidate against its base without changing it. Flow `pr-review`, version 11.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: records the candidate and the base"]
  testing["testing<br>Runtime: runs the required checks"]
  reviewing["reviewing<br>Worker: reviews the changes, read-only"]
  deciding{{"deciding<br>Judge: approves or rejects"}}
  confirming["confirming<br>Runtime: confirms what was approved"]
  publishing["publishing<br>Runtime: publishes the approval to the host, once"]
  approved(["approved"])
  rejected(["rejected"])
  stopped(["stopped"])
  recording -- "1: recorded" --> testing
  testing -- "2: every check passed" --> reviewing
  testing -- "3: check failed" --> rejected
  reviewing -- "4: a valid review" --> deciding
  reviewing -- "5: no review, again" --> reviewing
  reviewing -- "6: no review, limit" --> stopped
  deciding -- "7: approve" --> confirming
  deciding -- "8: reject" --> rejected
  confirming -- "9: unchanged" --> publishing
  confirming -- "10: changed" --> testing
  publishing -- "11: published" --> approved
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,testing,confirming,publishing runtime
  class reviewing worker
  class deciding judge
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | records the commits of the candidate and the base, and reads the policy from the base |
| testing | Runtime | runs the required checks on the candidate and records the evidence |
| reviewing | Worker | reviews the changes of the candidate, read-only |
| deciding | Judge | approves or rejects from a decision request |
| confirming | Runtime | confirms that the content of the candidate and the policy are what was approved |
| publishing | Runtime | publishes the approval to the host, once |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded | testing |
| 2 | testing | every check passed | reviewing |
| 3 | testing | a required check failed | rejected |
| 4 | reviewing | a valid review of the candidate | deciding |
| 5 | reviewing | no valid review, attempts left | reviewing |
| 6 | reviewing | no valid review, attempt limit reached | stopped |
| 7 | deciding | approve | confirming |
| 8 | deciding | reject | rejected |
| 9 | confirming | unchanged | publishing |
| 10 | confirming | changed: the approval does not apply | testing |
| 11 | publishing | published | approved |

The reviewer reports findings. A finding is a fault, when something is wrong and should be corrected before the candidate is integrated, or a remark, for anything else worth saying. Only a fault is a risk: it turns the recommendation to reject and keeps the policy from deciding. Remarks are shown to the judge and change nothing.

A project sets the policy of this flow in `.automa/policies/pr-review.json`. The run reads it from the base, never from the candidate. [pr-review-policy.schema.json](../formats/pr-review-policy.schema.json) describes the file.
