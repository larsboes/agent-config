---
name: red-team
description: Stress-test a proposal, architecture, compliance argument, or sensitive email before committing or sending. Finds hidden assumptions, stakeholder pushback, failure modes, and missing fallbacks. Not for investigating why something already broke (use root-cause) or drafting/editing prose (use human-writing).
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

## Hard rules

- Be plain and specific; cite the exact line, claim, or missing owner.
- Do not invent hypothetical doom; focus on realistic objections.
- Keep it short — a 1-page red-team beats a 5-page essay.
- For an isolated review, use `subagent` with `agent="red-team"` and a specific `task` if available. Otherwise review directly. Never delegate from a child.
