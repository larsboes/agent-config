---
name: wrap-up
description: Finish a coding task in order - check, prove, review risky changes, install, update docs, commit only this session's files, report. Use when the owner says "wrap up", "finish", "close this out" or "commit this", or at the end of a task in a repo. Commits and pushes by the global rule "Commit and push when done".
---

# Wrap up

Run the steps in order. Stop at the first step that fails, fix it, and run that step again.
The repository's `AGENTS.md` owns the commands. This skill only fixes the order.

1. **List this session's files.** Run `agent-sessions .` (the installer puts it in `~/.local/bin`). Look for the
   "you" marker. Check each uncertain path with `git diff` and inspect new files.
   Antigravity has no edit log here. If attribution is missing, compare each change with
   your tool calls. Leave unrelated or uncertain changes unstaged.
2. **Check.** Run the repository gate that `AGENTS.md` names.
   If `AGENTS.md` names none, run the tests of the tool you changed. Read the exit code, not the summary line.
3. **Prove it.** Show the change working the way its user meets it, not only a passing test.
   - Visible change: a picture before and after. Use a clip when it moves. Look at them yourself first.
   - Other behavior: the command and the output lines that show the new path ran.
   - Take the "before" from the base commit in a temporary worktree. If that costs more than the change, show only the "after" and say so.

   Keep the files outside the repository and give their paths in the report.
4. **Get a risky change reviewed.** A change is risky when a mistake could lose data, expose a secret, spend money,
   weaken a guard, break a public interface or be hard to undo. The size of the diff does not matter.
   Use `handoff review` from the `pi-handoff` skill. It picks the reviewer by the calling agent, not by its model. If another agent
   wrote the change, or yours runs another lab's model, pass `--agent` so that the lab differs. Give it the
   owner's request and the diff, not your reasoning. Check each finding yourself and fix the real ones.
   If no other model is available, or the review stops before its verdict, say so in the report.
5. **Install.** If the change runs from an installed copy, run the install command from the
   `AGENTS.md` install table and check that the running copy is the new one.
6. **Update the docs.** In the note that owns the task (usually in `docs/`):
   - tick the items your change completes, with the commit once it exists;
   - update the next step where the project keeps it: a `next:` line, or the record that its `AGENTS.md` names;
   - write what you checked, what you did not check and why, and each follow-up you flagged.
7. **Commit.** Stage the files from step 1 by name (`git add <path>…`), never `git add -A` or
   `git add .`. Write the message by the global Writing rules: the first line says what changed;
   the body says why and names any behavior you removed. Add the attribution lines the harness
   asks for. Do not ask first, unless the repository's `AGENTS.md` turns commits off.
8. **Push** by the global rule "Commit and push when done": `git fetch`, stop if the branch
   diverged, then push or ask as that rule says for this folder.
9. **Report.** One line per changed area, the check result with its numbers, the proof, the review result, and each item
   you could not verify.
