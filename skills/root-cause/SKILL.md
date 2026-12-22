---
name: root-cause
description: Diagnose an observed failure or regression. Test competing causes against evidence. Not for predicting risks, reviewing a diff or deciding whether a constraint is real.
---

# Root Cause

## Workflow

1. **Stabilize first.** If a live incident still needs mitigation, help restore service first and preserve evidence for later.
2. **Define the failure.** State expected vs. observed behavior, impact, and scope. Separate observations from the reporter's diagnosis.
3. **Bound the change.** Identify last known good and first known bad, if available. Compare what changed and what stayed the same, citing paths, timestamps, commits, or command output.
4. **Get one command that fails on this exact failure.** Run it before you form a theory, and keep its output.
   It must show the reported symptom, not a nearby error. Make it fast and repeatable.
   Run it against a safe target, so that it cannot overwrite evidence or deliver output. For an intermittent failure, loop it and record the rate.
   If you cannot build one, say what you tried and work from logs or a timeline. Then mark the cause as less certain.
5. **Run the cheapest discriminating check.** List the competing causes and what each one predicts. Pick a known-good comparison, minimal reproduction, or timeline check. State what outcome would disprove your leading explanation before running it.
6. **Explain the mechanism.** State what condition allowed which trigger to produce the failure, separating root condition from immediate trigger. If evidence cannot distinguish causes, say so and name the next discriminating check.
7. **Recommend the smallest fix.** Prevent recurrence. Verify it with the command from step 4, which must now pass. Distinguish immediate mitigation from fixing the underlying condition.

## Example: eleven failures on macOS

**Plausible but wrong:** “All eleven failures need a Linux sandbox. Skip them on macOS.”

**Supported:** “Running with the canonical temporary path cleared four failures, not eleven.
Those four compared or matched different spellings of the same path.
For the remaining seven, inspect the refusal before changing the confirmation rules.
The external provider cannot run Bash without folder masking, even after confirmation.
Test confirmation with an allowed provider. Keep a separate test that requires refusal without masking.”

This distinguishes a path mismatch from a guard working as designed. Neither result justifies weakening the guard.

## Hard rules

- Report the finding or uncertainty first, then evidence, remaining check (if any), and proposed fix.
- Describe what the system allowed, not who to blame.
- Never claim a root cause without evidence that rules out competing explanations.
