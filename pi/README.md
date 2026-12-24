# Pi extensions

Run `./install` from the repository root, then `/reload` in Pi. The installer registers
the [listed extensions](../install.json) in `~/.pi/agent/settings.json`. Pi reads the deployed
copies, not the checkout. Do not also put them in `~/.pi/agent/extensions/`.

| Extension | What it does |
|---|---|
| `command-guard.ts` | Blocks reads of secret files and asks before a command that is hard to undo, with the rules in [`guard/`](../guard). Adds `env_exec`, which runs a command with named variables from an env file and removes their values from the output, and `env_keys`, which lists the names in an env file. It is an accident guard, not a sandbox. |
| `folder-gate.ts` | Restricts configured folders to allowed providers, locks sessions that touch them, masks them in `bash` via `bwrap` on Linux/WSL, and asks before configured commands (`~/.pi/agent/folder-gate.json` or private overlay; no-ops if absent). See [`example/folder-gate.json`](../example/folder-gate.json). |
| `folder-models.ts` | Switches fresh sessions to per-folder default models from `~/.pi/agent/folder-models.json` (or private overlay). `/folder-model [set \| remove]` manages rules. See [`example/folder-models.json`](../example/folder-models.json). |
| `subagent.ts` | Runs [read-only reviewers](#read-only-reviewers) under the parent provider. `/agents` lists them. |
| `chatgpt-usage.ts` | Shows the signed-in ChatGPT account and its usage limits while an OpenAI model is active. `/usage` refreshes. `/usage reset` uses one limit reset after a confirmation and cannot be undone. |
| `review.ts` | `/review [uncommitted \| branch <base> \| commit <sha>] [-- focus]` reviews a change in a fresh branch of the session. `/end-review` returns with the findings. |
| `goal.ts` | `/goal <condition>` keeps Pi working until a [separate check](#goals) finds the condition met. `/goal` shows the state and `/goal clear` ends it. |
| `lint-edit.ts` | Lints a file after Pi edits it and adds the findings to the tool result |
| `rex-status.ts` | Reports Pi's state to the [Rex](https://www.superlogical.com/rex) terminal, prompt and answer previews included, and records the session for a resume action. Does nothing outside Rex. |
| [`pi-questions`](pi-questions/README.md) | The `ask`, `quiz` and `narrow` tools |
| [`pi-web-access`](pi-web-access/README.md) | Web search and page extraction. Vendored; see [UPSTREAM.md](pi-web-access/UPSTREAM.md). |

Two extensions load only on request:

- `handoff-status.ts` writes Pi's state to a file. The [`handoff`](../skills/pi-handoff/SKILL.md)
  driver loads it with `pi -e`.
- [`rex-handoff`](rex-handoff/README.md) adds structured control of a handoff worker. Load it with `pi -e`.

`chatgpt-usage.ts` calls undocumented ChatGPT endpoints with Pi's `OpenAI Codex (legacy)` login.
Sign in to that provider and to `openai` with the same account. Otherwise the footer shows
"account mismatch".

## Goals

`/goal <condition>` starts a run and checks the conversation each time Pi is about to stop. It follows
[Claude Code's `/goal`](https://code.claude.com/docs/en/goal). A good condition names an end state and
the command that proves it, for example:

> /goal `./verify` exits 0 and no test file changed, or stop after 10 checks

The check is one extra call to the model that wrote the last reply, at low reasoning. It cannot run
commands and sees only the conversation, with long tool results shortened.

| The check finds | Then |
|---|---|
| Met, impossible, or the condition's own limit reached | The goal ends |
| Not met | Pi continues with the reason |
| Only you can unblock the next step | The goal pauses |

The goal also pauses after Escape, a failed request, a failed check, `MAX_IDLE_CHECKS` checks in a row
without a tool call, or `MAX_CHECKS` checks since your last message ([`goal.ts`](goal.ts)). Your next
message continues a paused goal. A resumed session restores its goal as paused.

A goal does not skip the command guard or any other question. With `pi -p "/goal ..."` the result of the
goal goes to stderr, and a paused goal still exits 0.

## Read-only reviewers

Review directly unless the user requests an independent challenge. Each delegation makes another model call.
For a [single counterexample](../skills/red-team/challenge.md), use `subagent` with `agent: "red-team"`.
Give it one decision-changing assumption and the files it may inspect. For example:

> Try to disprove “a successful install check proves each skill can resolve its links.”
> Inspect only the installer and the source and installed handoff instructions.
> If the claim fails, we need a deployment test.

Verify any suggested check before reporting a finding. Do not use a hidden reviewer for a visible handoff.
Use the `tasks` array for separate tasks with trusted user reviewers.

For another reviewer, put a regular Markdown file in `~/.pi/agent/agents/`:

```markdown
---
name: scout
description: Trace a call across files
tools: read, grep, find
---
Report the call chain with file paths and line numbers.
```

Project definitions and symlinks do not load. Each definition must name tools from
`read`, `grep`, `find` and `ls`. A different provider in `model` falls back to the parent model.
Children load only the command and folder guards, without project settings, skills or context files.
The tool list limits writes, not which readable files a reviewer can see. It is not a filesystem sandbox.
Use a visible [Pi handoff](../skills/pi-handoff/SKILL.md) for interactive work.

With folder restrictions, delegation from an allowed provider locks the parent before results arrive.
Without `bwrap` (including on macOS), other providers cannot run Bash while restrictions apply.
Neither example config activates until you copy it into the agent folder or deploy it from an overlay.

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
