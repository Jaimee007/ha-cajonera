"""What the card's photo view answers, and the two small caches behind it.

The card shows up to ten thumbnails per search, and every one of them would otherwise be two requests to InvenTree
through the tunnel (read the part, then fetch the file). So:

- `TtlMap`: part pk -> (image path, thumbnail path), kept for 5 minutes. Filled by the view itself on a miss (it reads
  the part once) and dropped for a part whenever its photo is changed through the integration.
- `ByteLru`: media path -> (bytes, content type), at most ~40 files and 32 MB, least recently used out first.

`PartPhotos.get` makes every decision the Home Assistant view needs (which file, which status, which headers), so the
view itself is a one-liner and all of this is tested without Home Assistant. Pure Python, no Home Assistant imports.
"""

from __future__ import annotations

import logging
import re
import time
from collections import OrderedDict
from collections.abc import Callable, Hashable
from dataclasses import dataclass, field
from typing import Any, NamedTuple

from .images import sniff_image, version_token
from .inventree import InvenTreeError, MediaTooLarge, _media_path_ok

_LOGGER = logging.getLogger(__name__)

PATHS_TTL = 300.0  # seconds a part's photo paths are trusted without reading the part again
LRU_ITEMS = 40
LRU_BYTES = 32 * 1024 * 1024

SIZES = ("mini", "grande")  # mini = InvenTree's thumbnail, grande = the full image
# A positive id the way the card writes it. Anything else (letters, signs, other digit scripts, huge numbers) is 404
# before InvenTree is asked.
_PK = re.compile(r"[1-9][0-9]{0,9}")

# The URL carries a version token (`?v=`), so a given URL always means the same picture: the browser may keep it.
CACHE_OK = "private, max-age=86400"
CACHE_ERROR = "no-store"  # a "no photo" or "InvenTree down" must not stick once the photo exists or InvenTree is back

_MISSING = object()


class TtlMap:
    """A dict whose entries stop being returned `ttl` seconds after they were set. `clock` is injectable for tests.

    An expired entry is kept until it is set again or dropped, so `drop` can still tell which old paths to forget.
    It holds one entry per part whose photo was viewed: small, and bounded by the inventory itself."""

    def __init__(self, ttl: float, clock: Callable[[], float] = time.monotonic):
        self._ttl = ttl
        self._clock = clock
        self._items: dict[Hashable, tuple[float, Any]] = {}

    def get(self, key: Hashable) -> Any | None:
        entry = self._items.get(key)
        if entry is None or self._clock() >= entry[0]:
            return None
        return entry[1]

    def set(self, key: Hashable, value: Any) -> None:
        self._items[key] = (self._clock() + self._ttl, value)

    def drop(self, key: Hashable) -> Any | None:
        """Remove the entry and return its value, expired or not (None when there was none)."""
        entry = self._items.pop(key, None)
        return None if entry is None else entry[1]


class ByteLru:
    """At most `max_items` files and `max_bytes` bytes, the least recently used evicted first.

    A file larger than `max_bytes` on its own is never stored (and nothing is evicted to try)."""

    def __init__(self, max_items: int, max_bytes: int):
        self._max_items = max_items
        self._max_bytes = max_bytes
        self._items: OrderedDict[Hashable, tuple[bytes, str]] = OrderedDict()
        self.size = 0  # bytes held

    def get(self, key: Hashable) -> tuple[bytes, str] | None:
        value = self._items.get(key)
        if value is not None:
            self._items.move_to_end(key)
        return value

    def set(self, key: Hashable, value: tuple[bytes, str]) -> None:
        self.drop(key)
        if len(value[0]) > self._max_bytes:
            return
        self._items[key] = value
        self.size += len(value[0])
        while len(self._items) > self._max_items or self.size > self._max_bytes:
            _, (old, _) = self._items.popitem(last=False)
            self.size -= len(old)

    def drop(self, key: Hashable) -> None:
        value = self._items.pop(key, None)
        if value is not None:
            self.size -= len(value[0])


class _Paths(NamedTuple):
    image: str  # named like Part.image so `version_token` accepts it
    thumbnail: str


@dataclass(frozen=True)
class Answer:
    """An HTTP answer for the view: never an exception text, a path or a token in the body."""

    status: int
    body: bytes = b""
    content_type: str | None = None
    headers: dict[str, str] = field(default_factory=dict)
    outcome: str = ""  # "media_unreachable" when the owner has to be told about it (the view logs it once); else ""


def _error(status: int, outcome: str = "") -> Answer:
    return Answer(status, headers={"Cache-Control": CACHE_ERROR}, outcome=outcome)


# What InvenTree (or the proxy in front of it) answers when it will not serve a media file to the API token: a redirect
# to a login page, or an authorization error.
_UNREACHABLE_STATUSES = frozenset({301, 302, 303, 307, 308, 401, 403})


def classify_media_error(err: InvenTreeError) -> str:
    """Why a media fetch failed: "too_large", "media_unreachable", "not_found" or "unavailable" (down, timeout, 5xx).

    "media_unreachable" is the case the owner can fix (the reverse proxy serves /media/ only to browser sessions)."""
    if isinstance(err, MediaTooLarge):
        return "too_large"
    if err.status in _UNREACHABLE_STATUSES:
        return "media_unreachable"
    if err.status == 404:
        return "not_found"
    return "unavailable"


class PartPhotos:
    """A part's photo for the card: `get(pk, size, version)` -> Answer; `forget(pk)` after the photo changed."""

    def __init__(
        self,
        api,
        clock: Callable[[], float] = time.monotonic,
        ttl: float = PATHS_TTL,
        max_items: int = LRU_ITEMS,
        max_bytes: int = LRU_BYTES,
    ):
        self.api = api
        self.paths = TtlMap(ttl, clock=clock)
        self.bytes = ByteLru(max_items, max_bytes)

    def forget(self, pk: int) -> None:
        """Drop what is known about a part's photo: its paths, and the cached files of those (now old) paths."""
        old = self.paths.drop(pk)
        if old is not None:
            for path in old:
                if path:
                    self.bytes.drop(path)

    async def get(self, pk: str, size: str, version: str | None = None) -> Answer:
        """200 with the picture; 404 unknown part, no photo, bad size, refused path or not an image; 413 above the
        view limit; 502 InvenTree down.

        `version` is the token the card put in the URL. When it differs from the cached paths, the photo was replaced
        elsewhere (InvenTree's own UI) within the 5 minutes: the part is read again rather than serving the old file
        under the new URL, which the browser would then keep for a day."""
        try:
            return await self._get(pk, size, version)
        except Exception:  # noqa: BLE001 - logged for the owner; the browser only ever sees an empty 502
            _LOGGER.exception("Could not serve the photo of part %s", pk)
            return _error(502)

    async def _get(self, pk: str, size: str, version: str | None) -> Answer:
        if size not in SIZES or not isinstance(pk, str) or not _PK.fullmatch(pk):
            return _error(404)
        part_pk = int(pk)
        paths = self.paths.get(part_pk)
        if paths is None or (version and version_token(paths) != version):
            try:
                paths = await self._read_paths(part_pk)
            except InvenTreeError as err:
                return _error(404 if err.status == 404 else 502)
        if not paths.image:
            return _error(404)
        path = paths.image if size == "grande" else (paths.thumbnail or paths.image)
        if not _media_path_ok(path):
            return _error(404)
        cached = self.bytes.get(path)
        if cached is None:
            try:
                data, _declared = await self.api.fetch_media(path)
            except InvenTreeError as err:  # MediaTooLarge is one
                reason = classify_media_error(err)
                if reason == "too_large":
                    return _error(413)
                if reason == "media_unreachable":
                    return _error(404, outcome=reason)
                return _error(404 if reason == "not_found" else 502)
            # The type is judged from the bytes, never from what the server declared: an HTML error page served
            # with status 200 must not be passed on under Home Assistant's origin.
            found = sniff_image(data)
            if found is None:
                return _error(404)
            cached = (data, found[0])
            self.bytes.set(path, cached)
        data, content_type = cached
        return Answer(
            200,
            body=data,
            content_type=content_type,
            headers={"Cache-Control": CACHE_OK, "X-Content-Type-Options": "nosniff"},
        )

    async def _read_paths(self, part_pk: int) -> _Paths:
        part = await self.api.get_part(part_pk)
        paths = _Paths(part.image, part.thumbnail if part.image else "")
        previous = self.paths.drop(part_pk)
        if previous is not None and previous != paths:
            for old in previous:
                if old and old not in paths:
                    self.bytes.drop(old)
        self.paths.set(part_pk, paths)
        return paths
