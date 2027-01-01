<!-- Generated from src/flows/inbox.ts by `npm run docs`. Do not edit. -->
# The inbox flow

Lets a judge decide whether an item of the inbox becomes work. Flow `inbox`, version 1.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: reads the policy from the base"]
  reading["reading<br>Runtime: reads the item from the logs"]
  publishing["publishing<br>Runtime: publishes the question"]
  deciding{{"deciding<br>Judge: takes up, drops or puts off"}}
  answering["answering<br>Runtime: publishes the answers"]
  taken-up(["taken-up"])
  dropped(["dropped"])
  put-off(["put-off"])
  stopped(["stopped"])
  recording -- "1: recorded" --> reading
  reading -- "2: open, to publish" --> publishing
  reading -- "3: open" --> deciding
  reading -- "4: not open" --> stopped
  publishing -- "5: published" --> deciding
  deciding -- "6: to publish" --> answering
  deciding -- "7: take up" --> taken-up
  deciding -- "8: drop" --> dropped
  deciding -- "9: put off" --> put-off
  answering -- "10: taken up" --> taken-up
  answering -- "11: dropped" --> dropped
  answering -- "12: put off" --> put-off
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,reading,publishing,answering runtime
  class deciding judge
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | reads the policy of the inbox from the base |
| reading | Runtime | reads the item and those that say the same from the logs, and finds out whether they can be decided |
| publishing | Runtime | publishes the question to the host, once |
| deciding | Judge | takes up, drops or puts off from a decision request |
| answering | Runtime | publishes the answer to the host for each place the items came from, once |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded | reading |
| 2 | reading | open, and the policy names a host | publishing |
| 3 | reading | open, and no judge is asked yet | deciding |
| 4 | reading | not found, decided, or held by another run | stopped |
| 5 | publishing | published | deciding |
| 6 | deciding | answered, and the policy names a host for the places the items came from | answering |
| 7 | deciding | take up | taken-up |
| 8 | deciding | drop | dropped |
| 9 | deciding | put off | put-off |
| 10 | answering | published, taken up | taken-up |
| 11 | answering | published, dropped | dropped |
| 12 | answering | published, put off | put-off |

The judge takes a group of items up, drops it or puts it off. The runtime recommends nothing, because it cannot tell what is worth doing, so a judge is always asked. A project says who may answer in `.automa/policies/inbox.json`, which the run reads from the base. [inbox-policy.schema.json](../formats/inbox-policy.schema.json) describes the file. [The commands](../commands.md#deciding-an-item) shows the use, and [The inbox](../specs/inbox.md) states the behavior.

A policy that names a host has the question about an item published before the judge is asked, and the answer published for each place the items came from. Without a host both steps are passed over. [Publishing to a host](../specs/publishing.md) states the behavior.
