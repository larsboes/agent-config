# agent-config

A user-level setup for four coding agents: [Pi](https://pi.dev) first, then Claude Code,
Antigravity (`agy`) and [Codex](https://developers.openai.com/codex). It holds Pi extensions, command guards, session tools, skills and a generator
for one shared prompt. An installer deploys them as real files into your home folder.

It is written for macOS. `contain` and `night-queue` run only there. The rest is untested on Linux.

## Install

You need Git, Python 3, [Bun](https://bun.sh) and Node with npm.

1. Clone the repository. Edit the sources there, not the deployed files.
   Run `./install` after a pull, a source change or a move. Run `/reload` in existing Pi sessions.
2. Fetch the two parts that need a download, from the root of the clone:

   ```sh
   npm ci --prefix pi/pi-web-access --omit=dev --ignore-scripts --no-audit --no-fund
   bash skills/modern-web-guidance/install.sh
   ```

3. Optional: set up a [private overlay](#private-overlay).
4. Read the plan, then install:

   ```sh
   ./install --dry-run
   ./install              # or for one agent: ./install claude
   ```

5. Run `./check`. It exits 0 when everything is in place. `~/.local/bin` must be on your `PATH`.

[`install.json`](install.json) lists everything that is installed:

| Kind | Where it goes |
|---|---|
| Deployed repo | Tracked files and Pi Web Access production packages in `~/.local/lib/agent-config/repo`. Private commands and extensions go in the adjacent `overlay/` folder. |
| Commands | Executable shims in `~/.local/bin` pointing into `~/.local/lib/agent-config` |
| Pi extensions | Extension paths in `~/.pi/agent/settings.json` (`extensions`) pointing into `~/.local/lib/agent-config` |
| Skills | Real copied folders in `~/.claude/skills` for Claude Code, and in `~/.agents/skills` for Pi, Antigravity and Codex |
| Hooks | Entries in `~/.claude/settings.json` and `~/.gemini/config/hooks.json` |
| Permissions | `permissions.allow` rules in `~/.gemini/antigravity-cli/settings.json`. Your own rules stay. |
| Prompts | `~/.claude/CLAUDE.md`, `~/.pi/agent/AGENTS.md`, `~/.gemini/GEMINI.md`, `~/.codex/AGENTS.md` |

The first install replaces legacy links to the listed sources with copies. It leaves unrelated links alone.
The installer checks for conflicting files and edits to managed copies before changing anything.
Move conflicting files aside or use `skip` in the overlay. Generated prompts are rebuilt from source.
For a hand-written prompt, `prompt/prompt apply` keeps a dated backup before replacing it.

When you remove an entry from `install.json` or name it under `skip`, the next install removes its copy,
shim, extension path or hook. The installer keeps a record of hashes and entries it put in place in
`~/.local/state/agent-config/installed.json`. It never removes a file, folder or hook that is not in
that record or that you edited, except legacy symlinks into this repository. It does not remove prompts.
`./check` reports what the next install would update or remove. It also checks deployed
`SKILL.md` files for missing relative Markdown targets and literal parent or deployed repo paths.
It does not check heading anchors, execute examples or validate external URLs.

Before its first change to an agent's JSON file, the installer saves a copy with the suffix
`.before-agent-config`.

To uninstall, delete `~/.local/lib/agent-config`, the command shims, copied skills, extension paths,
hook entries, the `agy-permissions` rules, generated prompts and that record. Remove the runtime overlay only if it is a deployed copy.

## What each piece does

### Guards

[`guard/`](guard) holds the rules for Pi, Claude Code, Antigravity and Codex. Claude Code, Antigravity and Codex call them
as `PreToolUse` hooks. Pi uses them through [`command-guard.ts`](pi/README.md). There are three levels.
[`guard.json`](#private-overlay) names the agents for `light` and `auto`:

| | Strict (default) | `light` | `auto` |
|---|---|---|---|
| Secret files | Blocks a command that names one, also in a note or a search pattern | Blocks a command that reads one that exists. On another host, each name counts. | As `light` |
| Templates and code, such as `.env.example` and `token.ts` | Blocked | Allowed | Allowed |
| Secret variables and the password store | Blocked | Blocked | Blocked |
| `rm -r` and `find -delete` outside build output | Asks you | Refuses and names `trash`, so the agent goes on by itself. On another host it asks you. | The agent decides |
| `git reset --hard`, `git clean`, force push, history rewrite, disk erase, `sudo` | Asks you | Asks you | The agent decides |

`auto` is for an agent whose Auto mode reviews risky commands: `claude`, `agy` and `codex`. Auto judges whether a command fits your request.
It does not check whether a deleted file can come back. When Claude Code or Codex runs without permission checks, the `light` rules apply.
Antigravity does not report its mode, so never use `auto` for it together with `--dangerously-skip-permissions`.

They catch accidents. They are not a sandbox. In Claude Code the hook covers only the Bash tool, so
also add `permissions.deny` rules for the Read and Edit tools.

Antigravity's Auto mode reviews commands by itself. Its plan and accept-edits modes, and their subagents,
ask before each command without an allow rule. The `agy-permissions` entry in [`install.json`](install.json)
allows commands that read, and common tests and linters. Test and build commands run the project's own code.
If you skip `agy-guard`, also skip `agy-permissions`. The guard runs first, so its denials and questions apply to allowed commands too.
Restart open Antigravity sessions after a change.

### Codex

Codex gets the shared prompt, the skills and the guard. Its sandbox and approval settings are your own.

Codex skips a new or changed hook until you trust it: open `/hooks` in the CLI, or **Settings > Hooks** in the app.
A Codex hook cannot ask, so [`codex-hook.ts`](guard/codex-hook.ts) refuses a command that is hard to undo and tells the agent to show it to you.

The prompt and a long project `AGENTS.md` together can exceed the 32 KiB that Codex reads by default. It drops the rest.
The installer does not manage `~/.codex/config.toml`, because Codex writes to it. Add this line above the first table:

```toml
project_doc_max_bytes = 131072
```

### Pi extensions

[`pi/README.md`](pi/README.md) describes the extensions and the web search setup.

### Tools

| Tool | What it does |
|---|---|
| [`claude-statusline`](statusline/claude-statusline) | Shows the model, context use and quota use in Claude Code's status line. Needs `jq`. |
| [`lint-edit`](lint-edit/lint-edit) | Lints one file right after an agent edits it. Wired for Claude Code and Pi. A linter that is not installed is skipped. |
| [`agent-sessions`](agent-sessions/agent-sessions) | Lists the agent sessions active in each repository: what each one is about, whose turn it is and the uncommitted files it edited |
| [`council`](council/council) | Puts one decision to a model from each of Anthropic, OpenAI and Google, through the `claude`, `pi` and `agy` command lines. Your question goes to all three. |
| [`watch-video`](watch-video/watch-video) | Answers a question about a video from its picture and sound, through `agy`. `--private` makes frames and a transcript on the Mac instead. |
| [`contain`](contain/README.md) | Runs an agent in a macOS sandbox with a network allowlist |
| [`session-review`](session-review/session-review) | Reports skill requests and results, corrections and repeated phrases from local logs. The output quotes your messages, so do not commit it. |
| [`night-queue`](night-queue/README.md) | Queues heavy checks and runs them when the Mac is idle. Opt-in. |

Run `session-review --days 14 --json` to inspect skill activity. `skills` and `other_skills`
count read and invocation requests, including failures and unconfirmed attempts. Use `skill_events`
for successful reads, successful Claude skill invocations, failures, unconfirmed requests,
tool argument mentions and typed commands. Pi batches use recorded nested calls, not script text.
`incomplete_batches` counts truncated records. Older logs can omit calls. A read does not prove
that a skill guided the answer. Do not compare these totals with the old path-match counts.

### Skills

Use the [routing and writing cases](skills/evaluation.md) when changing a skill description or the prompt.
The cases test judgment manually. The automated checks cover file layout and references.

| Skill | Use |
|---|---|
| [`agent-browser`](skills/agent-browser/SKILL.md) | Drive a signed-out browser with the agent-browser CLI |
| [`council`](skills/council/SKILL.md) | Run a council and check its verdict |
| [`first-principles`](skills/first-principles/SKILL.md) | Separate real constraints from inherited ones |
| [`modern-web-guidance`](skills/modern-web-guidance/SKILL.md) | Read local guides on current HTML, CSS and JavaScript |
| [`pi-handoff`](skills/pi-handoff/SKILL.md) | Run Pi, Claude Code or Antigravity as a worker or reviewer in a visible pane of the Rex terminal |
| [`red-team`](skills/red-team/SKILL.md) | Stress-test a proposal, architecture, compliance argument, or sensitive email before committing or sending |
| [`root-cause`](skills/root-cause/SKILL.md) | Investigate an observed failure, regression, or recurring incident |
| [`controlled-english`](skills/controlled-english/SKILL.md) | Rewrite instructions so that an agent cannot misread them |
| [`human-writing`](skills/human-writing/SKILL.md) | Draft and revise prose for people |
| [`knowledge-structure`](skills/knowledge-structure/SKILL.md) | Decide where a fact goes, and how to link and cite it |
| [`ui-ux-design`](skills/ui-ux-design/SKILL.md) | Review one screen or interaction. Check [Apple guidance](skills/ui-ux-design/references/apple.md) on demand. |
| [`vision`](skills/vision/SKILL.md) | Write the one-page note that decides which changes fit a project |
| [`watch-video`](skills/watch-video/SKILL.md) | Watch a video link or file, and keep private videos offline |
| [`wrap-up`](skills/wrap-up/SKILL.md) | Finish a task in a fixed order: check, prove, review, install, docs, commit, report |

### Prompt

[`prompt/`](prompt/README.md) builds the user-level prompt of each agent from shared rules, the
agent's tool names and your private text.

## Private overlay

Facts about you, your folders and your own skills stay out of this repository. Keep them in a
folder of your own, for example in a private repository. Start from the sample:

```sh
cp -R example ~/my-agent-overlay
./install --private ~/my-agent-overlay
```

`--private` saves the source path in the install record. It copies runtime settings to
`~/.config/agent-config` without creating links. A legacy link there migrates on the next install.
The prompt generator reads the original source. After moving it, run `./install --private NEW_PATH`.
Without a saved source, a regular folder at `~/.config/agent-config` remains its own source.
`AGENT_CONFIG_PRIVATE` overrides the source for one process. It does not update the runtime overlay.

Every file is optional:

| File | Effect |
|---|---|
| `prompt/project.md`, `prompt/profile.md`, `prompt/preferences.md` | Added to every agent's prompt |
| `prompt/core.md`, `prompt/<agent>.part.md` | Replaces the shared file of the same name |
| `install.json` | Adds `commands`, `extensions` and `skills`, with paths relative to the overlay. `skip` names entries to leave out: a file or folder name, a hook name, or `claude-prompt`, `pi-prompt`, `agy-prompt`. |
| `guard.json` | `vault` names a folder of private notes. `protected` lists paths inside it that no agent may touch. `addresses` lists web addresses that no agent may open with a shell command. It stops a careless read, not a program that builds the address itself. `light` and `auto` list the agents with [fewer rules](#guards). Inside the vault, recursive deletion is blocked. If the file is invalid, the guards block every call that they check. |
| `folder-gate.json`, `folder-models.json` | [Pi folder rules](pi/README.md) |
| `watch-video.json` | Names another downloader for a host. `watch-video --help` shows the format. |
| `night-queue/allowlists/<repo>.txt`, `night-queue/config.json` | The commands that the night queue may run, and its schedule |

After a change to the overlay, run `./install` again.

## Test

`./verify` runs every test and check in this repository, one after the other. `./verify --list` shows
the parts, and `./verify lint bun` runs two of them. The tests use
temporary folders. You need `uv`, `shellcheck`, `typos` and the development dependencies below.
The handoff test uses the installed Pi by default. Without it, run `PI_INSTALL="$PWD/pi" ./verify`
after installing the dependencies. [CI](.github/workflows/verify.yml) runs that check on macOS for pull requests and pushes to `main`.

```sh
bun install --cwd pi --frozen-lockfile
bun install --cwd pi/pi-questions --frozen-lockfile
npm ci --prefix pi/pi-web-access --ignore-scripts --no-audit --no-fund
./verify
```

## Projects I use and like

This setup depends on these projects, includes parts of them or takes ideas from them.

| Project | Relation | What it does here |
|---|---|---|
| [Pi](https://github.com/earendil-works/pi) | Dependency | The coding agent that the extensions run in |
| [pi-web-access](https://github.com/nicobailon/pi-web-access) | Source | Web search and page extraction for Pi, included with local changes |
| [agent-stuff](https://github.com/mitsuhiko/agent-stuff) | Inspiration | Its review extension gave the idea for `/review` |
| [elephant-goldfish-model](https://github.com/google/elephant-goldfish-model) | Inspiration | Its cold reader gave the idea for checking a plan in `pi-handoff` |
| [frontend-design](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/frontend-design) | Source | List of generic looks in `ui-ux-design`, shortened |
| [vision](https://github.com/kunchenguid/vision) | Adapted from | The `vision` skill follows its method: draft from the history, then test with hard cases |
| [no-mistakes](https://github.com/kunchenguid/no-mistakes) | Inspiration | Its evidence and separate review gave the idea for two steps in `wrap-up` |
| [Matt Pocock's skills](https://github.com/mattpocock/skills) | Inspiration | `writing-for-agents` was the checklist for shortening the skills. `diagnosing-bugs` gave `root-cause` its failing command. |
| [LifeOS](https://github.com/danielmiessler/LifeOS) | Adapted from | The `council` and `first-principles` skills follow its methods |
| [agent-browser](https://github.com/vercel-labs/agent-browser) | Dependency, source | Browser command line behind the skill of the same name |
| [Apple Design Skill](https://github.com/dickwu/apple-design-skill) | Inspiration | Match a review question to a specific Apple guideline and distinguish it from design judgment |
| [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance) | Source | Pinned guides on current HTML, CSS and client JavaScript |
| [asd-ste100-skill](https://github.com/danyuchn/asd-ste100-skill) | Source | Origin of the `controlled-english` skill |
| [human-voice](https://github.com/stephenoffer/human-voice) | Source | Linter in `human-writing` |
| [vibecoded-design-tells](https://github.com/JCarterJohnson/vibecoded-design-tells) | Source | Pattern catalog in `human-writing` |
| [pi-vs-claude-code](https://github.com/disler/pi-vs-claude-code) | Inspiration | Its damage-control extension is prior art for the guard on destructive commands |
| [claude-code-hooks-mastery](https://github.com/disler/claude-code-hooks-mastery) | Inspiration | Shows checks that run right after each edit, as `lint-edit` does |
| [Interceptor](https://github.com/Hacker-Valley-Media/Interceptor) | Optional dependency | Controls a signed-in browser and native Mac apps |
| [Rex](https://www.superlogical.com/rex) | Optional dependency | Terminal in which `pi-handoff` opens visible worker panes |
| [Agent Skills](https://github.com/agentskills/agentskills) | Format | Specification of the skill folder format |
| [Ruff](https://github.com/astral-sh/ruff) | Optional dependency | Python linter that `lint-edit` runs |
| [ShellCheck](https://github.com/koalaman/shellcheck) | Optional dependency | Shell script linter that `lint-edit` runs |
| [actionlint](https://github.com/rhysd/actionlint) | Optional dependency | GitHub Actions linter that `lint-edit` runs |
| [typos](https://github.com/crate-ci/typos) | Optional dependency | Spell checker that `lint-edit` runs |
| [Pi: The Minimal Agent Within OpenClaw](https://lucumr.pocoo.org/2026/1/31/pi/) | Inspiration | Describes skills that are built by hand and removed when unused |
| [What I learned building a coding agent](https://mariozechner.at/posts/2025-11-30-pi-coding-agent/) | Inspiration | Argues for command-line tools with a README over always-loaded tools |

[Official agent skills](docs/research/official-agent-skills.md) reviews what Google, Anthropic and Cloudflare publish, and why most of it is not used here.

## People to learn from

They write about agentic engineering from daily use. Take one idea at a time and test it in your own setup.

| Person | Start with | Worth it for |
|---|---|---|
| [Kun Chen](https://www.youtube.com/@kunchenguid) | [Your agents need your vision](https://www.youtube.com/watch?v=X3bhjQbxnMg), [Agentic engineering workflow](https://www.youtube.com/watch?v=iQyg-KypKAA) | Direction, proof and review when many agents work at once |
| [IndyDevDan](https://www.youtube.com/@indydevdan) | [claude-code-hooks-mastery](https://github.com/disler/claude-code-hooks-mastery) | Hooks, Pi extensions and small demo repositories |
| [Armin Ronacher](https://lucumr.pocoo.org/) | [Pi: The minimal agent within OpenClaw](https://lucumr.pocoo.org/2026/1/31/pi/) | Skills that you build yourself and throw away |
| [Mario Zechner](https://mariozechner.at/) | [What I learned building a coding agent](https://mariozechner.at/posts/2025-11-30-pi-coding-agent/) | A small harness, and command-line tools over MCP |
| [Matt Pocock](https://github.com/mattpocock/skills) | [writing-for-agents](https://github.com/mattpocock/skills/blob/main/skills/productivity/writing-for-agents/SKILL.md) | Short, precise instructions for agents |
| [Daniel Miessler](https://danielmiessler.com/) | [LifeOS](https://github.com/danielmiessler/LifeOS) | A personal agent system |
| [Jesse Vincent](https://blog.fsck.com/) | [So which model should I use for what?](https://blog.fsck.com/2026/12/09/model-capabilities/) | [Superpowers](https://github.com/obra/superpowers), and choosing models across labs |
| [Geoffrey Huntley](https://ghuntley.com/) | [Automatically verifying software via loops of agony](https://ghuntley.com/agony/) | Property-based tests that check an agent's work |
| [Simon Willison](https://simonwillison.net/) | [shot-scraper video](https://simonwillison.net/2026/Dec/13/shot-scraper-video/) | Careful notes on new tools and models |

## Licences

Own work is under the [MIT licence](LICENSE). These parts have other authors:

| Part | Origin | Licence |
|---|---|---|
| `pi/pi-web-access` | [nicobailon/pi-web-access](https://github.com/nicobailon/pi-web-access), with [local changes](pi/pi-web-access/UPSTREAM.md) | [MIT](pi/pi-web-access/LICENSE) |
| `pi/review.ts` | Idea and API use follow `extensions/review.ts` in [mitsuhiko/agent-stuff](https://github.com/mitsuhiko/agent-stuff) | Apache-2.0 |
| `skills/council`, `skills/first-principles`, the method of `council/` | Adapted from [LifeOS](https://github.com/danielmiessler/LifeOS) by Daniel Miessler | [MIT](skills/council/LICENSE-LifeOS) |
| `skills/vision` | Adapted from [kunchenguid/vision](https://github.com/kunchenguid/vision) by Kun Chen | [MIT](skills/vision/LICENSE) |
| `skills/controlled-english` | [danyuchn/asd-ste100-skill](https://github.com/danyuchn/asd-ste100-skill), [modified](skills/controlled-english/SOURCE.md) | [MIT](skills/controlled-english/LICENSE) |
| `skills/human-writing` | [stephenoffer/human-voice](https://github.com/stephenoffer/human-voice) and [JCarterJohnson/vibecoded-design-tells](https://github.com/JCarterJohnson/vibecoded-design-tells), [modified](skills/human-writing/SOURCE.md) | MIT: [human-voice](skills/human-writing/LICENSE-human-voice), [vibecoded-design-tells](skills/human-writing/LICENSE-vibecoded-design-tells) |
| The list of generic looks in `skills/ui-ux-design` | [anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official/tree/main/plugins/frontend-design), shortened and reworded | [Apache-2.0](skills/agent-browser/LICENSE) |
| `skills/agent-browser` | [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser), [modified](skills/agent-browser/SOURCE.md) | [Apache-2.0](skills/agent-browser/LICENSE) |
| `skills/modern-web-guidance` | [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance), [modified](skills/modern-web-guidance/SOURCE.md) | [Apache-2.0](skills/modern-web-guidance/LICENSE) |
