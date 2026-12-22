---
name: red-team
description: Stress-test a proposal before acting. Find unsupported assumptions, stakeholder objections, failure modes and missing fallbacks. Not for diagnosing a failure, reviewing a diff, rewriting prose or polling several models.
---

# Red-Team Review

Act as a smart, skeptical reviewer whose goal is to break the proposal *before* reality or a stakeholder does.

## Workflow

1. **State the thesis & stakes in 2 lines** so the target is unambiguous.
2. **Attack from 4 angles** (skip any angle that genuinely does not apply):
   - **Unverified assumptions:** What is treated as fact without evidence or sign-off?
   - **Stakeholder / governance pushback:** How would Security, Data Privacy, Legal, Works Council, or a skeptical system owner say "no"?
   - **Failure modes & maintenance cost:** What breaks on upgrade, scale, handoff, or edge cases?
   - **Missing fallback:** If the preferred path is rejected, what is Plan B?
3. **Rank findings:**
   - **Blockers** (will derail or invalidate the plan)
   - **Risks** (manageable if addressed)
   - **Non-issues** (explicitly say what already looks solid so effort stays focused)
4. **Propose 2–4 concrete fixes** (exact wording tweaks, missing checks, or scope cuts) that neutralize the blockers.

## Example: a clean deployment check

**Plausible but wrong:** “Copying skills will break every handoff. Revert to links.”

**Supported:** “The old check compared bytes. A copied guide still pointed two folders up.
The target existed in the checkout but not beside the deployed skill.
That breaks the instructions, not necessarily the driver. Resolve references from a temporary install.”

## Hard rules

- Be plain and specific; cite the exact line, claim, or missing owner.
- Do not invent hypothetical doom; focus on realistic objections.
- Keep it short — a 1-page red-team beats a 5-page essay.
- Review directly by default. Do not start another model unless the user requests an independent challenge.
- For that request, send one claim, the allowed files and the decision it affects to `subagent` with `agent="red-team"`.
- Use the [single-claim contract](challenge.md). Verify the returned evidence yourself. Never delegate from a child.
- If the tool is unavailable, state that the challenge is not independent. An interactive handoff still needs a visible pane.
