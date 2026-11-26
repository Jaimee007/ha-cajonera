"""The HTTP view that serves part photos to the card.

InvenTree answers 401 for its media files without the token, so the browser cannot load them directly: this view,
behind Home Assistant's authentication (the card uses a signed path, `auth/sign_path`, in `<img src>`), fetches them
with the integration's token and passes the bytes on. Every decision (which file, caches, status codes, headers) is
made in `logic/mediacache.py`, which is tested without Home Assistant; this module only adapts it to aiohttp.
"""

from __future__ import annotations

from aiohttp import web

from homeassistant.components.http import HomeAssistantView

from .logic.mediacache import PartPhotos


class CajoneraImageView(HomeAssistantView):
    """GET /api/cajonera/imagen/<pieza_pk>/<mini|grande>?v=<version token>"""

    url = "/api/cajonera/imagen/{pieza_pk}/{tamano}"
    name = "api:cajonera:imagen"
    requires_auth = True

    def __init__(self, photos: PartPhotos) -> None:
        self._photos = photos

    async def get(self, request: web.Request, pieza_pk: str, tamano: str) -> web.Response:
        answer = await self._photos.get(pieza_pk, tamano, request.query.get("v"))
        # The body is the picture or empty: never an error text, a path or a token.
        return web.Response(
            body=answer.body, status=answer.status, content_type=answer.content_type, headers=answer.headers
        )
