"""Unit and integration tests for contain."""

from __future__ import annotations

import contextlib
import io
import os
import socket
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

# Ensure sibling modules are importable regardless of how unittest is invoked.
_HERE = os.path.dirname(os.path.realpath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import cli  # noqa: E402
from profiles import (  # noqa: E402
    PROFILES,
    DomainAllowlist,
    extract_host,
    normalize_pattern,
    resolve_profiles,
)
from proxy import EgressProxy  # noqa: E402
from seatbelt import (  # noqa: E402
    DEFAULT_DENY_RELATIVE_PATHS,
    escape_sbpl_string,
    generate_seatbelt_profile,
)


class TestProfilesAndAllowlist(unittest.TestCase):
    def test_builtin_profiles_exist(self) -> None:
        for name in ("offline", "anthropic", "openai", "gemini", "github", "dev"):
            self.assertIn(name, PROFILES)
        self.assertEqual(PROFILES["offline"], ())

    def test_exact_matching(self) -> None:
        allowlist = DomainAllowlist.from_patterns(
            ["api.anthropic.com", "API.OpenAI.com."]
        )
        self.assertTrue(allowlist.is_allowed("api.anthropic.com"))
        self.assertTrue(allowlist.is_allowed("API.ANTHROPIC.COM"))
        self.assertTrue(allowlist.is_allowed("api.anthropic.com."))
        self.assertTrue(allowlist.is_allowed("api.anthropic.com:443"))
        self.assertTrue(allowlist.is_allowed("api.openai.com:443"))

        self.assertFalse(allowlist.is_allowed("sub.api.anthropic.com"))
        self.assertFalse(allowlist.is_allowed("evil-api.anthropic.com"))
        self.assertFalse(allowlist.is_allowed("anthropic.com"))

    def test_wildcard_matching_and_spoof_rejection(self) -> None:
        allowlist = DomainAllowlist.from_patterns(["*.github.com"])
        self.assertTrue(allowlist.is_allowed("api.github.com"))
        self.assertTrue(allowlist.is_allowed("api.github.com:443"))
        self.assertTrue(allowlist.is_allowed("a.b.github.com"))

        # Must not match bare apex unless explicitly listed
        self.assertFalse(allowlist.is_allowed("github.com"))
        # Must reject spoofed suffixes
        self.assertFalse(allowlist.is_allowed("evil-github.com"))
        self.assertFalse(allowlist.is_allowed("notgithub.com"))
        self.assertFalse(allowlist.is_allowed(".github.com"))
        self.assertFalse(allowlist.is_allowed("..github.com"))

    def test_extract_host_port_stripping(self) -> None:
        self.assertEqual(extract_host("api.github.com:443"), "api.github.com")
        self.assertEqual(extract_host("Example.COM.:80"), "example.com")
        self.assertEqual(extract_host("[::1]:8080"), "::1")
        self.assertEqual(extract_host("127.0.0.1:9000"), "127.0.0.1")

        with self.assertRaises(ValueError):
            extract_host("api.github.com:notaport")
        with self.assertRaises(ValueError):
            extract_host("api.github.com/path")
        with self.assertRaises(ValueError):
            extract_host("")

    def test_invalid_patterns_rejected(self) -> None:
        for bad in (
            "",
            "   ",
            "https://api.openai.com",
            "api.openai.com:443",
            "a.*.com",
            "*.*.com",
        ):
            with self.assertRaises(ValueError, msg=f"Expected failure for {bad!r}"):
                normalize_pattern(bad)

    def test_resolve_profiles_and_unknown_profile(self) -> None:
        combined = resolve_profiles(
            ["anthropic", "github"], extra_allows=["custom.example.org"]
        )
        self.assertTrue(combined.is_allowed("api.anthropic.com"))
        self.assertTrue(combined.is_allowed("github.com"))
        self.assertTrue(combined.is_allowed("uploads.github.com"))
        self.assertTrue(combined.is_allowed("custom.example.org"))
        self.assertFalse(combined.is_allowed("api.openai.com"))

        with self.assertRaises(ValueError):
            resolve_profiles(["nonexistent"])


class TestSeatbeltProfile(unittest.TestCase):
    def test_default_denies_and_offline_network(self) -> None:
        profile = generate_seatbelt_profile(
            workspace="/tmp/test-ws",
            proxy_port=None,
            home="/Users/alice",
            tmpdir="/var/folders/xx/tmp",
        )
        self.assertIn("(version 1)", profile)
        self.assertIn("(deny default)", profile)
        self.assertIn('(allow file-write* (subpath "/tmp/test-ws"))', profile)
        self.assertIn('(allow file-write* (subpath "/private/tmp"))', profile)
        self.assertIn('(allow file-write* (subpath "/var/folders/xx/tmp"))', profile)

        for rel in DEFAULT_DENY_RELATIVE_PATHS:
            expected = f'(deny file-read* file-write* (subpath "/Users/alice/{rel}"))'
            self.assertIn(expected, profile)

        # Deny rules must appear after workspace allow rule (last-match-wins)
        allow_idx = profile.index('(allow file-write* (subpath "/tmp/test-ws"))')
        deny_idx = profile.index(
            '(deny file-read* file-write* (subpath "/Users/alice/.ssh"))'
        )
        self.assertGreater(deny_idx, allow_idx)

        self.assertIn("(deny network*)", profile)
        self.assertNotIn("network-outbound", profile)

    def test_proxy_network_rule_and_extra_deny(self) -> None:
        profile = generate_seatbelt_profile(
            workspace="/tmp/test-ws",
            proxy_port=54321,
            deny_paths=["/Users/alice/Secrets"],
            home="/Users/alice",
            tmpdir="/tmp",
        )
        self.assertIn("(deny network*)", profile)
        self.assertIn(
            '(allow network-outbound (remote tcp "localhost:54321"))', profile
        )
        self.assertIn(
            '(deny file-read* file-write* (subpath "/Users/alice/Secrets"))', profile
        )

    def test_extra_write_path_and_deny_still_wins(self) -> None:
        profile = generate_seatbelt_profile(
            workspace="/tmp/test-ws",
            write_paths=["/Users/alice/.pi/agent", "/Users/alice/.ssh"],
            home="/Users/alice",
            tmpdir="/tmp",
        )
        self.assertIn('(allow file-write* (subpath "/Users/alice/.pi/agent"))', profile)
        allow_idx = profile.index('(allow file-write* (subpath "/Users/alice/.ssh"))')
        deny_idx = profile.index(
            '(deny file-read* file-write* (subpath "/Users/alice/.ssh"))'
        )
        self.assertGreater(deny_idx, allow_idx)

    def test_path_escaping(self) -> None:
        self.assertEqual(escape_sbpl_string('/a/b"c\\d'), '/a/b\\"c\\\\d')
        profile = generate_seatbelt_profile(
            workspace='/tmp/ws "quoted"\\dir',
            home="/Users/alice",
            tmpdir="/tmp",
        )
        self.assertIn(
            '(allow file-write* (subpath "/tmp/ws \\"quoted\\"\\\\dir"))', profile
        )

        for bad in ("/tmp/bad\npath", "/tmp/bad\rpath", "/tmp/bad\x00path"):
            with self.assertRaises(ValueError):
                escape_sbpl_string(bad)

    def test_invalid_proxy_port(self) -> None:
        for bad_port in (0, -1, 65536):
            with self.assertRaises(ValueError):
                generate_seatbelt_profile("/tmp/ws", proxy_port=bad_port)


class _LoopbackEchoServer:
    """Tiny local TCP server for live proxy CONNECT and HTTP tests."""

    def __init__(self, mode: str = "echo") -> None:
        self.mode = mode
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind(("127.0.0.1", 0))
        self._sock.listen(5)
        self.port = self._sock.getsockname()[1]
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._serve, daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        try:
            self._sock.close()
        except OSError:
            pass
        self._thread.join(timeout=2.0)

    def _serve(self) -> None:
        self._sock.settimeout(0.2)
        while not self._stop.is_set():
            try:
                conn, _ = self._sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            with conn:
                conn.settimeout(2.0)
                try:
                    data = conn.recv(4096)
                    if not data:
                        continue
                    if self.mode == "echo":
                        conn.sendall(b"ECHO:" + data)
                    elif self.mode == "http":
                        body = b"hello-from-upstream"
                        resp = (
                            b"HTTP/1.1 200 OK\r\n"
                            b"Content-Type: text/plain\r\n"
                            + f"Content-Length: {len(body)}\r\n".encode("ascii")
                            + b"Connection: close\r\n\r\n"
                            + body
                        )
                        conn.sendall(resp)
                except OSError:
                    pass


class TestEgressProxy(unittest.TestCase):
    def test_connect_allow_and_tunnel(self) -> None:
        echo = _LoopbackEchoServer(mode="echo")
        echo.start()
        logs = io.StringIO()
        try:
            allowlist = DomainAllowlist.from_patterns(["127.0.0.1"])
            with EgressProxy(allowlist, log_allowed=True, log_stream=logs) as proxy:
                with socket.create_connection(
                    ("127.0.0.1", proxy.port), timeout=5.0
                ) as sock:
                    req = f"CONNECT 127.0.0.1:{echo.port} HTTP/1.1\r\nHost: 127.0.0.1:{echo.port}\r\n\r\n"
                    sock.sendall(req.encode("ascii"))
                    resp = sock.recv(4096)
                    self.assertTrue(
                        resp.startswith(b"HTTP/1.1 200 Connection Established")
                    )
                    sock.sendall(b"ping-tunnel")
                    tunneled = sock.recv(4096)
                    self.assertEqual(tunneled, b"ECHO:ping-tunnel")

            self.assertIn(f"ALLOW CONNECT 127.0.0.1:{echo.port}", logs.getvalue())
        finally:
            echo.stop()

    def test_connect_deny_and_audit_log_file(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            audit_path = Path(td) / "audit.log"
            allowlist = DomainAllowlist.from_patterns(["api.anthropic.com"])
            with EgressProxy(allowlist, audit_log=audit_path) as proxy:
                with socket.create_connection(
                    ("127.0.0.1", proxy.port), timeout=5.0
                ) as sock:
                    sock.sendall(
                        b"CONNECT evil.example.com:443 HTTP/1.1\r\nHost: evil.example.com:443\r\n\r\n"
                    )
                    resp = sock.recv(4096)
                    self.assertTrue(resp.startswith(b"HTTP/1.1 403 Forbidden"))
                    self.assertIn(
                        b"Blocked by agent containment proxy: evil.example.com", resp
                    )

            audit_content = audit_path.read_text(encoding="utf-8")
            self.assertIn("DENY CONNECT evil.example.com:443", audit_content)

    def test_http_forward_allow_and_deny(self) -> None:
        upstream = _LoopbackEchoServer(mode="http")
        upstream.start()
        try:
            # Allowed case
            allowlist = DomainAllowlist.from_patterns(["127.0.0.1"])
            with EgressProxy(allowlist, log_stream=io.StringIO()) as proxy:
                with socket.create_connection(
                    ("127.0.0.1", proxy.port), timeout=5.0
                ) as sock:
                    req = (
                        f"GET http://127.0.0.1:{upstream.port}/ping HTTP/1.1\r\n"
                        f"Host: 127.0.0.1:{upstream.port}\r\n"
                        f"Proxy-Connection: keep-alive\r\n\r\n"
                    )
                    sock.sendall(req.encode("ascii"))
                    chunks = []
                    while True:
                        chunk = sock.recv(4096)
                        if not chunk:
                            break
                        chunks.append(chunk)
                    resp = b"".join(chunks)
                    self.assertTrue(resp.startswith(b"HTTP/1.1 200 OK"))
                    self.assertIn(b"hello-from-upstream", resp)

            # Denied case
            logs = io.StringIO()
            deny_list = DomainAllowlist.from_patterns(["api.openai.com"])
            with EgressProxy(deny_list, log_stream=logs) as proxy:
                with socket.create_connection(
                    ("127.0.0.1", proxy.port), timeout=5.0
                ) as sock:
                    req = (
                        f"GET http://127.0.0.1:{upstream.port}/ping HTTP/1.1\r\n"
                        f"Host: 127.0.0.1:{upstream.port}\r\n\r\n"
                    )
                    sock.sendall(req.encode("ascii"))
                    resp = sock.recv(4096)
                    self.assertTrue(resp.startswith(b"HTTP/1.1 403 Forbidden"))
            self.assertIn(f"DENY GET 127.0.0.1:{upstream.port}", logs.getvalue())
        finally:
            upstream.stop()

    def test_malformed_request_returns_400(self) -> None:
        allowlist = DomainAllowlist.from_patterns(["127.0.0.1"])
        with EgressProxy(allowlist, log_stream=io.StringIO()) as proxy:
            with socket.create_connection(
                ("127.0.0.1", proxy.port), timeout=5.0
            ) as sock:
                sock.sendall(b"CONNECT missingport HTTP/1.1\r\n\r\n")
                resp = sock.recv(4096)
                self.assertTrue(resp.startswith(b"HTTP/1.1 400 Bad Request"))


class TestCLI(unittest.TestCase):
    def test_dry_run_offline_and_proxy(self) -> None:
        contain_bin = os.path.join(_HERE, "contain")

        proc_offline = subprocess.run(
            [
                sys.executable,
                contain_bin,
                "--workspace",
                "/tmp/my-ws",
                "--offline",
                "--deny",
                "/tmp/secret-dir",
                "--dry-run",
                "--",
                "echo",
                "hi",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_offline.returncode, 0, proc_offline.stderr)
        self.assertIn("Network mode: offline (network denied)", proc_offline.stdout)
        self.assertIn(
            '(deny file-read* file-write* (subpath "/tmp/secret-dir"))',
            proc_offline.stdout,
        )
        self.assertNotIn("network-outbound", proc_offline.stdout)

        proc_proxy = subprocess.run(
            [
                sys.executable,
                contain_bin,
                "--workspace",
                "/tmp/my-ws",
                "--profile",
                "anthropic",
                "--allow",
                "*.github.com",
                "--dry-run",
                "--",
                "claude",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc_proxy.returncode, 0, proc_proxy.stderr)
        self.assertIn("Network mode: proxy", proc_proxy.stdout)
        self.assertIn("  - api.anthropic.com", proc_proxy.stdout)
        self.assertIn("  - *.github.com", proc_proxy.stdout)
        self.assertIn(
            '(allow network-outbound (remote tcp "localhost:<port>"))',
            proc_proxy.stdout,
        )

    def test_list_profiles(self) -> None:
        contain_bin = os.path.join(_HERE, "contain")
        proc = subprocess.run(
            [sys.executable, contain_bin, "--list-profiles"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        for name in ("offline", "anthropic", "openai", "gemini", "github", "dev"):
            self.assertIn(name, proc.stdout)

    def test_cli_validation_errors(self) -> None:
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as ctx:
                cli.main(["--offline", "--proxy", "--dry-run"])
            self.assertNotEqual(ctx.exception.code, 0)

            with self.assertRaises(SystemExit) as ctx2:
                cli.main(["--profile", "anthropic"])
            self.assertNotEqual(ctx2.exception.code, 0)


if __name__ == "__main__":
    unittest.main()
