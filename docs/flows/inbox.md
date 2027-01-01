<!-- Generated from src/flows/inbox.ts by `npm run docs`. Do not edit. -->
# The inbox flow

Lets a judge decide whether an item of the inbox becomes work. Flow `inbox`, version 1.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: reads the policy from the base"]
  reading["reading<br>Runtime: reads the item from the logs"]
  deciding{{"deciding<br>Judge: takes up, drops or puts off"}}
  taken-up(["taken-up"])
  dropped(["dropped"])
  put-off(["put-off"])
  stopped(["stopped"])
  recording -- "1: recorded" --> reading
  reading -- "2: open" --> deciding
  reading -- "3: not open" --> stopped
  deciding -- "4: take up" --> taken-up
  deciding -- "5: drop" --> dropped
  deciding -- "6: put off" --> put-off
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,reading runtime
  class deciding judge
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | reads the policy of the inbox from the base |
| reading | Runtime | reads the item and those that say the same from the logs, and finds out whether they can be decided |
| deciding | Judge | takes up, drops or puts off from a decision request |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded | reading |
| 2 | reading | open, and no judge is asked yet | deciding |
| 3 | reading | not found, decided, or waiting for a judge | stopped |
| 4 | deciding | take up | taken-up |
| 5 | deciding | drop | dropped |
| 6 | deciding | put off | put-off |

The judge takes a group of items up, drops it or puts it off. The runtime recommends nothing, because it cannot tell what is worth doing, so a judge is always asked. A project says who may answer in `.automa/policies/inbox.json`, which the run reads from the base. [inbox-policy.schema.json](../formats/inbox-policy.schema.json) describes the file. [The commands](../commands.md#deciding-an-item) shows the use, and [The inbox](../specs/inbox.md) states the behavior.
