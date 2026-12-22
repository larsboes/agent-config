---
name: human-writing
description: >-
  Drafts and revises prose in a deliberate voice without changing facts, numbers, or citations.
  Use when writing, editing, reviewing, or auditing prose for readers such as emails, posts,
  essays, READMEs, or marketing copy, including requests to make text sound less like AI or
  match a person's voice. For text an agent executes (skills, tool descriptions, error strings,
  procedures), controlled-english leads and this skill only removes the AI tells. Do not use for
  source code.
---

# human-writing

Make the reader’s task easier without changing what the author claims.
Cut phrases that announce the answer, praise the project or repeat the conclusion.
If a sentence could describe any project, replace it with a supported detail or remove it.

## Project documentation

Write for a contributor who has never met the author. Keep the tone neutral and the terminology stable.
Use the same terms as the interface. Use “you” for the reader’s actions.
Do not invent a narrator, a personal anecdote or a change of tone.

For example, “The new checker seamlessly ensures complete coverage” hides the limit.
“The checker resolves links among the files you supply” tells the reader how to interpret the result.

Use [knowledge structure](../knowledge-structure/SKILL.md#5-show-how-sure-each-fact-is) for decision labels and evidence.
Apply those rules when maintaining current documentation. A faithful rewrite of a quote or historical record keeps its dates.
Use [precise instructions](../controlled-english/SKILL.md#check-the-action-before-shortening-it) for executable steps.

## Modes

| Mode | Trigger | Output |
|---|---|---|
| **AUDIT** | "does this sound like AI", "de-slop this", a file to check | Findings by priority, plus the audit block |
| **EDIT** | "rewrite this", "tighten this", a draft to fix | Revised text. Add the audit block only on request. |
| **REVIEW** | "review my writing", "walk me through it" | Interactive, one issue group at a time |
| **GENERATE** | "write", "draft", a brief rather than a draft | New copy that reads human from the first pass |

AUDIT reports and does not rewrite. EDIT rewrites and reports what changed. REVIEW is the
teaching mode: read the whole piece first, ask one question about audience and purpose, then
present two or three issues at a time and wait. Never open REVIEW with a wall of violations.
GENERATE drafts from a brief and is held to the same invariants, with the brief as the
invariant set.

Before an in-place edit, confirm that Git tracks the file or verify a recovery copy.
Keep backups outside the edited folder. Preview the changes before applying them.

For routine project edits, keep the audit separate from the deliverable.
Report the change, verification and any unresolved risk. Include the scorecard only for a requested writing audit.

## Pin the voice before writing anything

For authored prose, choose the voice from the audience and purpose. For project documentation, use the guidance above.

1. **The reader's task.** Name what the reader should be able to do after reading: decide, act,
   understand or find one fact. Organise the text around that task.
2. **The register.** What "plain" means here, and what counts as a tell. A fragment is native
   in casual and a tell in formal; a contraction is right in most registers and wrong in a
   brief. Ten profiles with their conventions: [references/registers.md](references/registers.md).
3. **The claim.** State what the reader should understand. For personal prose, keep the author’s point of view.
   See [writing with intent](references/writing-with-intent.md).

### Matching a specific person

When the request is to sound like one person, removing AI tells is only the first step.
Use the voice notes that the request names, or `<name>.md` in `$WRITE_VOICES_DIR` or
`~/.claude/writing-voices`. Without notes, ask for several real samples of that person's writing.
Match their sentence length, vocabulary, openings and level of formality. Do not guess a voice.
Keep samples and voice notes out of shared repositories.

## Edit for the reader

- Remove an introduction if the next sentence already answers the question.
- Replace “improved”, “powerful” or “intuitive” with the observable change. Keep uncertainty visible.
- Keep parallel steps parallel. Do not vary precise terms to avoid repetition.
- In narrative prose, vary pace where the subject changes. Do not force fragments, slang or a shift in register.

See [structural craft](references/structural-craft.md) for narrative techniques and
[common patterns](references/tells.md) for examples. Neither is a list of banned words.

## The scanner

```bash
python3 scripts/detect_ai_prose.py <file>                      # report + floor score
python3 scripts/detect_ai_prose.py --register marketing <file> # mute checks the genre allows
python3 scripts/detect_ai_prose.py --register engineering_log <file> # experiment/incident logs: fixed terms, metric lists
python3 scripts/detect_ai_prose.py --dialect american <file>   # spelling drift
python3 scripts/detect_ai_prose.py --baseline <before> <after> # prints the delta
python3 scripts/detect_ai_prose.py --fail-over 5 <file>        # CI gate, exits 1 over 5
python3 scripts/detect_ai_prose.py --fix-dry-run <file>        # preview the autofix
python3 scripts/detect_ai_prose.py --fix <file>                # apply mechanical fixes only
printf '%s' "$TEXT" | python3 scripts/detect_ai_prose.py -     # pasted text
```

`--fix` applies only the unambiguous edits: dash normalization, decorative-emoji removal, 1:1
filler swaps. It never touches code, numbers, or links, and it does not vary the replacement
mark, so the rewrite pass still has to.

**Be honest about what the scanner is.** It is a floor. It computes rhythm, lexical
diversity, and n-gram repetition, but the highest-value tells are structural and it cannot
see most of them: sycophancy, weak stance, a paragraph that is fluent and says nothing. A
clean scan means the lexical layer is clean, not that the writing reads as human. The real
signal is the catalog read against the piece, plus the density number, not the pass/fail.

**Check clusters of findings.** Six `delve`s in a 200-word paragraph
is slop; six across a 5,000-word essay is how the person writes. Two tells are absolute and
count on a single instance: the em dash, and leftover assistant boilerplate.

## Fix order

Structure beats substance beats vocabulary. Do not start with diction.

1. Cut vacuity. Delete what carries no information. This usually removes 15 to 25% of the
   words and most of the AI feel at once.
2. Fix rhythm. Break uniform sentence length.
3. Dismantle templates: the rule of three, bold-bullet listicles, the antithesis cadence, the
   five-paragraph mold.
4. Cut stance tells: meta-commentary, chatbot scaffolding, fence-sitting, empty conclusions.
   Then sharpen the evaluation. Commit to a recommendation, weight real tradeoffs, lead with
   the verdict, name genuine limits.
5. Unify. One term per concept, one dialect, one heading case, one tense, one voice.
6. Fix diction and mechanics last.

## Never fabricate

Humanizing is exactly when fabrication creeps in: a flat sentence gets rescued with a vivid
invented detail, a hedge becomes a confident false claim, a vague gesture grows a fake
statistic. The rewrite adds *voice*, never *facts*.

In a faithful rewrite, preserve numbers, dates, code, configuration, links, citations, quotes, defined terms and proper nouns. Vague to concrete is allowed only when the concrete detail is already in the
source. When a sentence is empty, cut it rather than dressing it. When the prose needs a fact
that is not available, emit `[SOURCE NEEDED]` or `[VERIFY]`, list it in the audit, and mark
the output draft-pending. Full protocol, including the claim-inventory diff that runs before
returning: [references/anti-hallucination.md](references/anti-hallucination.md).

## Before returning

Read the result as someone trying to use it. Remove sentences that add no information.
Compare each claim with the source. Check that the examples and links still support it. Re-run the scanner.
Inspect each finding in context. Do not rewrite an accurate sentence just to lower a score.

## Reporting a writing audit

Lead with the verdict and the single highest-impact change. Then findings by priority with
`file:line` and the fix. Close with:

```text
Score: <before> to <after>   (linter floor, not proof)
Words: <before> to <after>
Invariants: numbers ok, code ok, links ok, claims ok   (claim diff: +N added / N strengthened / N weakened / N dropped)
Placeholders left for the author: <list, or none>
Residual risk: <why a skeptical reader might still flag this, or none>
```

## What the scanner cannot see, and you must

- **Listicle shape.** A few headers ("5 ways to", "7 signs") sit in `meta_commentary`, but the
  structural mold is undetected. Check by eye.
- **Standalone bolded lead-ins.** `- **Term:** sentence` fires as `bold_bullets`; the same
  `**Term:** sentence` as its own paragraph does not, and it is a real tell.
- **Short text.** Burstiness, TTR, and n-gram checks report `n/a` under a few hundred words, so
  the score rests on the lexical layer alone. A clean scan there means very little.
- **Documentation that quotes tells to discuss them** scores high by design. This file and the
  references trip it heavily. Not a finding.

**Never game a detector.** They misclassify non-native-English writing as machine written
(Liang et al. 2023). No homoglyphs, zero-width characters, or deliberate typos, ever. The goal
is writing a skeptical human reads as human, not a number.

Origin and licences: [SOURCE.md](SOURCE.md). Changes to the linter and how to update it:
[references/maintenance.md](references/maintenance.md).
