# pi-questions

Three [Pi](https://pi.dev) tools for questions only the person at the keyboard can answer.

| Tool | Use it for | The user can |
|---|---|---|
| `ask` | A round of decisions | Choose one option per question, add a note, answer in their own words, skip, go back |
| `quiz` | Graded multiple choice while learning | Type their thinking, set a confidence, answer, add a reason, contest the grading |
| `narrow` | Many candidates and few slots | Keep, drop with a reason or skip each candidate with one key |

## Install

Run this in a clone of [agent-config](https://github.com/larsboes/agent-config):

```sh
pi install ./pi/pi-questions
```

Try it for one session without installing it:

```sh
pi -e ./pi/pi-questions
```

## `ask`

Each question has 2-4 options (at most 9). Each option can have a one-line consequence and a
preview block, for example a folder layout. The preview shows only while that option is
highlighted. The recommended option is marked ★ and has the focus, so Enter accepts it.

| Key | Action |
|---|---|
| ↑ ↓, `j` `k`, `1`-`9` | Move the focus. Digits do not answer. |
| Enter | Choose, then type an optional note and press Enter again |
| `o` | None of the options: type your own answer |
| `s` | Skip. The question stays open. |
| `b` | Go back to the previous question |
| Ctrl+U, Ctrl+D | Scroll a long question |
| Esc | Close the editor, or end the round |

The result lists each decision and its note. It flags each decision that overruled the
recommendation. A free-text answer comes back as `freeText`: the user rejected the option set.
A skipped or cancelled question grants nothing.

## `quiz`

The model gives each question its correct answer and an explanation. The widget grades the
answer when the user selects it and always adds "I don't know". `purpose` (`probe`, `predict`,
`check`) labels the card.

Before the user answers, `t` opens a field for their thinking and ← → sets the confidence.
A digit or Enter answers. After the reveal, `n` adds a reason and `c` contests the grading.
The model settles a contest with `mode: "review"`. The user then accepts the revised verdict
with Enter or pushes back with `p`.

## `narrow`

Space or Enter keeps the focused candidate and moves on, `s` skips, `x` drops it with a reason,
`u` undoes a verdict, and `d` finishes. Enter does not finish: in `ask`, Enter accepts, and a
user who presses Enter out of habit would end the pass. Dropped candidates come back with their
reasons, so the next round does not propose them again.

## Without a terminal

In print mode (`pi -p`) and JSON mode, each tool returns an error that tells the model to ask in
plain text.

An RPC client can draw the widgets itself. Start Pi with `PI_QUESTIONS_CLIENT=pi-questions/v1`
(`HOST_PROTOCOL` in [`src/host.ts`](src/host.ts)). Each tool then sends an `input` dialog
titled `pi-questions/v1 <widget>`, where `<widget>` is `ask`, `quiz`, `quiz-review` or `narrow`.
The placeholder holds the tool's parameters as JSON. The client answers with the result object
as JSON. `ask` checks each answer against its question and rejects the whole reply if one does
not match. [Obsidian Learn](https://github.com/larsboes/obsidian-config/tree/main/plugins/pi-learn) is such a client.

## Two copies

A client can bundle this package and pass it with `-e` while the user also has it installed.
The tools are registered at `session_start`. The first copy registers them, and any later copy
does nothing. Pi refuses to load an extension whose tool names conflict.

## Develop

```sh
bun install
bun run check   # typecheck and tests
pi -e .         # run this checkout
```

The tests in `tests/` drive each widget with keystrokes through a stub terminal.

## Acknowledgements

The `ask` popup and the graded `quiz` started from ideas in Amos Blomqvist's
[amosblomqvist/learn](https://github.com/amosblomqvist/learn). That repository has no license,
so no code or text is copied from it.

## License

MIT. See [LICENSE](LICENSE).
