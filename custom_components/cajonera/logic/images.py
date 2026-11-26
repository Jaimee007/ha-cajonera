"""Checking a picture before it reaches InvenTree, and downloading one from a URL a person typed.

Home Assistant sits inside the home network, so a pasted URL must never be a way to reach it: `fetch_remote_image`
refuses private, loopback, link-local, multicast and reserved addresses (IPv4, IPv6 and IPv4 hidden inside IPv6),
checks every redirect hop again, and connects to the very address it checked, so a host name cannot answer
differently between the check and the request. Nothing is trusted by name or declared type: the bytes must start like
a JPEG, PNG, WebP or GIF, and nothing past 5 MB is ever read.

Pure Python, no Home Assistant imports. Name resolution and the connection are injected (`resolve`, `open_url`), so
everything here runs offline in tests; the Home Assistant layer supplies the real ones.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import inspect
import ipaddress
import secrets
from collections.abc import Awaitable, Callable
from urllib.parse import urljoin, urlsplit

MAX_UPLOAD = 5 * 1024 * 1024  # a photo uploaded or fetched from a link
MAX_VIEW = 10 * 1024 * 1024  # an existing photo shown in the card (InvenTree's own uploads are not resized)

MAX_REDIRECTS = 3
FETCH_TIMEOUT = 10.0  # seconds for the whole download; the connect timeout (5 s) belongs to the real `open_url`

# Base64 text for MAX_UPLOAD bytes: 4 characters per 3 bytes, rounded up. Line breaks are allowed on top of that.
_MAX_BASE64_CHARS = (MAX_UPLOAD // 3 + 1) * 4
_MAX_BASE64_RAW = _MAX_BASE64_CHARS + _MAX_BASE64_CHARS // 20

_NOT_IMAGE = "No es una imagen válida."
_TOO_BIG = "La imagen pesa más de 5 MB."
_REFUSED = "Esa dirección no es válida o no se puede usar."
_NO_DOWNLOAD = "No he podido descargar la imagen."
_SAVED = "Foto guardada."
_REMOVED = "Foto quitada."
_NOT_ACCEPTED = "InvenTree no ha aceptado la imagen."
_REJECTED_STATUSES = frozenset({400, 413, 415})  # InvenTree answered, and refused the file itself

ONE_THING = "Indica una sola cosa: subir, enlazar o quitar la foto."
REFUSED_URL = _REFUSED  # for a caller that has no fetcher to offer

_REDIRECTS = {301, 302, 303, 307, 308}
_DEFAULT_PORTS = {"http": 80, "https": 443}


class ImageError(Exception):
    """A picture problem with a sentence that can be shown to the person as is."""

    def __init__(self, phrase: str):
        super().__init__(phrase)
        self.phrase = phrase


def validate_image(data: bytes) -> tuple[str, str]:
    """(content type, extension) judged by the first bytes only; empty, unknown or over 5 MB raises ImageError."""
    if not data:
        raise ImageError(_NOT_IMAGE)
    if len(data) > MAX_UPLOAD:
        raise ImageError(_TOO_BIG)
    found = sniff_image(data)
    if found is None:
        raise ImageError(_NOT_IMAGE)
    return found


def sniff_image(data: bytes) -> tuple[str, str] | None:
    """(content type, extension) from the first bytes, whatever the size; None when they are not a known picture."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "png"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif", "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    return None


def decode_base64_image(text: str) -> bytes:
    """The bytes behind base64 text. Too long is refused before decoding; bad base64 raises ImageError."""
    if not isinstance(text, str):
        raise ImageError(_NOT_IMAGE)
    if len(text) > _MAX_BASE64_RAW:
        raise ImageError(_TOO_BIG)
    compact = "".join(text.split())  # tolerate line breaks
    if not compact:
        raise ImageError(_NOT_IMAGE)
    if len(compact) > _MAX_BASE64_CHARS:
        raise ImageError(_TOO_BIG)
    try:
        data = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError):
        raise ImageError(_NOT_IMAGE) from None
    if len(data) > MAX_UPLOAD:
        raise ImageError(_TOO_BIG)
    return data


def is_public_ip(ip: str) -> bool:
    """True only for an address on the open internet. Anything that does not parse is not public."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address):
        if addr.scope_id is not None:  # "fe80::1%eth0" names an interface: never a public destination
            return False
        if addr in _SITE_LOCAL:  # deprecated, but still routed inside some networks
            return False
        if addr.ipv4_mapped is not None:
            return is_public_ip(str(addr.ipv4_mapped))
        if addr.sixtofour is not None:
            return is_public_ip(str(addr.sixtofour))
        if addr in _NAT64:  # 64:ff9b::/96 carries an IPv4 address in its last 32 bits
            return is_public_ip(str(ipaddress.IPv4Address(int(addr) & 0xFFFFFFFF)))
        if addr in _IPV4_COMPATIBLE:  # ::/96: the unspecified address, loopback and old IPv4-compatible forms
            return False
    return addr.is_global and not (addr.is_multicast or addr.is_reserved or addr.is_loopback or addr.is_link_local
                                   or addr.is_private or addr.is_unspecified)


_NAT64 = ipaddress.ip_network("64:ff9b::/96")
_IPV4_COMPATIBLE = ipaddress.ip_network("::/96")
_SITE_LOCAL = ipaddress.ip_network("fec0::/10")


def _host_header(scheme: str, host: str, port: int | None) -> str:
    shown = f"[{host}]" if ":" in host else host
    return shown if port is None or port == _DEFAULT_PORTS[scheme] else f"{shown}:{port}"


async def _resolve(resolve, host: str) -> list[str]:
    found = resolve(host)
    if inspect.isawaitable(found):
        found = await found
    return list(found or [])


async def _checked_target(url: str, resolve) -> tuple[str, str, dict[str, str]]:
    """(url, ip to connect to, headers) for a URL that passed every check; ImageError(refused) otherwise."""
    refused = ImageError(_REFUSED)
    if not isinstance(url, str):
        raise refused
    try:
        parts = urlsplit(url.strip())
        port = parts.port
        host = parts.hostname
    except ValueError:
        raise refused from None
    if parts.scheme not in _DEFAULT_PORTS or not host or "@" in parts.netloc or port == 0:
        raise refused
    try:
        ips = [str(ipaddress.ip_address(host))]  # an address typed in the URL needs no lookup
    except ValueError:
        try:
            ips = await _resolve(resolve, host)
        except Exception:  # noqa: BLE001 - any lookup failure means the address cannot be used
            raise refused from None
    # Every answer must be public: a name that also points inside the network is refused, not "the public half".
    if not ips or not all(is_public_ip(ip) for ip in ips):
        raise refused
    return parts.geturl(), ips[0], {"Host": _host_header(parts.scheme, host, port)}


async def _close(stream) -> None:
    """Close a stream. This runs in a `finally`, so a failure here must never replace the real pending outcome."""
    try:
        closer = getattr(stream, "aclose", None)
        if closer is not None:
            await closer()
    except Exception:  # noqa: BLE001
        pass


async def _download(url: str, resolve, open_url) -> bytes:
    for _ in range(MAX_REDIRECTS + 1):
        target, ip, headers = await _checked_target(url, resolve)
        status, location, stream = await open_url(target, ip, headers)
        try:
            if status in _REDIRECTS:
                if not location:
                    raise ImageError(_NO_DOWNLOAD)
                url = urljoin(target, location)  # the next hop goes through every check again
                continue
            if status != 200 or stream is None:
                raise ImageError(_NO_DOWNLOAD)
            chunks = bytearray()
            async for chunk in stream:
                chunks += chunk
                if len(chunks) > MAX_UPLOAD:
                    raise ImageError(_TOO_BIG)  # stop reading: the rest of the stream is never pulled
            return bytes(chunks)
        finally:
            if stream is not None:
                await _close(stream)
    raise ImageError(_NO_DOWNLOAD)  # more redirects than allowed


async def fetch_remote_image(url: str, *, resolve, open_url, timeout: float = FETCH_TIMEOUT) -> bytes:
    """The image bytes behind an http(s) URL, or an ImageError with a sentence for the person.

    `resolve(host)` returns the host's IP address strings (a list, or an awaitable of one). `open_url(url, ip, headers)`
    is awaited and returns `(status, location, stream)`: it must connect to `ip` (not look the name up again), send
    `headers` (they carry `Host`) and not follow redirects itself; `stream` is an async iterator of bytes, closed
    with `aclose()` when it has one.
    """
    try:
        async with asyncio.timeout(timeout):
            data = await _download(url, resolve, open_url)
    except ImageError:
        raise
    except Exception:  # noqa: BLE001 - network errors and the total timeout both mean "could not download"
        raise ImageError(_NO_DOWNLOAD) from None
    validate_image(data)
    return data



def version_token(part) -> str:
    """A short opaque tag for the card's picture URL: "" without a photo, else 8 hex digits of a hash of the path.

    `set_part_photo` gives every upload a new file name, so the token changes whenever the photo does and a cached
    picture is never shown stale. The path itself never leaves Home Assistant.
    """
    if not part.image:
        return ""
    return hashlib.sha256(part.image.encode("utf-8")).hexdigest()[:8]


async def set_part_photo(
    api,
    part_pk: int,
    *,
    data: bytes | None,
    url: str | None,
    remove: bool,
    fetch: Callable[[str], Awaitable[bytes]],
) -> dict:
    """Set the photo from bytes or from a link, or remove it. Exactly one of `data`, `url`, `remove`.

    Answers `{"frase", "hecho"}` like the other writes. Repeating it is harmless (the photo ends up the same), so a
    failure is plain "down" rather than a "maybe". The file name sent to InvenTree is built here from the part and
    the type found in the bytes; nothing the person typed ever becomes a file name.
    """
    # Imported here because inventree.py imports this module (for validation): a top-level import would be a cycle.
    from .inventree import InvenTreeError
    from .search import DOWN_PHRASE

    if (data is not None) + (url is not None) + bool(remove) != 1:
        return {"frase": ONE_THING, "hecho": False}
    try:
        if remove:
            await api.clear_part_image(part_pk)
            return {"frase": _REMOVED, "hecho": True}
        if url is not None:
            data = await fetch(url)
        content_type, extension = validate_image(data)
        # InvenTree keeps the file name it is given (checked live on 1.7.3), so a replacement under the same name would
        # keep the same path and the version token would not change: a short random part makes every upload new.
        await api.set_part_image(part_pk, data, f"{part_pk}_{secrets.token_hex(4)}.{extension}", content_type)
    except ImageError as err:
        return {"frase": err.phrase, "hecho": False}
    except InvenTreeError as err:
        # A refused file is not an outage: do not tell the person the inventory is down.
        return {"frase": _NOT_ACCEPTED if err.status in _REJECTED_STATUSES else DOWN_PHRASE, "hecho": False}
    return {"frase": _SAVED, "hecho": True}
