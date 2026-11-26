# Part photos, low-stock on count, and docs refresh — design

Date: 2026-11-26. Repo: `ha-cajonera` (integration + card), plus one docs task in `Modular_Drawers`.

## 1. Intent

The owner wants to **see a photo of each part in the card**, and to be able to **set it either by uploading a
picture (phone camera or gallery) or by pasting an image link**. Showing the photos is "the only thing" they
asked for in this area: uploading and linking are the two ways to get one there.

Two small related items were agreed in the same request:

- **Low-stock warning when a part drops below its minimum**: withdrawing already warns (voice sentence, Echo
  announcement, red drawer flash). Counting a drawer down with "Actualizar a…" does not. It must.
- **Refresh `docs/09_gestion_inventario.md`** (Spanish, in `Modular_Drawers`) so it describes what exists now.

## 2. Goals, non-goals, anti-goals

| Goals | |
|---|---|
| G1 | A part's photo is shown in the **part sheet** (large), in the **autocomplete suggestions** (thumbnail) and in the **create/edit form** |
| G2 | Set or replace a photo by **uploading** a file (phone camera or gallery, PC file picker) |
| G3 | Set or replace a photo by **pasting a URL** |
| G4 | **Remove** a photo |
| G5 | Counting down ("Actualizar a…") below the minimum says so, by voice, on the Echo and with the red flash |
| G6 | `09_gestion_inventario.md` and its diagrams describe the current system |

| Non-goals | Why |
|---|---|
| Photos of drawers or of the cabinet | Only parts have photos |
| Several photos per part, galleries, attachments | InvenTree's `image` field holds one picture |
| Editing the picture (crop, rotate) in the card | The phone camera and gallery already do it |
| Photos by voice | Meaningless for Alexa |
| Turning on InvenTree's "download images from URL" | The owner's InvenTree has no such setting (checked: no matching global setting, and `remote_image` is not a field of `PUT /api/part/<pk>/`). Home Assistant downloads the image itself |
| Changing the Alexa Lambda or interaction model | Nothing here is spoken except the low-stock sentence, which comes from HA |

**Anti-goals (a failure even if it "works"):**

- HA used as a proxy to reach private services: a pasted URL pointing at the home network (router, HA itself,
  InvenTree's internal address) must be refused.
- The InvenTree token, or any URL carrying it, reaching the browser.
- A huge or non-image file stored in InvenTree.
- A slow photo upload making a stock order (withdraw/add/count) miss its 3.5 s deadline, or the reverse.
- The card showing a stale photo after it was replaced, or a broken-image icon where there is simply no photo.

## 3. Constraints (checked on the owner's InvenTree 1.7.3, API 570)

- A part exposes `image` (path under `/media/part_images/…`, `null` when none) and `thumbnail` (a generated
  smaller file). With no photo, `thumbnail` is the placeholder `/static/img/blank_image.thumbnail.png`: **use `image`
  being null to decide "no photo"**, never the thumbnail.
- `image` is an upload field of `PUT/PATCH /api/part/<pk>/` (type "image upload", not read-only).
- Files under `/media/` answer **401 without the token** and 200 with it. The browser cannot load them directly;
  Home Assistant must serve them.
- The InvenTree client is `aiohttp`-based with a 3 s total timeout and JSON bodies only. An upload needs multipart
  and a longer timeout.
- Every service answers within the 3.5 s deadline because the Alexa Lambda gives up at 4 s. Photo services are
  **card-only** (never called by voice) and so get their own, longer deadline.
- `logic/` stays free of Home Assistant imports. Anything that needs `hass` (the HTTP view, URL signing) lives in
  `__init__.py` or a new HA-layer module.

## 4. Approaches considered

| | How the card gets the picture | Trade-off |
|---|---|---|
| **A (chosen)** | An authenticated HA HTTP view fetches the file from InvenTree with HA's token and serves it; the card asks HA to sign the path (`auth/sign_path`) and uses the signed URL in `<img>` | Browser caches images, small payloads, token never leaves HA. More code (a view, signing, a cache) |
| B | Put the picture as base64 in each service answer | No new endpoint, but every search with ten suggestions carries ten images, and nothing is cached |
| C | Make InvenTree's media public through Cloudflare | Exposes every file; changes the owner's infrastructure |

The owner chose **A**.

## 5. Design

### 5.1 Backend (`logic/`)

- `Part` gains `image: str = ""` (the `image` path, empty when none) and `thumbnail: str = ""` (empty when
  `image` is empty). `_part()` fills them.
- `InvenTreeClient` gains:
  - `fetch_media(path) -> (bytes, content_type)`: GET `base + path` with the token, **only** for paths that start
    with `/media/part_images/` (refuse anything else, including `..`), size-capped, longer timeout.
  - `set_part_image(pk, data: bytes, filename)`: multipart `PATCH /api/part/<pk>/` with field `image`.
  - `clear_part_image(pk)`: remove the photo. Exact request to confirm on first run (a JSON `{"image": null}`,
    else multipart `image=""`); the client must raise `InvenTreeError` on any non-2xx.
- New `logic/images.py`, pure functions plus the orchestration, no HA imports:
  - `validate_image(data) -> (content_type, extension)` by **magic bytes** (JPEG, PNG, WebP, GIF), never by the
    name or declared type; rejects empty, over **5 MB**, anything else.
  - `fetch_remote_image(url, session, ...)`: `http`/`https` only; resolve the host and **refuse private, loopback,
    link-local, multicast and reserved addresses** (IPv4 and IPv6); follow at most 3 redirects and re-check every
    hop; connect timeout 5 s, total 10 s; stream and stop at 5 MB. Resolution and connection must use the checked
    address, so a host cannot change its answer between the check and the request.
  - `set_image(api, part_pk, data|url)` and `remove_image(api, part_pk)` returning the same `{frase, hecho}` shape
    as other writes, with Spanish phrases ("Foto guardada.", "Esa dirección no es válida o no se puede usar.",
    "No es una imagen válida.", "La imagen pesa más de 5 MB.").
- `service.py` gains `pieza_imagen(pieza_pk, imagen_base64=None, url=None, quitar=False)`: exactly one of the three.
  It runs under a **separate 25 s deadline** (`IMAGE_DEADLINE`), not the 3.5 s one. On timeout it answers "No sé si
  se ha guardado la foto. Revisa antes de repetirlo." (the write may have happened; setting a photo is idempotent so
  repeating is safe, unlike a quantity).
- `suggest()` rows and `part_sheet()` gain `imagen`: `""` when the part has no photo, otherwise a short opaque
  **version token** (hash of the `image` path). The integration gives every upload a filename with a random
  suffix, `<pk>_<8 hex>.<ext>`, because a same-name upload keeps the same stored path on InvenTree 1.7.3
  (verified), so the token changes on every replacement. No InvenTree path or URL is ever sent to the card.

### 5.2 Home Assistant layer (`__init__.py`, new `images_view.py`)

- A `HomeAssistantView`, `requires_auth = True`, at `/api/cajonera/imagen/{pieza_pk}/{tamano}` (`tamano` is `mini`
  or `grande`). It looks the part up, asks the client for `thumbnail` or `image`, fetches the bytes and returns them
  with the real content type and `Cache-Control: private, max-age=86400` (the `v` query parameter busts it).
  Unknown part, no photo, or InvenTree down: `404`/`502` with an empty body.
- Two small in-memory caches, so ten suggestions do not make twenty requests to InvenTree through the tunnel:
  a **pk → (image path, thumbnail path)** map with a 5-minute TTL, filled by `suggest` and `part_sheet` and dropped
  for a part whenever its photo is changed; and an **LRU of file bytes** keyed by media path (about 40 files, 32 MB).
  On a map miss the view reads the part once.
- **Size caps (my call):** uploads and pasted URLs, 5 MB. Viewing an existing photo, up to 10 MB (photos uploaded
  through InvenTree's own UI are not resized); beyond that the view answers `413` and the card shows the
  placeholder. Thumbnails are small and are what lists use.
- Service `cajonera.pieza_imagen` registered with `SupportsResponse.OPTIONAL`, schema as in 5.1, `imagen_base64`
  capped at 3,000,000 characters (about 2.2 MB of picture; the card shrinks pictures far below that), `url` capped at
  2048 characters.
- A successful photo change **fires the card's refresh signal** like other writes.

### 5.3 Card (`frontend/`)

- **Signed URLs:** a helper `imageUrl(pieza_pk, tamano, version)` calls `hass.callWS({type: "auth/sign_path",
  path: "/api/cajonera/imagen/<pk>/<tamano>?v=<version>", expires: 3600})`, caches the result per
  (pk, size, version) for 50 minutes and de-duplicates calls in flight. A failure shows the placeholder, never an
  error toast.
- **Where it shows:** 48 px thumbnail at the left of each suggestion row; up to about 200 px tall in the part sheet;
  in the edit form next to the controls. No photo means a neutral placeholder icon (not a broken `<img>`).
- **Controls** (part sheet in edit mode, and the create form): "Subir foto" (a file input accepting `image/*`, so a
  phone offers camera or gallery), "Usar enlace" (a URL field and a button), "Quitar foto".
- **Resizing before upload:** a picked file is drawn to a canvas, longest side 1000 px, exported as JPEG quality 0.82;
  a typical photo then weighs about 150 KB. The base64 is sent in the service call. If the browser cannot decode the
  file (HEIC on some desktops), say "No puedo leer esa imagen. Prueba con otra o usa un enlace." and send nothing.
- **Create flow:** the part does not exist until "Crear". The chosen photo (file or URL) is kept in the form and
  applied right after the part is created; if that step fails the part stays created and the card says the photo
  was not saved and can be added from the sheet.
- **On the edit screen a photo change applies immediately** (my call), like its own action, and is not part of
  "Guardar" or of its "No hay cambios." check. "Cancelar" therefore cannot undo a photo change; the controls say
  "Se guarda al momento". After each change the card re-reads the sheet to get the new version token.
- A pending photo operation disables only its own buttons and shows progress, like other writes.
- Both stages of the versioned-import scheme stay: new modules are imported with the same `?v=` rule, and
  `tests/test_frontend_versioning.py` must keep passing.

### 5.4 Low stock on "Actualizar a…"

`count_drawer` already knows `low` (via `_finish`, which re-reads the part). `low` compares the part's **total** with
its minimum, so the sentence must not blame the drawer's count. **Owner-visible call:** when the part ends below its
minimum the phrase is built like the withdrawal's:

- part in one drawer: "Hecho. El B1 tiene ahora 8, por debajo del mínimo de 10."
- part in several drawers: "Hecho. El B1 tiene ahora 3, 6 en total, por debajo del mínimo de 10."

The voice route and the Echo announcement build on that tail, so both pick it up with no further change; the drawer's
red flash already follows `low`. No change when the part has no minimum, or is not below it. Adding stock cannot
lower the total, so "Añadir" and "Mover" are unchanged. The existing exact-phrase tests for count stay valid for the
not-low case; new tests cover the low case, one drawer and several.

### 5.5 Documentation

- `ha-cajonera/README.md` (English): the photo feature, its limits and the service.
- `Modular_Drawers/docs/09_gestion_inventario.md` (Spanish): update to the current system and add **Mermaid**
  diagrams in the same style as the file already uses: voice flow (Alexa → Lambda → HA → InvenTree → drawer light),
  the card's flows including photos, the Echo announcement, and the order/state model. The builder reads the current
  file first and keeps its numbering and terms; anything that no longer matches the code is corrected, not
  appended.

### 5.6 Verified on InvenTree 1.7.3

- Upload (multipart `PATCH`) and clear (`PATCH {"image": null}`) work through the API.
- A media GET with the API token is redirected (`302 -> /web`) by the owner's reverse proxy, which serves media only
  to browser sessions; the integration logs one warning and the card shows the placeholder (see the README section
  "Photos need InvenTree's media files to be reachable with the API token").
- Each replaced photo leaves the previous file in InvenTree's media directory.

## 6. Tests

- `logic/images.py`: magic-byte validation (valid and fake files, empty, 5 MB limit), URL checks (`file:`, `ftp:`,
  `http://127.0.0.1`, `http://192.168.x`, `http://[::1]`, a name resolving to a private address, a redirect to a
  private address, too many redirects, oversize stream), all with a fake resolver and fake transport, no network.
- `InvenTreeClient` against the existing local `TestServer` fixture: multipart upload, clear, media path allow-list,
  `..` rejected, 401/404 mapped to `InvenTreeError`.
- `service`: `pieza_imagen` exactly-one-of rule, own deadline, "maybe saved" phrase, signal fired, `suggest` and
  `part_sheet` carry the version token and never a path.
- `count_drawer`: below minimum, at the minimum, without minimum, with several drawers (the total is the part's).
- Card (node tests): the sign-path cache and de-duplication, placeholder on failure, resize math, the create-then-
  upload sequence and the "part created, photo failed" outcome.
- Existing suites must keep passing (565 pytest, 38 node).

## 7. Left to the builder

- Exact InvenTree request that clears a photo (see 5.1) and the exact multipart field/filename InvenTree accepts;
  confirm with the first real call against a throwaway part, never on the owner's real parts.
- LRU sizes and the 25 s deadline, if real measurements through the Cloudflare tunnel say otherwise.
- Wording of the minor Spanish phrases, following the existing tone.
- Whether `images_view.py` or `__init__.py` hosts the view.

## 8. Rollout

One release (manifest version bumped once for the whole change). HACS update and an HA restart; nothing to change in
the Lambda or the Alexa model. The plan includes **local commits** per task (the owner asked for this in this repo:
"haz tú los commits y ya hago yo el push"); the owner pushes, merges and tags.
