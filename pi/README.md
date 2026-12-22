# Pi extensions

[`install.json`](../install.json) lists the extensions that the installer links into
`~/.pi/agent/extensions/`. Pi loads that folder, and `/reload` picks up an edit.

| Extension | What it does |
|---|---|
| `command-guard.ts` | Blocks reads of secret files and asks before a command that is hard to undo, with the rules in [`guard/`](../guard). Adds `env_exec`, which runs a command with named variables from an env file and removes their values from the output, and `env_keys`, which lists the names in an env file. It is an accident guard, not a sandbox. |
| `folder-gate.ts` | Restricts configured folders to allowed providers, locks sessions that touch them, masks them in `bash` via `bwrap` on Linux/WSL, and asks before configured commands (`~/.pi/agent/folder-gate.json` or private overlay; no-ops if absent). See [`example/folder-gate.json`](../example/folder-gate.json). |
| `folder-models.ts` | Switches fresh sessions to per-folder default models from `~/.pi/agent/folder-models.json` (or private overlay). `/folder-model [set \| remove]` manages rules. See [`example/folder-models.json`](../example/folder-models.json). |
| `subagent.ts` | Delegates one task or parallel tasks to isolated Pi subagents defined in `~/.pi/agent/agents/*.md` or `.pi/agents/*.md`, inheriting `folder-gate` provider locks. `/agents` lists available subagents. |
| `persist-check.ts` | Runs the [persist check](../persist-check/README.md) near a context or quota limit |
| `chatgpt-usage.ts` | Shows the signed-in ChatGPT account and its usage limits while an OpenAI model is active. `/usage` refreshes. `/usage reset` uses one limit reset after a confirmation and cannot be undone. |
| `review.ts` | `/review [uncommitted \| branch <base> \| commit <sha>] [-- focus]` reviews a change in a fresh branch of the session. `/end-review` returns with the findings. |
| `lint-edit.ts` | Lints a file after Pi edits it and adds the findings to the tool result |
| `rex-status.ts` | Reports Pi's state to the [Rex](https://www.superlogical.com/rex) terminal, prompt and answer previews included, and records the session for a resume action. Does nothing outside Rex. |
| [`pi-questions`](pi-questions/README.md) | The `ask`, `quiz` and `narrow` tools |
| [`pi-web-access`](pi-web-access/README.md) | Web search and page extraction. Vendored; see [UPSTREAM.md](pi-web-access/UPSTREAM.md). |

Two extensions are not linked:

- `handoff-status.ts` writes Pi's state to a file. The [`handoff`](../skills/pi-handoff/SKILL.md)
  driver loads it with `pi -e`.
- [`rex-handoff`](rex-handoff/README.md) adds structured control of a handoff worker. Load it with `pi -e`.

`chatgpt-usage.ts` calls undocumented ChatGPT endpoints with Pi's `OpenAI Codex (legacy)` login.
Sign in to that provider and to `openai` with the same account. Otherwise the footer shows
"account mismatch".

## Web access

Pi Web Access reads `web-search.json` in the Pi agent folder. Search uses
[Exa's keyless MCP](https://exa.ai/docs/get-started/exa-mcp) by default. `provider: "parallel-mcp"`
is a second keyless route.

To use your own Exa or Tavily account on macOS:

1. In Keychain Access, create a password item named `pi-web-access.exa` or `pi-web-access.tavily`.
   Use the output of `id -un` as the account name.
2. Add the matching field to `~/.pi/agent/web-search.json`. Do not put the key itself in the file:
   - `"exaApiKey": "!/usr/bin/security find-generic-password -s pi-web-access.exa -a $(/usr/bin/id -un) -w"`
   - `"tavilyApiKey": "!/usr/bin/security find-generic-password -s pi-web-access.tavily -a $(/usr/bin/id -un) -w"`
3. Start a fresh Pi session and search for a public source.

### Firecrawl

[Firecrawl's scrape endpoint](https://docs.firecrawl.dev/features/scrape) returns a page as
Markdown and accepts requests without a key. Use it for a public URL when direct extraction fails.
Firecrawl receives the URL, so do not send signed links, credentials or private URLs.

```sh
public_url=https://docs.firecrawl.dev/features/scrape
curl --fail-with-body --silent --show-error --max-time 25 https://api.firecrawl.dev/v2/scrape \
  --json "$(jq -cn --arg url "$public_url" '{url:$url,formats:["markdown"],onlyMainContent:true}')" |
  jq -er 'if .success and (.data.markdown | length > 0) then .data.markdown[:12000] else error(.error // "No Markdown") end'
```

## Test

```sh
bun install --cwd pi --frozen-lockfile
(cd pi && bun run typecheck)
bun test ./guard ./pi/*.test.ts
node --test pi/rex-handoff/handoff.test.ts   # needs an installed Pi
```
