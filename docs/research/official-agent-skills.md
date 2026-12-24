# Official agent skills: Google, Anthropic, Cloudflare

Reviewed on 2026-12-24 for this setup: Pi first, then Claude Code and Antigravity, with plain skill folders copied to all three.
**None is installed.** Two ideas were borrowed, and one tool was tried once.

The review read source, official docs and `gh api`. A verdict here fits this setup. It is not a rating of the project.

## What was taken

| Source | Result |
|---|---|
| [google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model) | Borrowed one step: a reader without background restates a plan before the build. See [`pi-handoff`](../../skills/pi-handoff/SKILL.md#check-a-plan-before-the-build). |
| Anthropic's [frontend-design](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/frontend-design) | Borrowed its list of generic looks, shortened, for [new public pages](../../skills/ui-ux-design/references/audit-checklist.md#a-new-public-page). |
| [google/skill-reach](https://github.com/google/skill-reach) | [Tried once](#trial-of-skill-reach). Not kept. |

## google/elephant-goldfish-model

Apache-2.0, v0.2.0, "not an officially supported Google product". A prompt-only plugin with nine skills.
The session that knows the history (elephant) writes the spec. Fresh subagents without it (goldfish) read the spec and report what is unclear.

- **Already here:** state in files, a fresh review of a diff by another lab's model, `red-team`, `council`.
- **Evidence is weak.** Its [FAQ](https://github.com/google/elephant-goldfish-model/blob/b60338c/docs/faq.md) says that completing the workflow
  "does not demonstrate a productivity improvement". One measured review used 176,520 reviewer tokens.
- **Not taken:** the staged flow and its report files. They add a second home for findings.

## googleworkspace/cli (`gws`) and `gwscli`

[`gws`](https://github.com/googleworkspace/cli) is a community project: Apache-2.0, last release v0.22.5 on 2026-03-31.
Its README points agent users to Google's official `gwscli` and says that future development goes there.

| | `gws` | `gwscli` | [`gog`](https://github.com/openclaw/gogcli) |
|---|---|---|---|
| Coverage | Nearly every Workspace API | A curated set of agent commands | Gmail, Calendar, Drive, Docs, Sheets, Tasks and more |
| Limits on an agent | OAuth scopes. No command allowlist found in the source. | Approval by Google for sending, sharing, trashing and deleting | Exact command and tool allowlists, `--gmail-no-send` |
| Untrusted text | Optional Google Cloud service | Not checked | MCP mode always [marks fetched text](https://github.com/openclaw/gogcli/blob/main/docs/mcp.md) |
| MCP | [Removed](https://github.com/googleworkspace/cli/pull/275) | Not checked | Local stdio |
| Source | Open | Closed, telemetry on by default ([guide](https://developers.google.com/workspace/guides/workspace-cli)) | Open, MIT |

- **Choose `gws`** when you need an API that the others lack, such as Forms, Apps Script or Admin.
- **Choose `gog`** when an agent should reach only named commands. This setup does.
- **Look again** when `gog` stalls or has a security failure, or when `gwscli` promises stable commands.
- `gws` ships 95 skills. Most are generated flag tables. The recipe that archives mail has no approval or verification step.

## Other Google items

| Item | Verdict |
|---|---|
| [modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance) | In use as a [fork](../../skills/modern-web-guidance/SOURCE.md) without telemetry. The pin was the upstream head, v1.0.5. |
| [flutter/agent-plugins](https://github.com/flutter/agent-plugins) | Only inside a Flutter project. |
| [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) | Useful for memory leaks and load traces. Usage statistics are on by default. |
| [gemini-skills](https://github.com/google-gemini/gemini-skills) | Only for code against the Gemini API. |
| [design.md](https://github.com/google-labs-code/design.md), [stitch-skills](https://github.com/google-labs-code/stitch-skills) | Skip. A second home for design tokens, and a hosted service with a key. |
| [googlemaps/agent-skills](https://github.com/googlemaps/agent-skills) | Skip. It loads instructions at run time, so a reviewed copy does not stay fixed. |
| [conductor](https://github.com/gemini-cli-extensions/conductor) | Skip. Overlaps with project notes and `pi-handoff`. |

## Anthropic items

Source: [claude-plugins-official](https://github.com/anthropics/claude-plugins-official). Most work only in Claude Code.

| Item | Verdict |
|---|---|
| `swift-lsp` | Skip. In a synthetic test, `sourcekit-lsp` was right in a Swift package and reported a false error in a folder without a build description. Xcode projects were not tested. |
| `rust-analyzer-lsp`, `pyright-lsp`, `typescript-lsp` | Skip. Each needs its own server, and the compilers and `lint-edit` already check edits. |
| `security-guidance`, `hookify` | Skip. Overlap with `guard/`, with hooks on most turns. |
| `claude-md-management` | Skip. It edits `CLAUDE.md`, which `prompt/` generates. |
| `session-report`, `receipts` | Skip. `session-review` covers Pi too. |
| `pr-review-toolkit`, `feature-dev`, `ralph-loop` | Skip. Overlap with `/review`, `wrap-up` and `pi/goal.ts`. |
| `claude-security` | A one-time audit in Claude Code at most. Many model calls, and the licence allows use only with Anthropic products. |
| [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) | Built in. An option for routing tests that need only Claude. |
| `project-artifact`, `mcp-tunnels`, `claude-code-setup`, `code-modernization` | Skip. No need found. |

## Cloudflare items

| Item | Verdict |
|---|---|
| [cloudflare/skills](https://github.com/cloudflare/skills) as a plugin | Skip for small Workers. 25 skills, and it registers a server with access to the whole account. |
| `workers-best-practices`, `wrangler` | Skip. The [docs](https://developers.cloudflare.com/llms.txt) return Markdown with `Accept: text/markdown`. |
| `cf-cli` | An option for one migration from Wrangler, in that project only. |
| [MCP servers](https://github.com/cloudflare/mcp-server-cloudflare) | Skip. The docs server adds little over the Markdown pages. The API server can write to the account. |

**Check the advice against your app.** The Workers rules ask for logs. Invocation logs record the address of each request.
Cloudflare hides tokens in it only by [pattern](https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/), so an app with a secret in the path must turn them off.

## Trial of skill-reach

Version 0.1 beta, commit `aa9bd3c`, on copies of 35 installed skills. The nine cases are in [evaluation.md](../../skills/evaluation.md).

| Route | Right skill first |
|---|---|
| Pi with a subscription model, three runs per case | 23 of 27 |
| Offline keyword match, one run per case | 3 of 9 |

- **Found:** one description named a skill that does not exist, and one skill still called its folder a link. Both are fixed.
- **Three of the four misses are doubtful:** the test folder had no installer, so Pi opened skill files while it looked for one. The tool counts every read as a choice.
- **Noise:** the overlap report ranks all pairs. The rewrite suggestions were not useful.
- **Cost:** 27 model calls and 0.98 million prompt tokens. The runs read real files outside the test folder, so it is not a sandbox.
- **Use it again** after a larger change of descriptions. Its guide has the commands.

## Limits

Many items were dismissed on their README or description. Third-party marketplace entries were not reviewed.
Apart from the trial and the language server test, nothing was run.
