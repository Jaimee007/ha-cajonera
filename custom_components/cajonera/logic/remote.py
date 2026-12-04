"""The real network side of `images.fetch_remote_image`: name lookup and a connection pinned to the checked address.

`fetch_remote_image` decides whether an address may be used; this module makes sure the request then goes exactly
there. Each request gets its own short-lived `aiohttp.ClientSession` (never Home Assistant's shared one: no cookies,
no proxy settings from the environment, no connection reuse), whose resolver answers every lookup with the checked IP,
so whatever host aiohttp parses from the URL cannot change the destination. TLS keeps the original host name for the
server name and the certificate check. Redirects are not followed here: `fetch_remote_image` re-checks every hop.

No Home Assistant imports, so it runs against a local test server.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlsplit

import aiohttp
from aiohttp.abc import AbstractResolver
from yarl import URL

CHUNK = 64 * 1024
TIMEOUT = aiohttp.ClientTimeout(total=10, connect=5, sock_connect=5)


async def resolve_host(host: str) -> list[str]:
    """Every IP address the host name resolves to, as strings (the caller refuses the lot if any is private).

    The name looked up is the ASCII one aiohttp sends (IDNA 2008); Python's own encoding (IDNA 2003) can name another
    host, e.g. "faß.de" as "fass.de"."""
    infos = await asyncio.get_running_loop().getaddrinfo(ascii_host(host), None, type=socket.SOCK_STREAM)
    return list(dict.fromkeys(str(info[4][0]) for info in infos))


class PinnedResolver(AbstractResolver):
    """Answers every lookup with one fixed IP address."""

    def __init__(self, ip: str):
        self._ip = str(ipaddress.ip_address(ip))
        self._family = socket.AF_INET6 if ":" in self._ip else socket.AF_INET

    async def resolve(self, host: str, port: int = 0, family: socket.AddressFamily = socket.AF_INET) -> list[dict]:
        # The shape of aiohttp's ResolveResult (a TypedDict), written as a dict so older aiohttp versions accept it.
        return [
            {
                "hostname": host,
                "host": self._ip,
                "port": port,
                "family": self._family,
                "proto": 0,
                "flags": socket.AI_NUMERICHOST | socket.AI_NUMERICSERV,
            }
        ]

    async def close(self) -> None:
        return None


def ascii_host(host: str) -> str:
    """The host name as it goes on the wire: IDNA (xn--...) for a non-ASCII name, the same encoding aiohttp uses."""
    if host.isascii():
        return host
    return URL.build(scheme="http", host=host).raw_host


def _ascii_host_header(value: str) -> str:
    if value.isascii():
        return value
    host, sep, port = value.partition(":")  # non-ASCII is never a bracketed IPv6 literal
    return ascii_host(host) + sep + port


def request_options(url: str, ip: str, headers: dict[str, str]) -> dict:
    """The keyword arguments for the pinned GET. Raises ValueError when the URL names an IP other than `ip`.

    aiohttp skips the resolver for a host that looks like an IP address, so for those the address in the URL must be
    the checked one itself."""
    parts = urlsplit(url)
    host = parts.hostname or ""
    yarl_host = URL(url).raw_host or ""
    for candidate in {host, yarl_host}:
        try:
            literal = ipaddress.ip_address(candidate)
        except ValueError:
            # Shapes aiohttp treats as an address without asking the resolver ("2130706433", "127.1").
            if ":" in candidate or candidate.replace(".", "").isdigit():
                raise ValueError("numeric host that is not a plain address") from None
            continue
        if literal != ipaddress.ip_address(ip):
            raise ValueError("the URL names another address")
    sent = {key: (_ascii_host_header(value) if key.lower() == "host" else value) for key, value in headers.items()}
    # Compressed bodies are never unpacked: an image arrives as is, and nothing can inflate past the size cap.
    sent["Accept-Encoding"] = "identity"
    options = {"headers": sent, "allow_redirects": False}
    if parts.scheme == "https":
        try:
            ipaddress.ip_address(host)
        except ValueError:
            # The certificate is checked against the host the person typed, not anything derived later.
            options["server_hostname"] = ascii_host(host)
    return options


class _Body:
    """The response body in chunks of at most 64 KiB; `aclose()` releases the response and its session."""

    def __init__(self, session: aiohttp.ClientSession, response: aiohttp.ClientResponse):
        self._session = session
        self._response = response
        self._chunks = response.content.iter_chunked(CHUNK)

    def __aiter__(self):
        return self

    async def __anext__(self) -> bytes:
        return await self._chunks.__anext__()

    async def aclose(self) -> None:
        try:
            self._response.close()
        finally:
            await self._session.close()


async def open_url(url: str, ip: str, headers: dict[str, str]) -> tuple[int, str | None, _Body]:
    """GET `url` connected to `ip`, without following redirects: (status, Location header, body stream).

    The body stream always comes back (also for a redirect or an error status) so the caller's `aclose()` frees the
    connection and the session."""
    options = request_options(url, ip, headers)
    session = aiohttp.ClientSession(
        connector=aiohttp.TCPConnector(resolver=PinnedResolver(ip), use_dns_cache=False, force_close=True, limit=1),
        cookie_jar=aiohttp.DummyCookieJar(),
        timeout=TIMEOUT,
        auto_decompress=False,
        trust_env=False,
    )
    try:
        response = await session.get(url, **options)
    except BaseException:  # also a cancellation from the caller's total timeout: never leak the session
        await session.close()
        raise
    return response.status, response.headers.get("Location"), _Body(session, response)
