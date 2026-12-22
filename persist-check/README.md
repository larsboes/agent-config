# Persist check

When a session nears its context or quota limit, this tool tells the agent to run the persist
check. The procedure is step 3 of "Sessions are disposable" in
[`prompt/core.md`](../prompt/core.md). The agent asks once per crossed threshold and
session. A context reading that falls below its threshold again, for example after compaction,
re-arms the check. A new quota window asks again.

At session start, in a git repo with a `docs/` folder, the agent gets `start_message`: the
open `docs/` notes (status not done, complete, archived or dropped) with their `next:` line,
by priority. Claude Code gets it from the `SessionStart` hook (`claude-start`), Antigravity
from `SessionStart` (`agy-start`), Pi before its first run (`before_agent_start`).

The same calls record the working tree for the docs check. When files changed since then
and no Markdown file did, the
agent gets `docs_message` once and updates the docs without asking. A later Markdown change
re-arms it. Changes by another session in the same repo also count; the message tells the
agent to say so.

`persist-check.json` holds the thresholds and the three messages. `persist-check` holds the state and
the decision. State files are in `~/.cache/agent-config/persist-check/`.

| Agent | Wiring | Context | Quota |
|---|---|---|---|
| Claude Code | `~/.claude/settings.json`: `statusLine` runs `persist-check claude-statusline`, `SessionStart` runs `persist-check claude-start`, `Stop` runs `persist-check claude-stop` | statusLine `context_window.used_percentage` | statusLine `rate_limits` 5-hour and 7-day, subscribers only |
| Pi | [`pi/persist-check.ts`](../pi/persist-check.ts) on `before_agent_start` (first run) and `agent_before_settle`, interactive sessions only | `ctx.getContextUsage().percent` | ChatGPT windows from [`chatgpt-usage.ts`](../pi/chatgpt-usage.ts) |
| Antigravity | `~/.gemini/config/hooks.json`: `Stop` runs `persist-check agy-stop` | not exposed to hooks | `agy usage`, cached for `AGY_USAGE_TTL_SECONDS` |

Claude Code runs the statusLine and the hook in separate processes, so the statusLine writes the
last readings to the state file and the `Stop` hook reads them. A print run (`-p`) writes no
statusLine readings, so its `Stop` hook never blocks (checked 2026-12-14). Antigravity's hook
input has no flag for print mode, so an `agy -p` run can get the check.

```sh
python3 -m unittest persist-check/test_persist_check.py
node --test pi/persist-check.test.ts
./check                                  # checks the wiring of all three agents
```
