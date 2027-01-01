<!-- Generated from src/flows/place.ts by `npm run docs`. Do not edit. -->
# The place flow

Lets a judge decide where an item that was taken up stands in the order of the work. Flow `place`, version 1.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: reads the policy from the base"]
  reading["reading<br>Runtime: reads the milestones and the item"]
  deciding{{"deciding<br>Judge: places the item or leaves it"}}
  placed(["placed"])
  left(["left"])
  stopped(["stopped"])
  recording -- "1: recorded" --> reading
  reading -- "2: can be given" --> deciding
  reading -- "3: cannot be given" --> stopped
  deciding -- "4: place" --> placed
  deciding -- "5: leave" --> left
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording,reading runtime
  class deciding judge
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | reads the policy of the place flow from the base |
| reading | Runtime | reads the milestones from the base and the item from the logs, and finds out whether the place can be given |
| deciding | Judge | places the item or leaves it as it is, from a decision request |

| | From | When | To |
|---|---|---|---|
| 1 | recording | recorded | reading |
| 2 | reading | can be given | deciding |
| 3 | reading | cannot be given | stopped |
| 4 | deciding | place | placed |
| 5 | deciding | leave | left |

The judge places the item as proposed or leaves it as it is. The runtime recommends nothing, because it cannot tell what comes first, so a judge is always asked. A project says who may answer in `.automa/policies/place.json`, which the run reads from the base. [place-policy.schema.json](../formats/place-policy.schema.json) describes the file. [The commands](../commands.md#the-order-of-the-work) shows the use, and [Milestones and the next work](../specs/milestones.md) states the behavior.
