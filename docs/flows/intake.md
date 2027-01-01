<!-- Generated from src/flows/intake.ts by `npm run docs`. Do not edit. -->
# The intake flow

Puts one item into the inbox. Flow `intake`, version 1.

A diagram holds little text. A step has its name and a few words, and a line has a number and a few words. The tables under a diagram say in full what each step does and when a run takes each line.

```mermaid
flowchart TB
  recording["recording<br>Runtime: records the item"]
  recorded(["recorded"])
  refused(["refused"])
  recording -- "1: in order" --> recorded
  recording -- "2: not in order" --> refused
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording runtime
```

| Step | Who | What it does |
|---|---|---|
| recording | Runtime | records the item, unless it says it repeats something that no log holds |

| | From | When | To |
|---|---|---|---|
| 1 | recording | in order | recorded |
| 2 | recording | not in order | refused |

A person or a program puts in an idea, a task, an issue or a learning. No judge is asked and no worker takes part, so the flow has no policy. [The commands](../commands.md#the-inbox) shows the use, and [The inbox](../specs/inbox.md) states the behavior.
