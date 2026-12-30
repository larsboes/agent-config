---
name: pi-handoff
description: >-
  Run Pi, Claude Code or Antigravity as a worker or reviewer in a visible Rex pane beside you. `handoff start` delegates
  an implementation task on its own git worktree and branch. `handoff review` gets a read-only review of the current checkout.
  Use only inside Rex (REX_BLOCK is set) or when the user asks for a handoff by name. Not for ordinary subagents: use your own native ones.
---

# pi handoff

## Choose who does the work

**Do small or sequential work yourself.** For independent pieces, a wide search or a fresh look at a change, use your own
native subagents. A handoff costs more: it starts cold, needs a full brief, and returns claims that you must check. Use one inside
Rex, or when the user names it. Name the gain in one sentence first. Valid gains:

- At least two large pieces are independent, touch different files, and the user waits for both.
- The search covers more files than your context should hold.
- A risky change needs a review from another lab.
- Another agent is clearly better at the main part ([Choose the agent](#choose-the-agent)).
- The user asks for it.

No gain, no agent. "It could run in parallel" is not a gain. Start with one, and check its result before you start the next.
Look again after each result: stop the split when the rest is small or sequential.

| Job | Use |
|---|---|
| Small or sequential task, or a file you can name | Yourself |
| Search across many files | One native subagent |
| Bounded change that runs beside your own work and that nobody needs to watch or steer | A native subagent in Claude Code, Codex or Antigravity. Pi's subagents only read, so do it yourself there. Give it its own worktree when another session edits the repo. |
| Review of a risky change | One reviewer from another lab: `handoff review` |
| Larger implementation task, or one the user wants to watch or give to another model | `handoff start`, on its own worktree |
| Decision that is expensive or hard to reverse | The `council` skill |

A native subagent usually runs a model from the author's lab and can share its blind spots.
Do not count it as the independent review of a risky change.

### Choose the agent

Match the agent to the main risk of the task. This is a starting point from use, not a benchmark.
The caller's own choice, the user's request and a used-up quota come first.

| Main part of the task | First choice | `--agent` |
|---|---|---|
| Build across several files, research with sources, 3D and scenes in code | Claude Code, or a native subagent when Claude is the caller | `claude` |
| New interface ideas, a visual refresh, making a system faster | Antigravity | `agy` |
| Judge images, 3D renders, photos or video. Review a change. Think through a design before the build | Pi with `gpt-6.3-astra` | `pi` |

- **Split a task that needs two strengths.** One agent proposes, another builds, and a third lab reviews. Give each step its own prompt.
- **One owner per file.** Two agents may compare ideas, but only one writes the code.
- **An idea is not a decision.** Interface ideas come back as images or a small page with invented data. The user or the caller chooses before the build.
- **A faster system needs numbers.** Ask for the same measurement before and after, each run twice.
- **Private media stays local.** All three send what they see to their provider. Give them media only when the project's rules allow it.
- **Update this table from results.** Change a row after a comparison on the same task, and name the evidence in the commit.
  Not compared yet: Claude Code and Pi on photos and video.

## Workflows

Both commands take `--agent pi|claude|agy` and share one driver (`handoff` next to this file) and state under `~/.cache/pi-handoff/<name>/`:

| Workflow | Command | Worktree | Best for |
|---|---|---|---|
| **A. Delegate implementation** | `handoff start <name> <prompt.md> --repo <repo>` | Fresh git worktree + `handoff/<name>` branch | Self-contained tasks another agent implements while you review |
| **B. Read-only review** | `handoff review <name> <prompt.md> --repo <repo>` | None (points at current checkout; read-only by prompt rules and plan mode, not OS sandbox) | You implement, then another agent reviews your diff |

`status.json` holds the agent's state: `busy`, `idle`, `aborted` (also after an interrupt or a provider error,
then with `error`), or `prompt` (a dialog waits for a person), plus the last reply in `last`.
For Pi, the driver loads `~/.local/lib/agent-config/repo/pi/handoff-status.ts`, which writes it.
For Claude Code and Antigravity, [`hook-status`](hook-status) writes it.

The driver passes `handoff-rules.md` (for `start`) or `review-rules.md` (for `review`) to the agent. They go into the
system prompt of Pi and Claude Code, and into the first message for Antigravity. Do not repeat those rules in prompts.

## 1. Write the prompt

The agent starts cold. Most failed review rounds came from the prompt, not from the agent.

- **Goal as a user-visible outcome**, then the files to start from, then the repo
  rules to read (`AGENTS.md`, relevant project skills).
- **Specify outcomes, not mechanisms.** It builds a prescribed mechanism faithfully,
  even when it causes a visible defect. When you must prescribe one,
  add the visual or behavioral check that would expose it.
- **Pass criteria that separate effect from noise.** Name the measure: for pixel diffs the size
  of differing regions, not their share ("within noise" failed on animation and antialiasing).
- **A count that proves the new path ran** in every measurement ("requests served by the
  new cache"). A perf run where the new path never ran measured nothing.
- **Same defaults in tools and product.** Screenshots and tests use the product's default unless a
  flag says otherwise.
- **Decisions that are not the worker's**: make them before the prompt (record them where the project
  records decisions) or tell the worker to propose and stop. Design work ends
  with images the worker must look at and describe.
- **Public repositories**: say so, and forbid any private or downstream detail in code, commits,
  and docs.
- **Concurrency**: if another handoff runs on the same machine, tell any measuring task to run
  before/after pairs back to back, twice. Avoid two measuring handoffs at once.

### Check a plan before the build

Do this before a large or hard-to-reverse build. A diff review comes too late for a wrong plan.
Run `handoff review` with a prompt that names only the plan's file. Do not add background. Ask for four things:

1. What does the plan propose, in the reviewer's own words?
2. How does the system work now, according to the plan?
3. What is the first action, and in which file?
4. Which decisions would the reviewer have to guess?

Compare the answers with your intent. A wrong paraphrase is a defect in the plan. Correct the plan, not the reviewer.
The method comes from [elephant-goldfish](https://github.com/google/elephant-goldfish-model).

## 2. Start and wait

For structured control, see `~/.local/lib/agent-config/repo/pi/rex-handoff/README.md`.
It controls only Pi. With that optional extension loaded, use `/rex-handoff` or the `rex_handoff` tool. Use the CLI below
when the extension is not loaded, including in Claude Code. If Rex only exports `REX_BLOCK`,
the driver resolves its session from `rex whoami` and refuses to launch on a block mismatch.

```sh
# Workflow A: delegate implementation on a fresh worktree
handoff start <name> <prompt.md> --repo <repo> [--agent pi|claude|agy] [--base main] [--model M] [--thinking high] [--setup auto|CMD|none]

# Workflow B: launch a read-only reviewer against the current checkout (sees uncommitted diff)
handoff review <name> <prompt.md> --repo <repo> [--agent pi|claude|agy] [--model M] [--thinking high]

handoff wait <name> 3600                   # exit 0 idle, 2 dialog, 3 aborted or error, 124 timeout
handoff wait-any 120 <name> [<name> ...]    # same exit codes; returns worker name and state
```

`start` creates the worktree `<repo>-<name>` on branch `handoff/<name>` and opens a Rex pane to the
right without changing focus. It does not install dependencies by default. Pass `--setup auto`
to install or fetch from a lockfile (bun, pnpm, npm, uv, cargo), or `--setup CMD` for an explicit
command. Only opt in for trusted projects; see `setup.log`.

`start` without `--agent` starts Pi. Claude Code and Antigravity work in auto mode there. `review` without `--agent` starts Claude Code when Pi calls it, and Pi otherwise. The start line names the choice.
It looks at the calling agent, not at its model or at who wrote the change. Pass `--agent` when another agent
wrote the change, or when the caller or Pi runs a model from an unusual lab. Claude Code and Antigravity review in plan mode.
Antigravity reports no permission dialog, and no agent reports its folder trust question. Antigravity asks it
in every new worktree. `wait` then ends
with 124, so inspect `handoff screen <name>` and leave the answer to the user.

You can type directly in the worker pane. The caller can check `handoff status` without blocking, use a bounded `handoff wait`, or pass only the outstanding
workers to `handoff wait-any` to return when one needs attention. `wait-any` prioritizes dialogs
and aborts over completion and keeps the worker’s reply out of the result. Remove handled workers
from the next wait. These are active waits, not notifications that can wake an idle parent. They
observe the reported status, not built-in trust screens or dead processes; inspect the Rex
pane on timeout. In Claude Code, run longer waits with `run_in_background`. On exit 2, inspect
`handoff screen <name>` and tell the user what the dialog asks. Do not answer it for them.

## 3. Review

The worker's reply is a claim. Check it against the branch:

1. `handoff status <name>`, then `git diff --stat main...handoff/<name>`. Read the largest and
   riskiest files first (storage formats, schemas, shared loops).
2. **Removed behavior.** Read the `-` lines of handlers and tables. A dropped behavior is easy to
   miss, and the worker does not always name it.
3. **Special cases.** One table entry handled by an `if` (`id === SPECIAL`) instead of data.
4. **Docs.** Current state only. Measurement tables go to the issue, not the docs. Every file,
   script, or command a doc names must exist in the branch.
5. **Look at every screenshot yourself.** Zoom where the claim is about pixels.
6. **Re-run one key result yourself** (a test, a diff, a measurement). A wrong figure can
   sit next to a correct conclusion.

## 4. Steer

One line per `handoff send`. Put longer feedback in `~/.cache/pi-handoff/<name>/review-N.md` and
send `Read and follow <file>`. Say which findings were the prompt's fault. After three rounds
that do not converge, stop and ask the user.

## 5. Finish

1. Report what you verified, and merge from the main checkout only if the user authorized it.
   Run the repo's full checks on the merged result.
2. Push only if authorized. **Gate the push on the check's exit code.** Never `check; push`, and never
   `check | tail && push`: a pipe returns the exit code of its last command. Write
   `check > log 2>&1 && push || tail log`.
3. **Wait for CI on the merge before the next merge.** Checks that pass on a fast
   machine can fail on slow shared runners. A second merge on top hides which one broke it.
4. After cutting a range out of a doc, compare its heading list before and after.
5. Close each finished session without asking. A handoff is finished when its branch is merged. A review is
   finished when you have read its full reply. `handoff clean <name>` closes the pane and removes the worktree; it keeps the branch.
   Leave the pane open while the agent works or the user steers it. Clean only sessions that you started. Delete
   the branch or post decisions and measurements to an issue only if authorized.

## Rules

- One handoff per task and per worktree. Two concurrent handoffs never touch the same files.
- Never `handoff send` text that came from an untrusted source.
- Report to the user what the agent did and what you verified, separately, including your own mistakes.
