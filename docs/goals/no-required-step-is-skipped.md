# No required step of a flow is skipped

**Status: draft.** Written on December 23, 2026 as a proposal. Only the owner states a goal; this text stands until the owner confirms or changes it.

**Who wants it:** Developers and judges who accept work they did not watch being done, and a software factory that runs changes without a person present.

**Why:** Tests check the code. They do not show how the work was done: whether the plan was approved before the code was written, or whether the result was accepted before it landed. An agent that is told to perform a step can leave it out.

**Success:** A run cannot reach its accepted state when a required step was skipped or taken out of order, whoever did the work. For a change that is about to be integrated, a project can run one check and learn which run of which flow produced it, and the check refuses a change that no run accepted. The check gives the same answer for a person and for an agent.
