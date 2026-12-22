---
name: root-cause
description: Investigate an observed failure, regression, or recurring incident. Use when asked why something broke; not to critique a proposal or pick between designs.
---

# Root Cause

## Workflow

1. **Stabilize first.** If a live incident still needs mitigation, help restore service first and preserve evidence for later.
2. **Define the failure.** State expected vs. observed behavior, impact, and scope. Separate observations from the reporter's diagnosis.
3. **Bound the change.** Identify last known good and first known bad, if available. Compare what changed and what stayed the same, citing paths, timestamps, commits, or command output.
4. **Run the cheapest discriminating check.** Pick a known-good comparison, minimal reproduction, or timeline check. State what outcome would disprove your leading explanation before running it.
5. **Explain the mechanism.** State what condition allowed which trigger to produce the failure, separating root condition from immediate trigger. If evidence cannot distinguish causes, say so and name the next discriminating check.
6. **Recommend the smallest fix.** Prevent recurrence and name how to verify it. Distinguish immediate mitigation from fixing the underlying condition.

## Hard rules

- Report the finding or uncertainty first, then evidence, remaining check (if any), and proposed fix.
- Describe what the system allowed, not who to blame.
- Never claim a root cause without evidence that rules out competing explanations.
