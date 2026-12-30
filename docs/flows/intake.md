<!-- Generated from src/flows/intake.ts by `npm run docs`. Do not edit. -->
# The intake flow

Puts one item into the inbox. Flow `intake`, version 1.

```mermaid
flowchart TB
  recording["Runtime: records the item, unless it says it repeats something that no log holds"]
  recorded(["recorded"])
  refused(["refused"])
  recording -- "in order" --> recorded
  recording -- "not in order" --> refused
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class recording runtime
```

A person or a program puts in an idea, a task, an issue or a learning. No judge is asked and no worker takes part, so the flow has no policy. [The commands](../commands.md#the-inbox) shows the use, and [The inbox](../specs/inbox.md) states the behavior.
