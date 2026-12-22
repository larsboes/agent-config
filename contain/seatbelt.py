"""macOS Seatbelt (sandbox-exec) profile generator."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Iterable

DEFAULT_DENY_RELATIVE_PATHS: tuple[str, ...] = (
    "Library/Mobile Documents/iCloud~md~obsidian",
    "Library/Keychains",
    ".ssh",
    ".gnupg",
    ".aws",
    ".config/gh",
    # Other agents' and cloud CLIs' sign-ins. An agent's own state goes in with --write;
    # a deny path still wins, so never list the state directory of the contained agent here.
    ".config/gcloud",
    ".docker",
    # Browser profiles hold cookies and saved sign-ins.
    "Library/Cookies",
    "Library/Safari",
    "Library/Application Support/Google/Chrome",
    "Library/Application Support/BraveSoftware",
    "Library/Application Support/Microsoft Edge",
    "Library/Application Support/Arc",
    "Library/Application Support/Firefox",
)


def escape_sbpl_string(value: str) -> str:
    """Escape a string for safe inclusion inside an SBPL double-quoted literal."""
    if "\x00" in value or "\n" in value or "\r" in value:
        raise ValueError(
            f"Control characters are not allowed in Seatbelt paths: {value!r}"
        )
    return value.replace("\\", "\\\\").replace('"', '\\"')


def _normalize_path(path: str | Path, *, resolve_symlinks: bool = True) -> str:
    expanded = os.path.expanduser(str(path))
    if resolve_symlinks:
        return os.path.realpath(expanded)
    return os.path.abspath(expanded)


def _dedupe(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item not in seen:
            seen.add(item)
            result.append(item)
    return result


def default_deny_paths(home: str | Path | None = None) -> list[str]:
    """Return the default list of sensitive personal paths to deny."""
    base = Path(home) if home is not None else Path.home()
    return [os.path.abspath(str(base / rel)) for rel in DEFAULT_DENY_RELATIVE_PATHS]


def generate_seatbelt_profile(
    workspace: str | Path,
    *,
    proxy_port: int | None = None,
    deny_paths: Iterable[str | Path] = (),
    write_paths: Iterable[str | Path] = (),
    home: str | Path | None = None,
    tmpdir: str | Path | None = None,
) -> str:
    """Generate a macOS Seatbelt (.sb) profile.

    - Allows process execution and general system reads required by CLI tools.
    - Restricts file writes to `workspace`, `/tmp` (`/private/tmp`), `$TMPDIR`, and any extra
      `write_paths` (an agent's own state directory, for example). Deny paths still win.
    - Denies both reads and writes to sensitive personal paths and any extra `deny_paths`.
    - When `proxy_port` is None, blocks all network access.
    - When `proxy_port` is set, restricts outbound network strictly to `127.0.0.1:<proxy_port>`.
    """
    if proxy_port is not None and not (1 <= proxy_port <= 65535):
        raise ValueError(f"proxy_port must be between 1 and 65535, got {proxy_port!r}")

    workspace_raw = _normalize_path(workspace, resolve_symlinks=False)
    workspace_real = _normalize_path(workspace, resolve_symlinks=True)

    env_tmp = tmpdir if tmpdir is not None else os.environ.get("TMPDIR")
    writable_candidates: list[str] = [
        workspace_real,
        workspace_raw,
        "/tmp",
        "/private/tmp",
    ]
    if env_tmp:
        writable_candidates.append(_normalize_path(env_tmp, resolve_symlinks=True))
        writable_candidates.append(_normalize_path(env_tmp, resolve_symlinks=False))
    for extra in write_paths:
        writable_candidates.append(_normalize_path(extra, resolve_symlinks=True))
        writable_candidates.append(_normalize_path(extra, resolve_symlinks=False))
    writable_paths = _dedupe(writable_candidates)

    denied_candidates: list[str] = []
    for p in default_deny_paths(home=home):
        denied_candidates.append(p)
        real_p = os.path.realpath(p)
        if real_p != p:
            denied_candidates.append(real_p)
    for extra in deny_paths:
        raw_p = _normalize_path(extra, resolve_symlinks=False)
        real_p = _normalize_path(extra, resolve_symlinks=True)
        denied_candidates.append(raw_p)
        if real_p != raw_p:
            denied_candidates.append(real_p)
    denied_paths = _dedupe(denied_candidates)

    lines: list[str] = [
        "(version 1)",
        "(deny default)",
        "",
        ";; Core process and runtime permissions",
        "(allow process-fork)",
        "(allow process-exec)",
        "(allow signal (target same-sandbox))",
        "(allow sysctl-read)",
        "(allow mach-lookup)",
        "(allow ipc-posix-shm-read-data)",
        "(allow ipc-posix-shm-write-data)",
        "",
        ";; Allow reading system libraries, runtimes, and workspace files",
        "(allow file-read*)",
        "(allow file-read-metadata)",
        "",
        ";; Allow terminal and null device writes",
        '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))',
        '(allow file-write* (regex #"^/dev/ttys[0-9]+$"))',
        '(allow file-ioctl (literal "/dev/tty"))',
        '(allow file-ioctl (regex #"^/dev/ttys[0-9]+$"))',
        "",
        ";; Allow writes only inside workspace and temporary directories",
    ]

    for path in writable_paths:
        escaped = escape_sbpl_string(path)
        lines.append(f'(allow file-write* (subpath "{escaped}"))')

    lines.extend(
        [
            "",
            ";; Deny reads and writes to sensitive personal paths (last-match-wins)",
        ]
    )
    for path in denied_paths:
        escaped = escape_sbpl_string(path)
        lines.append(f'(deny file-read* file-write* (subpath "{escaped}"))')

    lines.extend(
        [
            "",
            ";; Network policy",
            "(deny network*)",
        ]
    )
    if proxy_port is not None:
        lines.append(f'(allow network-outbound (remote tcp "localhost:{proxy_port}"))')

    lines.append("")
    return "\n".join(lines)
