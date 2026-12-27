<!-- Generated from src/flows/pr-review.ts by `npm run docs`. Do not edit. -->
# The PR review flow

Reviews a candidate against its base without changing it. Flow `pr-review`, version 10.

```mermaid
flowchart TB
  recording["Runtime: records the commits of the candidate and the base, and reads the policy from the base"]
  testing["Runtime: runs the required checks on the candidate and records the evidence"]
  reviewing["Worker: reviews the changes of the candidate, read-only"]
  deciding{{"Judge: approves or rejects from a decision request"}}
  confirming["Runtime: confirms that the content of the candidate and the policy are what was approved"]
  publishing["Runtime: publishes the approval to the host, once"]
  approved(["approved"])
  rejected(["rejected"])
  stopped(["stopped"])
  recording -- "recorded" --> testing
  testing -- "every check passed" --> reviewing
  testing -- "a required check failed" --> rejected
  reviewing -- "a valid review of the candidate" --> deciding
  reviewing -- "no valid review, attempts left" --> reviewing
  reviewing -- "no valid review, attempt limit reached" --> stopped
  deciding -- "approve" --> confirming
  deciding -- "reject" --> rejected
  confirming -- "unchanged" --> publishing
  confirming -- "changed: the approval does not apply" --> testing
  publishing -- "published" --> approved
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,testing,confirming,publishing runtime
  class reviewing worker
  class deciding judge
```

The reviewer reports findings. A finding is a fault, when something is wrong and should be corrected before the candidate is integrated, or a remark, for anything else worth saying. Only a fault is a risk: it turns the recommendation to reject and keeps the policy from deciding. Remarks are shown to the judge and change nothing.

A project sets the policy of this flow in `.automa/policies/pr-review.json`. The run reads it from the base, never from the candidate. [pr-review-policy.schema.json](../formats/pr-review-policy.schema.json) describes the file.
