# Night queue

Agents queue CPU-heavy checks here instead of running them while you use the Mac. A LaunchAgent
runs the queue when the Mac is idle, cool and on AC power. The runner accepts local Git worktrees
on macOS.

## Queue a job

```sh
night-queue enqueue --repo ~/projects/my-app -- npm test
```

`enqueue` prints the job id. It records the worktree, `git rev-parse HEAD`, the time and the
caller: the first set value of `CLAUDE_CODE_SESSION_ID`, `CLAUDE_SESSION_ID`, `PI_SESSION_ID`
or `REX_BLOCK`, else `unknown`.

`enqueue` refuses a command that the repo's allowlist does not permit, and exits 2. Each
allowlist is `night-queue/allowlists/<repo>.txt` in the [private overlay](../README.md#private-overlay)
([example](../example/night-queue/allowlists/my-app.txt)): one command prefix per line, compared token by token.
Without an allowlist every command is refused. `<repo>` is the folder name of the main checkout, so all worktrees of a repository share one
file. The queue runs the argument vector directly, never through a shell.

## Read the results

| Command | Shows |
|---|---|
| `night-queue status` | queued, running and finished jobs |
| `night-queue report [--since 12h \| 2d \| 2026-12-18]` | one line per finished job: id, state, worktree, command, exit code, duration, log path, and both commits when HEAD moved |
| `night-queue cancel <id>` | cancels a queued job, or stops a running one (SIGTERM to its process group) |
| `night-queue clear-finished` | removes finished jobs and their logs |

State and logs are in `~/.local/state/agent-config/night-queue/` (`NIGHT_QUEUE_STATE` overrides it).
The runner's own log is `~/Library/Logs/agent-config-night-queue.log`.

## When a job runs

`night-queue/config.json` in the private overlay replaces the shipped [config.json](config.json).

`night-queue run` starts the next job only when every condition holds. It checks them again
before each further job.

| Condition | Source | Setting |
|---|---|---|
| Inside the window | local clock | `window` in [config.json](config.json). `window_overrides` maps the date an evening starts (`YYYY-MM-DD`) to a different window for that night only. |
| On AC power | `pmset -g batt` | — |
| Thermal state nominal | `NSProcessInfo.thermalState`, else `pmset -g therm` | — |
| User idle long enough | `HIDIdleTime` from `ioreg -c IOHIDSystem` | `idle_minutes` in [config.json](config.json) |
| No other queue job runs | a lock on `run.lock` in the state folder | — |

The next job is the one whose command prefix has the shortest recorded duration (the most
recent run). Prefixes without a recorded run follow, oldest first. A job whose worktree is
gone, or whose command left the allowlist, is marked `skipped`. When HEAD moved since enqueue,
the job runs anyway and records both commits. A job left `running` by a runner that died
becomes `interrupted`.

A running job is not stopped when the window ends or the user returns.

## Install the schedule

The LaunchAgent calls `run` every 15 minutes. It is opt-in, and the installer does not load it.
From the root of this repository:

```sh
name=local.agent-config.night-queue
sed -e "s|{{REPO}}|$PWD|g" -e "s|{{HOME}}|$HOME|g" night-queue/$name.plist > ~/Library/LaunchAgents/$name.plist
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/$name.plist
```

Check it with `launchctl print gui/$(id -u)/local.agent-config.night-queue`. To remove it, run
`launchctl bootout gui/$(id -u)/local.agent-config.night-queue` and delete the plist. The
LaunchAgent does not see your shell's `AGENT_CONFIG_PRIVATE`. It uses `~/.config/agent-config`.

## Test

```sh
python3 -m unittest night-queue/test_night_queue.py
```

The tests use a throwaway git repository, fake probes and trivial commands.
