# Verify the interaction

Follow the [task](../SKILL.md) from entry to completion. Record the observed result.
Mark checks that need a live interface as unverified when only a screenshot is available.

## Task and recovery

- Can the reader identify the next action or answer without decoding repeated badges?
- Can the reader distinguish loading, empty, filtered, failed and completed states?
- Do labels identify the affected records and the consequence of a bulk action?
- Does recovery preserve input, selection and position? Check undo after automatic advance.
- Can a reader distinguish similar titles without opening each record? Check text and media cropping.

## Access and layout

Use the [WCAG 2.2 reference](https://www.w3.org/WAI/WCAG22/quickref/) for web checks.
Use platform accessibility tools for native controls. Do not claim conformance from a visual review.

- Check keyboard navigation, visible focus, dismissal and focus return. Verify names, roles and reading order with a screen reader.
- Check narrow widths and the largest supported text size. Preserve access to actions without relying on hover.
- Test both appearances. Check contrast against the actual background: 4.5:1 for normal text and 3:1 for large text.
  Check 3:1 for required control boundaries and meaningful graphics. Pair colour with another cue.
- Check reduced motion. Verify that progress and state changes remain clear without animation.

For an Obsidian view, also run the [native fallback checks](obsidian.md#when-a-css-snippet-is-justified).
