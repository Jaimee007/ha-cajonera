"""The HTTP view that serves part photos to the card.

InvenTree answers 401 for its media files without the token, so the browser cannot load them directly: this view,
behind Home Assistant's authentication (the card uses a signed path, `auth/sign_path`, in `<img src>`), fetches them
with the integration's token and passes the bytes on. Every decision (which file, caches, status codes, headers) is
made in `logic/mediacache.py`, which is tested without Home Assistant; this module only adapts it to aiohttp.
"""

from __future__ import annotations

import logging
from collections.abc import Callable

from aiohttp import web

from homeassistant.components.http import HomeAssistantView

from .logic.mediacache import PartPhotos

_LOGGER = logging.getLogger(__name__)

# One warning per Home Assistant run: a card full of thumbnails would otherwise repeat it for every one.
_warned_unreachable = False

_UNREACHABLE_WARNING = (
    "InvenTree did not serve part photos: its media files are not reachable with the API token (the proxy answered a "
    "redirect or an authorization error). See the README section \"Photos need InvenTree's media files to be "
    "reachable with the API token\"."
)


class CajoneraImageView(HomeAssistantView):
    """GET /api/cajonera/imagen/<pieza_pk>/<mini|grande>?v=<version token>"""

    url = "/api/cajonera/imagen/{pieza_pk}/{tamano}"
    name = "api:cajonera:imagen"
    requires_auth = True

    def __init__(self, get_photos: Callable[[], PartPhotos | None]) -> None:
        # The view is registered once but the entry can be reloaded, so the photos are asked for on every request.
        self._get_photos = get_photos

    async def get(self, request: web.Request, pieza_pk: str, tamano: str) -> web.Response:
        global _warned_unreachable
        photos = self._get_photos()
        if photos is None:  # the integration is not loaded (yet): nothing to show, and no detail to leak
            return web.Response(status=404)
        answer = await photos.get(pieza_pk, tamano, request.query.get("v"))
        if answer.outcome == "media_unreachable" and not _warned_unreachable:
            _warned_unreachable = True
            _LOGGER.warning(_UNREACHABLE_WARNING)
        # The body is the picture or empty: never an error text, a path or a token.
        return web.Response(
            body=answer.body, status=answer.status, content_type=answer.content_type, headers=answer.headers
        )
