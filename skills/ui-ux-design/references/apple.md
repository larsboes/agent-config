# Review an Apple interface

Use this guide for apps on Apple platforms and explicit Human Interface Guidelines (HIG) checks.
A website viewed on an iPhone does not need an Apple review by default.

1. Identify the [task](../SKILL.md#review-one-task), target platform and observed obstacle.
2. Read the project's design rules. Keep them separate from Apple guidance.
3. Open the most specific page below. Read only the relevant section and platform exceptions.
4. Open another page only if it could change the recommendation.

## Choose a page

| Question | Apple HIG in Markdown |
|---|---|
| Does this control switch views or start a task? | [Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars.md) · [Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars.md) |
| Where does selection or dismissal lead? | [Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars.md) · [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets.md) |
| Is the action clear? | [Buttons](https://developer.apple.com/design/human-interface-guidelines/buttons.md) |
| Does Liquid Glass obscure content? | [Materials](https://developer.apple.com/design/human-interface-guidelines/materials.md) |
| What breaks at larger text sizes or narrower widths? | [Typography](https://developer.apple.com/design/human-interface-guidelines/typography.md) · [Layout](https://developer.apple.com/design/human-interface-guidelines/layout.md) |
| Can people perceive and operate the control? | [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility.md) |
| Does the task fit the device? | [iOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-ios.md) · [iPadOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-ipados.md) · [macOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-macos.md) · [watchOS](https://developer.apple.com/design/human-interface-guidelines/designing-for-watchos.md) |

For other topics, start with the [HIG index](https://developer.apple.com/design/human-interface-guidelines.md).
Send only public Apple URLs or topic names to lookup tools. Keep screenshots and project details out of queries.

## Report the finding

- **Observation:** Describe what the screen or code shows and how it affects the task.
- **Apple guidance:** Cite the page and section you read. Link the public page without the `.md` suffix.
  Preserve platform limits and exceptions. Do not turn a suggestion into a requirement.
- **Design judgment:** Explain your proposed change and its cost. Name any conflict with the project's rules.
- **Check:** Give one way to [test the result](audit-checklist.md). Mark untested behavior as unverified.

If you cannot read the relevant passage, say “Apple guidance unverified.” Do not cite from memory.
Continue with the observed problem and your design judgment.
