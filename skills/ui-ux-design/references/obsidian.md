# Obsidian views and CSS

Start with the question the reader wants to answer. Use the existing note properties as the data source.
Keep a direct link to the owner so the note still works without the view.

## Choose a view

| Task | Native option | Check first |
|---|---|---|
| Compare records or edit a property | [Table](https://help.obsidian.md/bases/views/table) | Put the identifying column first. Try row height before shrinking text. A column summary covers visible rows. |
| Find one note in a short queue | [List](https://help.obsidian.md/bases/views/list) | Show only the title and the field that changes the choice. Check the narrowest pane. |
| Recognise an item by its image | [Cards](https://help.obsidian.md/bases/views/cards) | Choose the image property and card size. Use Contain for documents. Cover can crop identifiers. Check a missing image. |
| Show the same collection in several notes | [Embed a named view](https://help.obsidian.md/bases/create-base) | Reuse `![[Review.base#Open]]`. Check the embed and the standalone Base. |
| Show related records for each host note | [Contextual filters](https://help.obsidian.md/bases/syntax) | In an embed, `this` refers to the host. In a sidebar it follows the active file. Standalone it refers to the Base. |

Use an `obsidian-bases` skill, if one is installed, for file syntax and validation.
A Base starts with every file. Limit the collection before defining individual [views](https://help.obsidian.md/bases/views).
Filters control presentation, not access. Follow the vault’s access rules even when a view hides a file.

## Example: one queue, two views

In a disposable test vault, create two Markdown notes under `Examples`.
Give one `status: open` and the other `status: done`. Save this as `Review.base`:

```yaml
filters:
  and:
    - file.inFolder("Examples")
    - file.ext == "md"
views:
  - type: list
    name: Open
    filters:
      and:
        - status == "open"
    order:
      - file.name
  - type: table
    name: All
    order:
      - file.name
      - status
```

Open **All** and mark the first note done. **Open** should now be empty. **All** should still show both notes.
Clear one status. The record should remain visible in **All** for correction.
Map the example to the owner’s existing schema. Do not add a second status field or a manual queue.

## When a CSS snippet is justified

1. Identify a visible defect that remains after changing the native view settings.
2. Check the theme and [documented variables](https://docs.obsidian.md/css) before targeting an internal element.
   For text, start with [typography variables](https://docs.obsidian.md/css/typography).
   Preserve the user’s font size. Check wrapping before adjusting line height.
3. Scope a [CSS snippet](https://help.obsidian.md/snippets) to an opt-in note class.
   For example, set the host note’s [cssclasses list](https://help.obsidian.md/properties) to include `review-queue`.
   Confirm where the class appears in the rendered view. Do not assume it applies to a standalone Base.
4. Keep filtering, ordering and meaning in the Base. Never hide sensitive information or essential actions with CSS.
   Avoid selectors tied to row position, translated labels or undocumented nesting.
5. For actual CSS changes, use `modern-web-guidance`. Preview before enabling the snippet in a live vault.

Compare Reading view and Live Preview with the snippet on and off.
Check a long title, missing data and an empty collection in light and dark modes.
Increase text size and narrow the pane. Check mobile separately when in scope.
Verify that an unrelated note stays unchanged. Disable the snippet to confirm the native view remains usable.

Use the [design review](../SKILL.md) to report what changed and which checks remain unverified.
