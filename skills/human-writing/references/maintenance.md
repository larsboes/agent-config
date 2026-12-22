# Maintain the linter

Read this before you update the linter from upstream. It is not needed to use the skill.
[SOURCE.md](../SOURCE.md) names the origin, the pinned commits and the licences.

## Changes to apply again after an update

- `checks.py::check_em_dash` reports a single em dash. Upstream needs at least two and a minimum
  density, which contradicts the rule in [how to read a result](scanner.md#how-to-read-a-result).
- `checks.py::check_em_dash` ignores a pair of dashes when one of them joins two numbers.
- `checks.py::check_ngram_repetition` skips sequences with a single-letter token, such as a unit fragment.
- `defaults.py::REGISTERS` and `ai_prose_patterns.json` have the extra register `engineering_log`,
  with the tokens `fixed_terms` and `data_lists`.
- `ai_prose_patterns.json` has extra antithesis patterns for a trailing `, not …` and `but not`, and
  extra hedging and opener phrases.
- The upstream `directives.py` is removed, so ignore comments inside a document have no effect.
  Keep the scanner policy outside prose files.
- `patterns.py` names `references/tells.md` in its error message for a missing pattern file.

## Limits of the upstream test texts

The upstream project wrote its own test texts to show the tells that the linter looks for. Its scores
measure internal consistency. Do not cite them as accuracy on real writing.

## Check after an update

```bash
python3 scripts/detect_ai_prose.py --help    # prints without error
```

[`skills/test_skills.py`](../../test_skills.py) checks the metadata of every skill.
