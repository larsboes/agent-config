# Agent prompt

One user-level prompt for every coding agent. `prompt` builds each agent's file from these
parts, in this order:

| Part | In this folder | Purpose |
|---|---|---|
| `core.md` | yes | General working rules |
| `<agent>.part.md` | yes | Tool names of one agent. Not `claude.md`: on a case-insensitive disk Claude Code would load it as a nested `CLAUDE.md`. |
| `project.md` | no | Your folders, projects and push rules |
| `profile.md` | no | Facts about you |
| `preferences.md` | no | How you like to work |

A file with the same name in the `prompt/` folder of the
[private overlay](../README.md#private-overlay) replaces the one here. The last three parts exist
only in the overlay. [`example/prompt/`](../example/prompt) has neutral samples. `{{repo}}` in a
part becomes the path of this checkout.

| Agent | Generated file |
|---|---|
| Claude Code | `~/.claude/CLAUDE.md` |
| Pi | `~/.pi/agent/AGENTS.md` |
| Antigravity | `~/.gemini/GEMINI.md` |
| Codex | `~/.codex/AGENTS.md` |

```sh
prompt/prompt status [--json]   # ok, drift, hand-written or missing; exit 1 unless all ok
prompt/prompt diff [agent]      # what apply would change
prompt/prompt apply [agent]     # write; a hand-written file gets a dated .bak first
prompt/prompt web | pbcopy      # custom instructions for web chat assistants
prompt/prompt profile [--json]  # when profile.md was last reviewed; --save FILE, --mark-reviewed
```

`web` prints `profile.md` and the entries of `preferences.md` that its first line names:
`<!-- web: language, units -->`. Paste the block into each web app's settings after a change.

Do not edit a generated file. The next `apply` replaces it.

## Test

```sh
python3 -m unittest prompt/test_prompt.py
```
