# Rex handoff for Pi

Opt in from an interactive Pi 1.7.0 terminal in Rex:

```sh
pi -e "$PWD/pi/rex-handoff/index.ts"   # from the root of this repository
```

To resume an existing parent conversation, add `--resume` from its project directory.
Type `/rex-handoff` for examples. Both the slash command and the `rex_handoff` model tool take the same fields. The model tool is for explicitly requested actions only; it asks the owner in the **parent** pane before starting work or sending a message. Entering the slash command is direct authorization for its arguments.

| Action | Fields besides `action` and `name` |
| --- | --- |
| `start` | `ref`: explicit local Git ref or commit; `brief`: scoped task; `repo`: checkout path (optional, defaults to Pi's cwd) |
| `status` | None |
| `send` | `requestId`: caller-chosen ID unique in this worker runtime; `delivery`: `prompt` or `steer`; `text`: one plain user message |
| `wait` | `receipt`: from `start` or `send`; `seconds`: explicit deadline, subject to the tool schema's limit |

Start delegates to the existing [handoff driver](../../skills/pi-handoff/handoff), explicitly with `--setup none --control`. It returns the name, full block ID, branch, worktree and kickoff receipt. Only the brief is attached, not the parent's conversation. Rex opens the normal interactive Pi next to the verified invoking block without moving focus. The parent is not replaced. `REX_BLOCK` must match `rex whoami --json`; no focused-pane fallback. The controller is not registered in a handoff worker.

- `status` queries the running extension, not the legacy `status.json` or terminal text. If Pi hasn't bound the control endpoint yet (including during the built-in startup trust screen), or has exited, it reports `unavailable`. Look at the worker pane. `pending-dialog` covers Pi's extension UI prompt events, not every built-in screen or external program.
- `send` with `prompt` is for idle Pi; `steer` may queue while busy. `accepted` acknowledges a call to Pi's structured message API, **not** queue consumption, successful delivery, completion, or task success. The `tracking` field includes the request ID and receipt; `state` is the pre-dispatch worker state. New sends are refused while an observed dialog is pending. Slash commands and prompt templates are not expanded on delivery. The same request ID, delivery and text return the same receipt without a second dispatch within one worker runtime. If the acknowledgement is lost, check the visible worker before resending; a restart or reload loses deduplication.
- `wait` reports session-level `settled` only after Pi observes the receipt's tagged user message followed by `agent_settled`. An unrelated turn, startup idle, or an intermediate `agent_end` is not enough. `aborted` means the session aborted while tracking the receipt; `observed: false` means the message had not been seen in the conversation. `pending-dialog` returns so the owner can answer in the worker, then wait again. `timeout` does not stop the worker. A prompt rejected by Pi's async preflight or changed/consumed by an input hook might not yield a receipt observation and can time out. Inspect the worker's reply and branch separately from settlement.

The prototype uses an owner-only Unix socket with bounded one-shot messages. Its address lives in the private handoff run directory (`PI_HANDOFF_HOME` or `~/.cache/pi-handoff`); the socket itself is under a short temporary path for macOS. It is removed on normal exit or reload; after a hard kill, a stale descriptor and temporary directory can remain but cannot report a live worker. Reload binds a new endpoint with fresh receipts; changing the worker's Pi session disconnects control. This is local-only and is not protection from other processes under the same OS user. Worktrees isolate Git changes, not OS permissions. Start can leave a worktree or pane if a later launch step fails; inspect before retrying.

Legacy CLI starts are unchanged. Use the native command/tool, not legacy `send` or `wait`, for native control. The driver still owns worktree cleanup and keeps the branch for review.

## Checks

With Node supporting TypeScript type stripping and the installed Pi 1.7.0 host modules (override their release directory with `PI_INSTALL`):

```sh
node --test pi/rex-handoff/handoff.test.ts
```

The tests use fixture repositories, a fake Rex CLI and Pi callbacks, and real local sockets. No agent is started.

## Live smoke test (owner only)

Run from the root of this repository in a Rex terminal. Use a disposable repository and its test-only dialog fixture:

```sh
prototype=$PWD
scratch=$(mktemp -d)
repo="$scratch/repo"
mkdir -p "$repo/.pi/extensions"
cp "$prototype/pi/rex-handoff/dialog-smoke.ts" "$repo/.pi/extensions/"
git -C "$repo" init -b main
git -C "$repo" add .pi/extensions/dialog-smoke.ts
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit -m 'Add smoke dialog'
cd "$repo"
PI_HANDOFF_HOME="$scratch/state" pi --no-approve -e "$prototype/pi/rex-handoff/index.ts"
```

1. In the parent, enter `/rex-handoff {"action":"start","name":"smoke","ref":"main","brief":"REX_HANDOFF_DIALOG_SMOKE: Reply with SMOKE-OK. Do not edit files."}`. Keep typing in the parent to verify focus stayed there. Save the returned block ID and kickoff receipt. Verify the right pane is normal interactive Pi in the reported worktree.
2. If the worker shows Pi's built-in project trust screen, focus the worker yourself and trust the disposable project **for this session only** so its smoke fixture loads. Leave the **Rex handoff smoke dialog** unanswered. Back in the parent, use `/rex-handoff {"action":"status","name":"smoke"}` and `/rex-handoff {"action":"wait","name":"smoke","receipt":"<kickoff receipt>","seconds":15}`. Both should show `pending-dialog`. A new `send` should report `pending-dialog` and leave the dialog untouched.
3. Answer the smoke dialog directly in the worker. Wait again on the kickoff receipt. Expect session-level `settled`, then check `SMOKE-OK` in the pane. Type a harmless question directly into the worker to verify it still accepts normal input. Back in the parent, ask the model to use `rex_handoff` to send an explicit follow-up (e.g. `requestId: review-1`, `delivery: prompt`, text `Reply REVIEW-OK without editing files`). Check the parent approval, the separate `accepted` receipt, and settlement on `wait`. Try with an unknown handoff name; expect `unavailable` and no message in the worker.
4. Quit the worker yourself. Verify parent status is `unavailable`. Quit the parent, then run the existing cleanup from the original Rex terminal. Inspect the disposable worktree before removing it:

   ```sh
   REX_SESSION=$(rex whoami --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["session_id"])') &&
     PI_HANDOFF_HOME="$scratch/state" REX_SESSION="$REX_SESSION" "$prototype/skills/pi-handoff/handoff" clean smoke
   ```
