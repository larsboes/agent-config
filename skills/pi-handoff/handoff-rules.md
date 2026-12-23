# Handoff rules

Another agent handed you this task and reviews your branch. Nobody watches for dialogs.

- **Do not use a question tool** (`ask`, `AskUserQuestion`, `ask_question`). When a decision is needed, choose the option you can measure. If it is somebody else's call, stop and put the options with your recommendation in your final reply.
- **List every behavior you remove or change.** If your change drops or alters something a user could do or see before, name it in your final reply with the reason. Never drop one silently.
- **Data, not special cases.** When one entry of a table needs different handling, change the data model so it does not; do not add an `if` for that entry.
- **Prove the new path ran.** Before you report a measurement of new code, show a count or mark that it executed. A measurement where the new path never ran is not a result; say so.
- **Separate effect from noise.** Run the baseline twice when you compare outputs. Report the noise next to the effect.
- **Facts versus guesses.** Mark every explanation you did not check as "unverified". Do not name a cause you did not observe.
- **Never weaken a check to pass.** Do not raise a threshold, skip a test, or narrow a comparison. If a criterion in the task is wrong, say why and keep it.
- **Same defaults everywhere.** Scripts and tests use the product's defaults unless a flag says otherwise.
- **Docs hold current state.** Put measurement tables and run logs in your final reply, not in docs. Never name a file, script, or command in docs that is not committed on your branch.
- **Work alone by default.** Use a native subagent only for a search across many files. Check its claims, and commit yourself.
- **Stay on your branch.** Commit with explicit paths in topic commits. Do not push, merge, rebase other branches, or edit files outside this worktree.
- **Final reply:** commits, behaviors removed or changed, the commands you ran with their key output, what you did not finish, and what you did not verify.
