---
name: council
description: Put one decision to a model from each lab (Claude, OpenAI, Google) through the owner's subscribed agent CLIs, with a blind first round and cross-examination, then deliver a checked verdict. Use when the owner says "council", "second opinions", "what do the other models think", or before an expensive or hard-to-reverse decision. Not for code review (use /review or /code-review) and not for questions a measurement or a source can settle.
---

# Council

The value is independent judgment from models trained by different labs. Every member gets the
same brief and no persona; members differ only by lab. Method: LifeOS Council by Daniel
Miessler ([MIT](LICENSE-LifeOS)), [source](https://github.com/danielmiessler/LifeOS/tree/main/LifeOS/install/skills/Council).
The tool is the `council` command that the installer links into `~/.local/bin`; `--help` gives every flag.

## 1. Write the question

- State the decision neutrally. Do not name an option as current, new or preferred.
- For a choice among known options, pass each with `--option` (two or more).
- Pass the material the decision turns on as `--context FILE`, whole. Members cannot look
  anything up: a fact nobody has measured is a research task first.
- The question goes to Anthropic, OpenAI and Google. Leave out private data the decision does
  not need. The tool refuses text shaped like a credential.

## 2. Run it

```sh
council run --question @question.txt \
  [--option "…"]… [--context FILE]… [--quick] [--out DIR]
```

- `--quick` runs the blind round only, for a fast sanity check.
- A full run takes about 10 minutes. Run it in the background and wait for it to end.
- Exit 2 means fewer than two members answered: report that; there is no council.

## 3. Write the verdict

Read `DIR/transcript.md`. Write `DIR/verdict.md` with these sections, in this order:

- `## Recommendation`: one path, and why it beats the option a member argued against.
- `## Agreement`: where the members agree.
- `## Split`: each pair the map shows split, with both sides. "None" only when the map has no split.
- `## Strongest objection`: the best argument still standing against the recommendation.
- `## What would flip it`: the evidence or change that would reverse the recommendation.

Do not force consensus. A lone dissent is a lead to check, not a tiebreak. Write no position for
a missing member.

## 4. Check and deliver

```sh
council check DIR/council.json --verdict DIR/verdict.md
```

Deliver only after `check` exits 0: the verdict first, then the path to the transcript. Save
the verdict in the note that owns the decision.
