# The scanner

Run these commands from the skill folder.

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

`--fix` normalizes dashes, removes decorative emoji and swaps fillers one for one. It never touches
code, numbers or links. It does not vary the replacement mark, so check the rhythm afterwards.

## How to read a result

The score is a floor. A clean scan means that the lexical layer is clean, not that the text reads well.

- **Clusters count, single hits do not.** Six `delve`s in 200 words are slop. Six in 5,000 words are a habit.
  Two tells count on a single instance: the em dash and leftover assistant boilerplate.
- **Short text.** Rhythm, diversity and repetition checks report `n/a` under a few hundred words.
- **Text that quotes tells** scores high by design. This skill's own files do.

## What it cannot see

- Sycophancy, weak stance, and a fluent paragraph that says nothing.
- A listicle shape. A few headings such as "5 ways to" are caught, the mold is not.
- A bold lead-in as its own paragraph. In a list item it fires as `bold_bullets`.
