# Agent Containment (`contain`)

Zero-daemon macOS containment for untrusted or cloud-connected coding/AI agents. Combines an OS-level Seatbelt (`sandbox-exec`) profile with a per-run loopback HTTP/HTTPS `CONNECT` egress proxy enforcing a domain allowlist.

Zero external dependencies — standard Python 3 library only.

## Usage

```sh
contain/contain [OPTIONS] -- COMMAND [ARGS...]
```

### Examples

Run an agent completely offline inside the current directory:

```sh
contain/contain --offline -- claude
```

Allow only Anthropic API calls and write access inside a specific workspace:

```sh
contain/contain --workspace ~/Developer/scratch --profile anthropic -- claude
```

Combine profiles, add custom domains, deny an extra directory, and record proxy decisions:

```sh
contain/contain \
  --profile github \
  --allow api.anthropic.com \
  --allow '*.example.com' \
  --deny ~/Documents/private \
  --audit-log /tmp/agent-egress.log \
  -- python3 agent.py
```

Let an agent write its own state directory as well as the workspace. A deny path still wins:

```sh
contain/contain --workspace ~/Developer/scratch --write ~/.pi/agent --profile dev -- pi -p "…"
```

Preview the resolved allowlist and generated Seatbelt profile without running anything:

```sh
contain/contain --profile dev --dry-run -- claude
```

List built-in profiles:

```sh
contain/contain --list-profiles
```

## Built-in Profiles

| Profile | Allowed Domains |
| --- | --- |
| `offline` | *(none — all network blocked)* |
| `anthropic` | `api.anthropic.com` |
| `openai` | `api.openai.com` |
| `gemini` | `generativelanguage.googleapis.com` |
| `github` | `github.com`, `*.github.com`, `raw.githubusercontent.com`, `objects.githubusercontent.com` |
| `audit` | `anthropic` + `openai` + `gemini` + `osv.dev`, `api.osv.dev`, `github.com`, `raw.githubusercontent.com` |
| `dev` | `anthropic` + `openai` + `gemini` + `github` + `pypi.org`, `files.pythonhosted.org`, `registry.npmjs.org` |

## Security Boundaries

- **Filesystem writes**: Denied by default; allowed only inside `--workspace` (default: current directory), `/tmp` (`/private/tmp`), `$TMPDIR`, and terminal devices (`/dev/null`, `/dev/tty*`).
- **Sensitive personal paths**: Both reads and writes are explicitly denied (placed last in the Seatbelt profile so last-match-wins applies even if `--workspace` is an ancestor):
  - `~/Library/Mobile Documents/iCloud~md~obsidian`
  - `~/Library/Keychains`
  - `~/.ssh`
  - `~/.gnupg`
  - `~/.aws`
  - `~/.config/gh`
  - Cloud CLIs' sign-ins: `~/.config/gcloud`, `~/.docker`
  - Browser profiles: `~/Library/Cookies`, `~/Library/Safari`, and the Chrome, Brave, Edge, Arc and Firefox folders in `~/Library/Application Support`
  - Any additional `--deny PATH` entries.
- **Network egress**:
  - Offline mode (`--offline`, or default when no domains are allowed): Seatbelt enforces `(deny network*)`.
  - Proxy mode (`--proxy`, or automatically enabled when `--allow` or a networked `--profile` is used): Seatbelt denies all network except `127.0.0.1:<ephemeral-port>`. The per-run proxy validates every `CONNECT` and HTTP target against the allowlist, rejects non-matching hosts with `403 Forbidden`, logs blocked attempts to `stderr` (or `--audit-log`), and exits cleanly when the child process finishes.

## Limits & Caveats

- **`sandbox-exec` deprecation**: Apple marked `sandbox-exec` and custom SBPL profiles as deprecated, though `/usr/bin/sandbox-exec` remains functional on current macOS releases. Future macOS updates could change or remove it.
- **Read access outside denied paths**: System libraries, runtimes, and non-denied paths remain readable so standard CLIs (Python, Node, Git, Homebrew) can execute. Pass `--deny` for any additional private directories you want hidden.
- **Proxy-unaware clients**: Tools that ignore `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` cannot bypass the proxy (Seatbelt blocks direct outbound connections), so their requests will simply fail.
- **Allowlisted domains are trusted**: The proxy filters by hostname, not TLS payload inspection. Any data sent to an allowlisted domain is permitted.

## Tests

```sh
python3 -m unittest discover -s contain
```
