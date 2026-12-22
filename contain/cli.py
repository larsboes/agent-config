"""CLI entrypoint for macOS Agent Containment."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Sequence

from profiles import PROFILES, DomainAllowlist, resolve_profiles
from proxy import EgressProxy
from seatbelt import generate_seatbelt_profile


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="contain",
        description=(
            "Run an AI/coding agent inside a macOS Seatbelt sandbox with an "
            "optional per-run loopback HTTP/HTTPS egress proxy."
        ),
    )
    parser.add_argument(
        "--workspace",
        default=None,
        help="Directory where writes are allowed (defaults to current working directory).",
    )
    parser.add_argument(
        "--profile",
        action="append",
        default=[],
        help=(
            "Named egress profile to include (repeatable). "
            f"Available: {', '.join(sorted(PROFILES))}."
        ),
    )
    parser.add_argument(
        "--allow",
        action="append",
        default=[],
        metavar="DOMAIN",
        help="Allow an exact domain or *.domain wildcard through the egress proxy (repeatable).",
    )
    parser.add_argument(
        "--deny",
        action="append",
        default=[],
        metavar="PATH",
        help="Additional path to deny reads and writes (repeatable).",
    )
    parser.add_argument(
        "--write",
        action="append",
        default=[],
        metavar="PATH",
        help="Additional path where writes are allowed, e.g. the agent's own state directory (repeatable). Deny paths still win.",
    )

    net_group = parser.add_mutually_exclusive_group()
    net_group.add_argument(
        "--offline",
        action="store_true",
        help="Block all network access (default when no domains are allowed).",
    )
    net_group.add_argument(
        "--proxy",
        action="store_true",
        help="Enable the per-run loopback egress proxy (auto-enabled when --allow or a networked --profile is given).",
    )

    parser.add_argument(
        "--audit-log",
        default=None,
        metavar="PATH",
        help="Write proxy audit events to PATH instead of stderr.",
    )
    parser.add_argument(
        "--log-allowed",
        action="store_true",
        help="Also log allowed proxy requests (blocked requests are always logged).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print resolved allowlist and Seatbelt profile without executing the command.",
    )
    parser.add_argument(
        "--list-profiles",
        action="store_true",
        help="List built-in egress profiles and exit.",
    )
    parser.add_argument(
        "command",
        nargs=argparse.REMAINDER,
        help="Command to execute inside containment (prefix with `--`).",
    )
    return parser


def _strip_command_separator(command: list[str]) -> list[str]:
    if command and command[0] == "--":
        return command[1:]
    return command


def _proxy_env(base_env: dict[str, str], proxy_url: str) -> dict[str, str]:
    env = dict(base_env)
    for key in (
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
        "http_proxy",
        "https_proxy",
        "all_proxy",
    ):
        env[key] = proxy_url
    for key in ("NO_PROXY", "no_proxy"):
        env.pop(key, None)
    return env


def _format_dry_run(
    workspace: str,
    use_proxy: bool,
    allowlist: DomainAllowlist,
    profile_text: str,
    command: list[str],
) -> str:
    mode = (
        "proxy (127.0.0.1:<ephemeral-port>)"
        if use_proxy
        else "offline (network denied)"
    )
    lines = [
        f"Workspace: {workspace}",
        f"Network mode: {mode}",
        "Allowed domains:",
    ]
    if allowlist.patterns:
        for pattern in allowlist.patterns:
            lines.append(f"  - {pattern}")
    else:
        lines.append("  (none)")
    if command:
        lines.append(f"Command: {' '.join(command)}")
    lines.append("")
    lines.append("--- Seatbelt Profile ---")
    lines.append(profile_text.rstrip("\n"))
    return "\n".join(lines) + "\n"


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.list_profiles:
        for name in sorted(PROFILES):
            domains = (
                ", ".join(PROFILES[name])
                if PROFILES[name]
                else "(offline / no network)"
            )
            print(f"{name:10s} {domains}")
        return 0

    try:
        allowlist = resolve_profiles(args.profile, args.allow)
    except ValueError as exc:
        parser.error(str(exc))

    use_proxy = False
    if args.offline:
        use_proxy = False
    elif args.proxy or bool(allowlist.patterns):
        use_proxy = True

    workspace = os.path.abspath(os.path.expanduser(args.workspace or os.getcwd()))
    command = _strip_command_separator(list(args.command))

    if args.dry_run:
        preview_port = 18080 if use_proxy else None
        profile_text = generate_seatbelt_profile(
            workspace,
            proxy_port=preview_port,
            deny_paths=args.deny,
            write_paths=args.write,
        )
        if use_proxy:
            profile_text = profile_text.replace("localhost:18080", "localhost:<port>")
        sys.stdout.write(
            _format_dry_run(workspace, use_proxy, allowlist, profile_text, command)
        )
        return 0

    if not command:
        parser.error(
            "A command is required unless --dry-run or --list-profiles is specified."
        )

    sandbox_exec = shutil.which("sandbox-exec") or "/usr/bin/sandbox-exec"
    if not Path(sandbox_exec).exists():
        print(
            "Error: /usr/bin/sandbox-exec not found (macOS required).", file=sys.stderr
        )
        return 127

    proxy: EgressProxy | None = None
    profile_path: str | None = None
    try:
        proxy_port: int | None = None
        child_env = dict(os.environ)

        if use_proxy:
            proxy = EgressProxy(
                allowlist,
                audit_log=args.audit_log,
                log_allowed=args.log_allowed,
            )
            proxy_port = proxy.start()
            child_env = _proxy_env(child_env, proxy.url)

        profile_text = generate_seatbelt_profile(
            workspace,
            proxy_port=proxy_port,
            deny_paths=args.deny,
            write_paths=args.write,
        )

        with tempfile.NamedTemporaryFile(
            mode="w",
            prefix="contain-",
            suffix=".sb",
            encoding="utf-8",
            delete=False,
        ) as tmp:
            tmp.write(profile_text)
            profile_path = tmp.name

        proc = subprocess.run(
            [sandbox_exec, "-f", profile_path, "--", *command],
            cwd=workspace,
            env=child_env,
        )
        return proc.returncode
    except KeyboardInterrupt:
        return 130
    finally:
        if proxy is not None:
            proxy.stop()
        if profile_path is not None:
            try:
                os.unlink(profile_path)
            except OSError:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
