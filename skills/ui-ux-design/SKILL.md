---
name: ui-ux-design
description: >-
  Review or improve one interface task, screen or interaction. Use for usability
  critiques, screenshots, design references, comparison flows and Obsidian layouts
  including Bases and scoped CSS. Use for iOS, iPadOS, macOS and watchOS
  reviews against Apple’s Human Interface Guidelines (HIG), including Liquid Glass. This skill does not cover Bases file syntax.
  Skip for implementation-only work with no design decision.
---

# UI design review

Name the task and the obstacle. Start with the smallest change that lets someone finish the task.
A request for critique does not authorise implementation.

## Choose a reference

| Question | Read |
|---|---|
| Reviewing an app for an Apple platform or checking a HIG claim? | [Apple review](references/apple.md) |
| What makes the next action hard to find? | [Hierarchy and feedback](references/principles.md) |
| What changes in a form, comparison or queue? | [Screen patterns](references/patterns.md) |
| Can a native Base replace the custom layout? | [Obsidian views and CSS](references/obsidian.md) |
| Which interaction or typography idea is worth testing? | [Reference ledger](references/inspiration-ledger.md) |
| Can the user finish and recover? | [Verification checklist](references/audit-checklist.md) |
| Does the change span several screens? | [Redesign brief](resources/redesign-brief.md) |

## Review one task

1. Describe the starting state, intended action and expected result.
2. Identify the first point where the user must guess. Separate visible evidence from assumptions.
3. Try the platform’s existing controls first. Compare alternatives only when they change the workflow.
4. State the recommendation, its cost and how to check it. For implementation, follow the platform’s own guidance.
5. Check the changed path and relevant failure states. A screenshot cannot prove timing, focus order or recovery.

## Handle references

Inspect still images directly. Do not copy private screenshots into the repository.
Record a reusable observation with its public source and a test. Omit local paths and identifying details.
For approved video excerpts only, [extract frames](scripts/extract-frames.sh) from the supplied video.
The script writes into the repository. Check publication rights and existing filenames first.
A reference does not authorise a download, dependency, installation or deployment.
