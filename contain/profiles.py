"""Named egress profiles and domain allowlist matching."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

PROFILES: dict[str, tuple[str, ...]] = {
    "offline": (),
    "anthropic": ("api.anthropic.com",),
    "openai": ("api.openai.com",),
    "gemini": ("generativelanguage.googleapis.com",),
    "github": (
        "github.com",
        "*.github.com",
        "raw.githubusercontent.com",
        "objects.githubusercontent.com",
    ),
    "audit": (
        "api.anthropic.com",
        "api.openai.com",
        "generativelanguage.googleapis.com",
        "api.osv.dev",
        "osv.dev",
        "github.com",
        "raw.githubusercontent.com",
    ),
    "dev": (
        "api.anthropic.com",
        "api.openai.com",
        "generativelanguage.googleapis.com",
        "github.com",
        "*.github.com",
        "raw.githubusercontent.com",
        "objects.githubusercontent.com",
        "pypi.org",
        "files.pythonhosted.org",
        "registry.npmjs.org",
    ),
}

_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def _validate_domain_labels(domain: str) -> None:
    if not domain or len(domain) > 253:
        raise ValueError(f"Invalid domain pattern: {domain!r}")
    labels = domain.split(".")
    for label in labels:
        if not _LABEL_RE.match(label):
            raise ValueError(f"Invalid domain label {label!r} in {domain!r}")


def normalize_pattern(pattern: str) -> str:
    """Validate and normalize an exact or wildcard (`*.example.com`) pattern."""
    raw = pattern.strip().lower().rstrip(".")
    if not raw:
        raise ValueError("Domain pattern must not be empty")
    if any(ch in raw for ch in ("/", ":", " ", "\t", "\r", "\n")):
        raise ValueError(
            f"Domain pattern must be a bare hostname or *.domain: {pattern!r}"
        )
    if raw.startswith("*."):
        suffix = raw[2:]
        if "*" in suffix:
            raise ValueError(
                f"Only a single leading wildcard is supported: {pattern!r}"
            )
        _validate_domain_labels(suffix)
        return f"*.{suffix}"
    if "*" in raw:
        raise ValueError(f"Wildcard is only supported as a leading '*.': {pattern!r}")
    _validate_domain_labels(raw)
    return raw


def extract_host(authority: str) -> str:
    """Extract and normalize the hostname from a `host`, `host:port`, or `[ipv6]:port` string."""
    value = authority.strip()
    if not value or any(ch.isspace() for ch in value) or "/" in value:
        raise ValueError(f"Invalid host/authority: {authority!r}")

    if value.startswith("["):
        end = value.find("]")
        if end == -1:
            raise ValueError(f"Malformed IPv6 authority: {authority!r}")
        host = value[1:end]
        rest = value[end + 1 :]
        if rest and not (rest.startswith(":") and rest[1:].isdigit()):
            raise ValueError(f"Malformed IPv6 port: {authority!r}")
    else:
        colon_count = value.count(":")
        if colon_count == 1:
            host, port_str = value.rsplit(":", 1)
            if not port_str.isdigit():
                raise ValueError(f"Invalid port in authority: {authority!r}")
        elif colon_count > 1:
            # Bare IPv6 literal without brackets
            host = value
        else:
            host = value

    host = host.lower().rstrip(".")
    if not host:
        raise ValueError(f"Empty host in authority: {authority!r}")
    return host


@dataclass(frozen=True)
class DomainAllowlist:
    """Immutable allowlist supporting exact matches and leading `*.` wildcards."""

    patterns: tuple[str, ...]
    _exact: frozenset[str]
    _wildcard_suffixes: tuple[str, ...]

    @classmethod
    def from_patterns(cls, patterns: Iterable[str]) -> DomainAllowlist:
        seen: list[str] = []
        exact: set[str] = set()
        wildcards: list[str] = []
        for raw in patterns:
            norm = normalize_pattern(raw)
            if norm in seen:
                continue
            seen.append(norm)
            if norm.startswith("*."):
                wildcards.append(norm[1:])  # includes leading dot, e.g. ".github.com"
            else:
                exact.add(norm)
        return cls(
            patterns=tuple(seen),
            _exact=frozenset(exact),
            _wildcard_suffixes=tuple(wildcards),
        )

    def is_allowed(self, host_or_authority: str) -> bool:
        """Return True if the host (with optional `:port`) matches the allowlist."""
        try:
            host = extract_host(host_or_authority)
        except ValueError:
            return False

        if host in self._exact:
            return True

        for suffix in self._wildcard_suffixes:
            # suffix starts with '.', e.g. '.github.com'.
            # Require at least one character before the dot so '.github.com' itself
            # does not match and 'evil-github.com' cannot spoof the suffix.
            if host.endswith(suffix) and len(host) > len(suffix):
                prefix = host[: -len(suffix)]
                if not prefix.endswith(".") and not prefix.startswith("."):
                    return True
        return False


def resolve_profiles(
    profile_names: Iterable[str],
    extra_allows: Iterable[str] = (),
) -> DomainAllowlist:
    """Resolve one or more named profiles plus extra `--allow` patterns."""
    patterns: list[str] = []
    for name in profile_names:
        key = name.strip().lower()
        if key not in PROFILES:
            available = ", ".join(sorted(PROFILES))
            raise ValueError(
                f"Unknown profile {name!r}. Available profiles: {available}"
            )
        patterns.extend(PROFILES[key])
    patterns.extend(extra_allows)
    return DomainAllowlist.from_patterns(patterns)
