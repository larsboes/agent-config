---
name: controlled-english
description: >-
  Write or disambiguate procedures, tool descriptions, error messages, prompts and other
  instructions where a wrong action has a cost. Use for Simplified Technical English or
  STE100-style rewrites. Not for voice edits or document structure. Independent of ASD.
version: 1.0.0
---

# Controlled English

Write each instruction so that a reader who cannot ask a question has only one way to read it.
The rules follow ideas from ASD-STE100. This skill is not affiliated with ASD and does not check
compliance. If exact approved wording matters, use [the standard](https://www.asd-ste100.org/STE_downloads.html).

## Choose the mode for each passage

- **Strict:** procedures, error messages, tool descriptions, prompts, inter-agent instructions, safety text.
  Apply every rule.
- **STE-flavored:** READMEs, PR descriptions, changelogs, explanations. Apply the sentence rules.
  Treat the word rules as advice.

One README can need both. Do not apply either mode to creative or persuasive text.

## Preserve the meaning

These limits win over every rule below.

- Keep each fact, number, condition, exception and scope qualifier.
- Keep the strength of each hedge. "May have failed" never becomes "failed".
- Add no cause, frequency or mechanism that the source does not state.
- If a shorter sentence loses precision, keep the longer one.
- Stop when the sentence is unambiguous, not when it is shortest.

## Check the action before shortening it

1. Name the actor if more than one component can act.
2. Put the condition before the action. Keep exceptions beside the step they restrict.
3. Give the observable result and the safe response to failure when the source provides them.
4. Copy commands and interface labels exactly. Keep the original units and paths.

Example: “Handle a partial save appropriately” leaves the next action unclear.
If inspection is required, write “If the save stops early, inspect the listed files before retrying.”
If the recovery step is unknown, flag the gap instead of inventing one.

## Sentence rules

| Rule | Write | Not |
|---|---|---|
| Active voice, unless the actor is unknown or irrelevant | "The agent deletes the file." | "The file is deleted." |
| One instruction per sentence | "Open the file. Read line 3." | "Open the file and read line 3, then check it." |
| At most 20 words for an instruction, 25 for a description | Two short sentences | A chain of clauses |
| No semicolons | Two sentences | Clauses joined by a semicolon |
| At most 3 nouns in a row | "the handler that sets queue priority" | "agent task queue priority handler" |
| Keep the subject, verb and article | "The command deletes each file that has no backup." | "Deletes files not backed up." |
| Simple tenses | "We received the report." | "We have received the report." |
| One topic per paragraph, at most 6 sentences | Split by topic | A paragraph with several topics |
| A list for 3 or more steps or conditions | A numbered list | A sequence inside one sentence |

Keep a compound tense when it carries information. "The job has completed" says that the output is
available now. "The job completed" does not.

## Word rules

- Use one name for one thing and one verb for one action. Do not rotate "check", "verify" and "confirm".
- Use the verb, not its noun: "analyze the log", not "perform an analysis of the log".
- Replace a phrasal verb with one plain verb: "start", not "spin up".
- Delete marketing adjectives such as "seamless" or "robust", or give the measurement.
- Delete empty qualifiers such as "it is important to note that". Keep a hedge that carries doubt.
- Define a necessary domain term once.

## Process

1. Read the whole text for its meaning.
2. For a first pass on a file, run `python3 scripts/ste-lint.py <file>` from this skill's folder. `--help` lists the options.
   It does not judge meaning, and it never flags hedges.
3. Rewrite each sentence that breaks a rule.
4. Compare the result with the source against [Preserve the meaning](#preserve-the-meaning). Revert each span that fails.
5. If the text already complies, say so and change nothing. If it says nothing, say that instead of polishing it.

## Output

Return only the rewritten text. Add one line `Kept as-is: <phrase>, <reason>` when you kept a longer
phrase on purpose. Add one line `Gap: <what is missing>` when the source leaves out an actor, a check or a recovery step. When the user asks which rules broke, return a table instead:
rule, original, simplified. Then name the mode and the number of violations.

Read more only when you need it: [worked examples](examples/before-after.md),
[the rules of the standard and their sources](references/writing-rules.md), [origin and licence](SOURCE.md).
