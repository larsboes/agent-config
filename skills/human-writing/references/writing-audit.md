# Audit or review a text

Use this only when the user asks for a judgement of the writing, not for a routine edit.

**Audit** reports and does not rewrite. Lead with the verdict and the change with the highest impact.
Then list findings by priority with `file:line` and the fix. Close with:

```text
Score: <before> to <after>   (linter floor, not proof)
Words: <before> to <after>
Invariants: numbers ok, code ok, links ok, claims ok   (claim diff: +N added / N strengthened / N weakened / N dropped)
Placeholders left for the author: <list, or none>
Residual risk: <why a skeptical reader might still flag this, or none>
```

For an audit without a rewrite, give one score and one word count, and leave out the claim diff.

**Review** teaches. Read the whole piece first. Ask one question about audience and purpose. Then
present two or three issues at a time and wait. Never open with a wall of violations.
