<!-- Generated from src/flows/inbox.ts by `npm run docs`. Do not edit. -->
# The inbox flow

Lets a judge decide whether an item of the inbox becomes work. Flow `inbox`, version 1.

```mermaid
flowchart TB
  recording["Runtime: reads the policy of the inbox from the base"]
  reading["Runtime: reads the item and those that say the same from the logs, and finds out whether they can be decided"]
  deciding{{"Judge: takes up, drops or puts off from a decision request"}}
  taken-up(["taken-up"])
  dropped(["dropped"])
  put-off(["put-off"])
  stopped(["stopped"])
  recording -- "recorded" --> reading
  reading -- "open, and no judge is asked yet" --> deciding
  reading -- "not found, decided, or waiting for a judge" --> stopped
  deciding -- "take up" --> taken-up
  deciding -- "drop" --> dropped
  deciding -- "put off" --> put-off
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,reading runtime
  class deciding judge
```

The judge takes a group of items up, drops it or puts it off. The runtime recommends nothing, because it cannot tell what is worth doing, so a judge is always asked. A project says who may answer in `.automa/policies/inbox.json`, which the run reads from the base. [inbox-policy.schema.json](../formats/inbox-policy.schema.json) describes the file. [The commands](../commands.md#deciding-an-item) shows the use, and [The inbox](../specs/inbox.md) states the behavior.
