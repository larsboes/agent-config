---
name: human-writing
description: >-
  Draft or revise prose for readers. Use for voice, tone, readability and writing audits,
  including emails, essays and README prose. Preserve facts, numbers and citations.
  Not for information architecture, executable instructions or source code.
---

# human-writing

Make the reader’s task easier without changing what the author claims.
If a sentence could describe any project, replace it with a supported detail or remove it.

| Request | Do |
|---|---|
| "rewrite", "tighten" | Return the revised text. |
| "write", "draft" | Draft from the brief. Treat the brief as the only source of facts. |
| "does this sound like AI", "review my writing" | Follow [Audit or review a text](references/writing-audit.md). |

## Project documentation

Write for a contributor who has never met the author. Keep the tone neutral and the terminology stable.
Use the same terms as the interface. Use “you” for the reader’s actions.
Do not invent a narrator, a personal anecdote or a change of tone.

For example, “The new checker seamlessly ensures complete coverage” hides the limit.
“The checker resolves links among the files you supply” tells the reader how to interpret the result.

For disputed claims, consult [knowledge structure](../knowledge-structure/SKILL.md#5-show-how-sure-each-fact-is) for decision labels and evidence.
A faithful rewrite of a quote or historical record keeps its dates.
For ambiguous steps, consult [Check the action](../controlled-english/SKILL.md#check-the-action-before-shortening-it).

## Authored prose

Settle three things before you write:

1. **Task:** what the reader should decide, do, understand or find.
2. **Register:** a fragment fits a chat message and not a brief. See the [register profiles](references/registers.md).
3. **Claim:** the one thing the piece says, in a sentence. Keep the author’s point of view.
   See [writing with intent](references/writing-with-intent.md).

To sound like one person, use the voice notes that the request names, or `<name>.md` in
`$WRITE_VOICES_DIR` or `~/.claude/writing-voices`. Without notes, ask for several real samples.
Match sentence length, vocabulary, openings and formality. Do not guess a voice.
Keep samples and voice notes out of shared repositories.

## Edit in this order

1. **Cut what says nothing:** announcements of the answer, praise, repeated conclusions, an introduction
   that the next sentence makes unnecessary.
2. **Fix the structure,** unless the request keeps it. Lead with the verdict. Remove templates: forced groups of three, "not X but Y",
   bold-label bullets, the five-paragraph shape. Keep parallel steps parallel.
3. **Take a position.** Recommend, weigh real tradeoffs and name the limits. Keep stated uncertainty.
4. **Unify.** One term per concept, one dialect, one tense. Do not vary a precise term to avoid repetition.
5. **Fix the words last.** Replace “improved”, “powerful” or “intuitive” with the observable change.
   In narrative prose, vary sentence length where the subject changes. Do not force fragments or slang.

For examples, see [common patterns](references/tells.md). For narrative, see [structural craft](references/structural-craft.md).
Neither is a list of banned words.

## Never fabricate

A rewrite adds clarity or voice, never facts. Preserve numbers, dates, code, configuration, links, citations,
quotes, defined terms and proper nouns. Make a vague phrase concrete only with a detail from the source.
If a needed fact is missing, write `[SOURCE NEEDED]` or `[VERIFY]`, list it, and call the text a draft.
For a long or claim-heavy text, follow the [claim inventory](references/anti-hallucination.md).

## Before returning

- Before an in-place edit, confirm that Git tracks the file or verify a recovery copy outside the folder.
- Compare each claim, example and link with the source.
- For a file, run `python3 scripts/detect_ai_prose.py <file>` from this skill's folder and read each finding in context.
  Do not rewrite an accurate sentence to lower the score. A clean scan proves little.
  See [options and limits](references/scanner.md).
- Report the change, the verification and any unresolved risk. Keep that apart from the text.

Never game a detector with lookalike characters, zero-width characters or deliberate typos.

Origin and licences: [SOURCE.md](SOURCE.md). Linter updates: [maintenance](references/maintenance.md).
