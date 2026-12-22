"""Zero-daemon per-run loopback HTTP/HTTPS CONNECT egress proxy."""

from __future__ import annotations

import selectors
import socket
import socketserver
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import TextIO
from urllib.parse import urlsplit

from profiles import DomainAllowlist

MAX_HEADER_BYTES = 65536
BUFFER_SIZE = 16384


def _parse_connect_target(target: str) -> tuple[str, int]:
    """Parse `host:port` or `[ipv6]:port` from a CONNECT request target."""
    value = target.strip()
    if not value or any(ch.isspace() for ch in value) or "/" in value:
        raise ValueError(f"Invalid CONNECT target: {target!r}")

    if value.startswith("["):
        end = value.find("]")
        if end == -1 or end + 1 >= len(value) or value[end + 1] != ":":
            raise ValueError(f"Invalid IPv6 CONNECT target: {target!r}")
        host = value[1:end]
        port_str = value[end + 2 :]
    else:
        if ":" not in value:
            raise ValueError(f"CONNECT target must include port: {target!r}")
        host, port_str = value.rsplit(":", 1)

    if not host or not port_str.isdigit():
        raise ValueError(f"Invalid CONNECT target: {target!r}")
    port = int(port_str)
    if not (1 <= port <= 65535):
        raise ValueError(f"Port out of range: {port}")
    return host, port


def _parse_http_target(
    target: str, headers: list[tuple[str, str]]
) -> tuple[str, int, str]:
    """Parse an HTTP proxy request target into `(host, port, origin_path)`."""
    if target.startswith(("http://", "https://")):
        parsed = urlsplit(target)
        host = parsed.hostname
        if not host:
            raise ValueError(f"Missing host in URI: {target!r}")
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        path = parsed.path or "/"
        if parsed.query:
            path = f"{path}?{parsed.query}"
        return host, port, path

    host_header = ""
    for name, val in headers:
        if name.lower() == "host":
            host_header = val.strip()
            break
    if not host_header:
        raise ValueError("Missing Host header")

    if host_header.startswith("["):
        end = host_header.find("]")
        if end == -1:
            raise ValueError(f"Malformed Host header: {host_header!r}")
        host = host_header[1:end]
        rest = host_header[end + 1 :]
        if rest.startswith(":") and rest[1:].isdigit():
            port = int(rest[1:])
        elif not rest:
            port = 80
        else:
            raise ValueError(f"Malformed Host header port: {host_header!r}")
    elif ":" in host_header:
        host, port_str = host_header.rsplit(":", 1)
        if not port_str.isdigit():
            raise ValueError(f"Malformed Host header port: {host_header!r}")
        port = int(port_str)
    else:
        host = host_header
        port = 80

    if not (1 <= port <= 65535):
        raise ValueError(f"Port out of range: {port}")
    return host, port, target if target.startswith("/") else f"/{target}"


def _send_http_error(
    sock: socket.socket, status: int, reason: str, message: str
) -> None:
    body = f"{message}\n".encode("utf-8")
    response = (
        f"HTTP/1.1 {status} {reason}\r\n"
        f"Content-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(body)}\r\n"
        f"Connection: close\r\n"
        f"\r\n"
    ).encode("ascii") + body
    try:
        sock.sendall(response)
    except OSError:
        pass


def _read_http_head(sock: socket.socket) -> tuple[bytes, bytes]:
    """Read until `\r\n\r\n`, returning `(head_bytes, trailing_bytes)`."""
    chunks = bytearray()
    while True:
        idx = chunks.find(b"\r\n\r\n")
        if idx != -1:
            return bytes(chunks[:idx]), bytes(chunks[idx + 4 :])
        if len(chunks) >= MAX_HEADER_BYTES:
            raise ValueError("HTTP headers exceed maximum allowed size")
        data = sock.recv(4096)
        if not data:
            return bytes(chunks), b""
        chunks.extend(data)


def _relay_bidirectional(
    client: socket.socket,
    upstream: socket.socket,
    idle_timeout: float,
) -> None:
    """Tunnel bytes between client and upstream until both directions finish."""
    client.setblocking(False)
    upstream.setblocking(False)
    sel = selectors.DefaultSelector()
    sel.register(client, selectors.EVENT_READ, upstream)
    sel.register(upstream, selectors.EVENT_READ, client)

    try:
        while sel.get_map():
            events = sel.select(timeout=idle_timeout)
            if not events:
                break
            for key, _ in events:
                src: socket.socket = key.fileobj  # type: ignore[assignment]
                dst: socket.socket = key.data
                try:
                    data = src.recv(BUFFER_SIZE)
                except BlockingIOError:
                    continue
                except OSError:
                    data = b""

                if not data:
                    try:
                        sel.unregister(src)
                    except (KeyError, ValueError):
                        pass
                    try:
                        dst.shutdown(socket.SHUT_WR)
                    except OSError:
                        pass
                    continue

                try:
                    dst.setblocking(True)
                    dst.sendall(data)
                    dst.setblocking(False)
                except OSError:
                    return
    finally:
        sel.close()


class _ProxyTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        proxy: EgressProxy,
    ) -> None:
        self.proxy = proxy
        super().__init__(server_address, _ProxyRequestHandler)


class _ProxyRequestHandler(socketserver.BaseRequestHandler):
    server: _ProxyTCPServer  # type: ignore[assignment]

    def handle(self) -> None:
        client: socket.socket = self.request
        proxy = self.server.proxy
        client.settimeout(proxy.connect_timeout)

        try:
            head, trailing = _read_http_head(client)
        except ValueError as exc:
            _send_http_error(client, 400, "Bad Request", str(exc))
            return
        except OSError:
            return

        if not head:
            return

        lines = head.split(b"\r\n")
        try:
            request_line = lines[0].decode("latin-1")
            parts = request_line.split(" ")
            if len(parts) != 3:
                raise ValueError(f"Malformed request line: {request_line!r}")
            method, target, version = parts
            headers: list[tuple[str, str]] = []
            for raw_line in lines[1:]:
                if not raw_line:
                    continue
                decoded = raw_line.decode("latin-1")
                if ":" not in decoded:
                    raise ValueError(f"Malformed header line: {decoded!r}")
                name, val = decoded.split(":", 1)
                headers.append((name.strip(), val.strip()))
        except ValueError as exc:
            _send_http_error(client, 400, "Bad Request", str(exc))
            return

        if method.upper() == "CONNECT":
            self._handle_connect(client, target, trailing)
        else:
            self._handle_http(client, method, target, version, headers, trailing)

    def _handle_connect(
        self, client: socket.socket, target: str, trailing: bytes
    ) -> None:
        proxy = self.server.proxy
        try:
            host, port = _parse_connect_target(target)
        except ValueError as exc:
            _send_http_error(client, 400, "Bad Request", str(exc))
            return

        if not proxy.allowlist.is_allowed(host):
            proxy.log_event("DENY", "CONNECT", host, port)
            _send_http_error(
                client,
                403,
                "Forbidden",
                f"Blocked by agent containment proxy: {host}",
            )
            return

        proxy.log_event("ALLOW", "CONNECT", host, port)
        try:
            upstream = socket.create_connection(
                (host, port), timeout=proxy.connect_timeout
            )
        except OSError as exc:
            _send_http_error(
                client, 502, "Bad Gateway", f"Upstream connection failed: {exc}"
            )
            return

        try:
            client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            if trailing:
                upstream.sendall(trailing)
            _relay_bidirectional(client, upstream, proxy.idle_timeout)
        except OSError:
            pass
        finally:
            try:
                upstream.close()
            except OSError:
                pass

    def _handle_http(
        self,
        client: socket.socket,
        method: str,
        target: str,
        version: str,
        headers: list[tuple[str, str]],
        trailing: bytes,
    ) -> None:
        proxy = self.server.proxy
        try:
            host, port, origin_path = _parse_http_target(target, headers)
        except ValueError as exc:
            _send_http_error(client, 400, "Bad Request", str(exc))
            return

        if not proxy.allowlist.is_allowed(host):
            proxy.log_event("DENY", method.upper(), host, port)
            _send_http_error(
                client,
                403,
                "Forbidden",
                f"Blocked by agent containment proxy: {host}",
            )
            return

        proxy.log_event("ALLOW", method.upper(), host, port)
        try:
            upstream = socket.create_connection(
                (host, port), timeout=proxy.connect_timeout
            )
        except OSError as exc:
            _send_http_error(
                client, 502, "Bad Gateway", f"Upstream connection failed: {exc}"
            )
            return

        try:
            out_lines = [f"{method} {origin_path} {version}"]
            has_host = False
            for name, val in headers:
                lower = name.lower()
                if lower in ("proxy-connection", "connection"):
                    continue
                if lower == "host":
                    has_host = True
                out_lines.append(f"{name}: {val}")
            if not has_host:
                host_val = f"[{host}]" if ":" in host else host
                if port != 80:
                    host_val = f"{host_val}:{port}"
                out_lines.append(f"Host: {host_val}")
            out_lines.append("Connection: close")
            payload = ("\r\n".join(out_lines) + "\r\n\r\n").encode("latin-1") + trailing
            upstream.sendall(payload)
            _relay_bidirectional(client, upstream, proxy.idle_timeout)
        except OSError:
            pass
        finally:
            try:
                upstream.close()
            except OSError:
                pass


class EgressProxy:
    """Loopback HTTP/HTTPS CONNECT proxy enforcing a DomainAllowlist."""

    def __init__(
        self,
        allowlist: DomainAllowlist,
        *,
        audit_log: str | Path | None = None,
        log_allowed: bool = False,
        bind_host: str = "127.0.0.1",
        bind_port: int = 0,
        connect_timeout: float = 15.0,
        idle_timeout: float = 120.0,
        log_stream: TextIO | None = None,
    ) -> None:
        self.allowlist = allowlist
        self.audit_log_path = Path(audit_log) if audit_log is not None else None
        self.log_allowed = log_allowed
        self.bind_host = bind_host
        self.bind_port = bind_port
        self.connect_timeout = connect_timeout
        self.idle_timeout = idle_timeout
        self._explicit_stream = log_stream

        self._log_lock = threading.Lock()
        self._log_file: TextIO | None = None
        self._server: _ProxyTCPServer | None = None
        self._thread: threading.Thread | None = None

    @property
    def port(self) -> int:
        if self._server is None:
            raise RuntimeError("Proxy has not been started")
        return int(self._server.server_address[1])

    @property
    def url(self) -> str:
        return f"http://{self.bind_host}:{self.port}"

    def log_event(self, decision: str, method: str, host: str, port: int) -> None:
        if decision == "ALLOW" and not self.log_allowed:
            return
        timestamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        line = f"[contain-proxy] {timestamp} {decision} {method} {host}:{port}\n"
        with self._log_lock:
            stream = self._log_file or self._explicit_stream or sys.stderr
            try:
                stream.write(line)
                stream.flush()
            except OSError:
                pass

    def start(self) -> int:
        if self._server is not None:
            return self.port
        if self.audit_log_path is not None:
            self.audit_log_path.parent.mkdir(parents=True, exist_ok=True)
            self._log_file = self.audit_log_path.open("a", encoding="utf-8")
        self._server = _ProxyTCPServer((self.bind_host, self.bind_port), self)
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.1},
            name="contain-egress-proxy",
            daemon=True,
        )
        self._thread.start()
        return self.port

    def stop(self) -> None:
        server = self._server
        thread = self._thread
        self._server = None
        self._thread = None
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=5.0)
        with self._log_lock:
            if self._log_file is not None:
                try:
                    self._log_file.close()
                except OSError:
                    pass
                self._log_file = None

    def __enter__(self) -> EgressProxy:
        self.start()
        return self

    def __exit__(self, exc_type: object, exc: object, tb: object) -> None:
        self.stop()
