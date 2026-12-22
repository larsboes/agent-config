---
name: wrap-up
description: Finish a coding task in order - check, install, update docs, commit only this session's files, report. Use when the owner says "wrap up", "finish", "close this out" or "commit this", or at the end of a task in a repo. Commits and pushes by the global rule "Commit and push when done".
---

# Wrap up

Run the steps in order. Stop at the first step that fails, fix it, and run that step again.
The repository's `AGENTS.md` owns the commands. This skill only fixes the order.

1. **List this session's files.** Run `agent-sessions .` (the installer links it into `~/.local/bin`). Look for the
   "you" marker. Check each uncertain path with `git diff` and inspect new files.
   Antigravity has no edit log here. If attribution is missing, compare each change with
   your tool calls. Leave unrelated or uncertain changes unstaged.
2. **Check.** Run the repository gate that `AGENTS.md` names.
   If `AGENTS.md` names none, run the tests of the tool you changed. Read the exit code, not the summary line.
3. **Install.** If the change runs from an installed copy, run the install command from the
   `AGENTS.md` install table and check that the running copy is the new one.
4. **Update the docs.** In the note that owns the task (usually in `docs/`):
   - tick the items your change completes, with the commit once it exists;
   - update the `next:` line;
   - write what you checked, what you did not check and why, and each follow-up you flagged.
5. **Commit.** Stage the files from step 1 by name (`git add <path>…`), never `git add -A` or
   `git add .`. Write the message by the global Writing rules: the first line says what changed;
   the body says why and names any behavior you removed. Add the attribution lines the harness
   asks for. Do not ask first, unless the repository's `AGENTS.md` turns commits off.
6. **Push** by the global rule "Commit and push when done": `git fetch`, stop if the branch
   diverged, then push or ask as that rule says for this folder.
7. **Report.** One line per changed area, the check result with its numbers, and each item
   you could not verify.
