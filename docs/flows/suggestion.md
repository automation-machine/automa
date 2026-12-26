<!-- Generated from src/flows/suggestion.ts by `npm run docs`. Do not edit. -->
# The suggestion flow

Lets a judge decide whether the project acts on a suggestion a worker made. Flow `suggestion`, version 2.

```mermaid
flowchart TB
  reading["Runtime: reads the suggestion and those that say the same from the logs, and finds out whether they were decided before"]
  deciding{{"Judge: accepts or rejects from a decision request"}}
  accepted(["accepted"])
  rejected(["rejected"])
  stopped(["stopped"])
  reading -- "found, and not decided before" --> deciding
  reading -- "not found, or decided before" --> stopped
  deciding -- "accept" --> accepted
  deciding -- "reject" --> rejected
  classDef runtime fill:#bfdbfe,color:#000
  classDef worker fill:#fde68a,color:#000
  classDef judge fill:#fecaca,color:#000
  class reading runtime
  class deciding judge
```

A suggestion is what a worker says would make its kind of task go better. The runtime recommends nothing, because it cannot tell a good suggestion from a poor one, so a judge is always asked, and a suggestion is decided once. [The commands](../commands.md#suggestions) shows how a suggestion is listed and decided, and [Suggestions](../specs/suggestions.md) states the behavior.
