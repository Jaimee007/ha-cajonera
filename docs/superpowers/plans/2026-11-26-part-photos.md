# Part photos, low-stock on count, and docs refresh — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a part's photo in the card (sheet, suggestions, forms), let the owner set it by upload or by pasting a URL, warn when "Actualizar a…" leaves a part below its minimum, and refresh `09_gestion_inventario.md`.

**Architecture:** `logic/images.py` (pure) validates pictures and fetches remote ones safely; `InvenTreeClient` gains media read and multipart write; `Cajonera.pieza_imagen` is a card-only service with its own deadline. An authenticated HA view serves photos from InvenTree with HA's token, the card gets them through `auth/sign_path` URLs. The card resizes uploads in the browser.

**Tech Stack:** Python 3.13 / aiohttp / Home Assistant custom integration, pytest, vanilla JS web component with `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-26-part-photos-design.md`

## Global Constraints

- English in the repo (code, comments, tests, commits, README); user-facing phrases and `docs/09_gestion_inventario.md` (in `Modular_Drawers`) in **Spanish**.
- `logic/` imports nothing from `homeassistant`. Tests import it as `logic.*` (see `tests/conftest.py`).
- Uploads and pasted URLs: max **5 MB**; viewing an existing photo: max **10 MB** (`413` above); URL scheme `http`/`https` only; at most **3** redirects; connect timeout **5 s**, total **10 s**.
- Photo service deadline **25 s** (`IMAGE_DEADLINE`); every other service keeps `DEADLINE = 3.5`.
- Never send an InvenTree path, URL or token to the card; the card only gets a version token (`imagen`).
- Media is read only from paths starting `/media/part_images/`; `..` is refused.
- Cache: pk → (image, thumbnail) map, TTL 5 min; byte LRU about 40 files / 32 MB.
- No git commit/push beyond what the plan lists: **local commits only**, one per task; the owner pushes, merges and tags.
- Never run against the owner's real parts: any live check uses a throwaway part created for it and deleted after.
- Version: bump `manifest.json` once (Task 9), to `0.3.6`.
- Frontend modules keep the `?v=` dynamic-import scheme (`tests/test_frontend_versioning.py` must keep passing).
- Baseline: 565 pytest and 38 node tests pass before starting.

## Review Focus

- A pasted URL to the LAN or loopback (`http://192.168.1.1`, `http://[::1]`, a name that resolves privately) must be refused (Task 2).
- A redirect from a public URL to a private address must be refused on that hop (Task 2).
- A text file renamed `.jpg` must be rejected by magic bytes (Task 2).
- A part with no photo must show the placeholder, never a broken image (Task 7).
- A photo replaced from the card must not keep showing the old one (version token changes, Task 4/7).
- "Actualizar a…" on a part in two drawers must not say the drawer is below the minimum when only the total is (Task 1).

---

### Task 1: Low-stock warning on "Actualizar a…"

**Files:**
- Modify: `custom_components/cajonera/logic/stock_ops.py` (`count_drawer`, `_finish`)
- Test: `tests/test_stock_ops.py`

**Interfaces:**
- Consumes: `InvenTreeClient.get_part`, `stock_for_part`, `Part.is_low`, `phrases.fmt_qty`.
- Produces: `count_drawer(...)` keeps its signature; its success phrase becomes `"Hecho. El B1 tiene ahora 8, por debajo del mínimo de 10."` (one drawer) or `"Hecho. El B1 tiene ahora 3, 6 en total, por debajo del mínimo de 10."` (several drawers) when the part ends below its minimum; unchanged otherwise.

- [ ] **Step 1: Write failing tests** in `tests/test_stock_ops.py`: `test_count_below_minimum_one_drawer_warns` (part min 10, drawer counted to 8 → phrase exactly the first form above), `test_count_below_minimum_several_drawers_says_total` (3 here + 3 elsewhere, min 10 → second form with `6 en total`), `test_count_at_or_above_minimum_has_no_warning`, `test_count_without_minimum_has_no_warning`. Reuse that file's existing fake/helpers.
- [ ] **Step 2: Run** `python -m pytest tests/test_stock_ops.py -q` → the four new tests fail except the "no warning" ones.
- [ ] **Step 3: Implement** in `count_drawer`: after the write, re-read the part and its stock (best effort, inside the same `try` that already protects `_finish`); when `part.is_low`, build the phrase as above, adding `", {fmt_qty(part.total_stock)} en total"` only when the part has stock in more than one cabinet drawer (reuse `_by_drawer` from `withdraw.py` or the equivalent in `stock_ops`). A failed re-read keeps the old phrase (the write is done).
- [ ] **Step 4: Run** `python -m pytest -q` → all pass (565 + new). Check `tests/test_voice.py` and `tests/test_announce.py` still pass untouched (the voice lead and the Echo text strip `"Hecho. "` and append the tail).
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Warn when counting a part below its minimum"` (end the message with the attribution line from the session reminder).

---

### Task 2: `logic/images.py` — validation and safe remote fetch

**Files:**
- Create: `custom_components/cajonera/logic/images.py`
- Test: `tests/test_images.py`

**Interfaces:**
- Produces:
  - `MAX_UPLOAD = 5 * 1024 * 1024`, `MAX_VIEW = 10 * 1024 * 1024`
  - `class ImageError(Exception)` with `.phrase: str` (Spanish, user-facing)
  - `validate_image(data: bytes) -> tuple[str, str]` → `(content_type, extension)` for JPEG, PNG, WebP, GIF by magic bytes; raises `ImageError("No es una imagen válida.")` for empty/unknown, `ImageError("La imagen pesa más de 5 MB.")` above `MAX_UPLOAD`.
  - `decode_base64_image(text: str) -> bytes` → raises `ImageError` on bad base64 or over the cap before decoding fully.
  - `async def fetch_remote_image(url: str, *, resolve, open_url) -> bytes` — `resolve(host) -> list[str]` (IP strings) and `open_url(url, ip, headers) -> (status, location, stream)` are injected so the function is testable without network; HA layer supplies real ones. Raises `ImageError("Esa dirección no es válida o no se puede usar.")` for a refused URL, `ImageError("No he podido descargar la imagen.")` for network/status failures.
  - `is_public_ip(ip: str) -> bool` — false for private, loopback, link-local, multicast, reserved, unspecified (IPv4 and IPv6, incl. IPv4-mapped).

- [ ] **Step 1: Write failing tests** in `tests/test_images.py`:
  - `test_validate_accepts_real_headers` for minimal JPEG (`FFD8FF`), PNG (`89504E47 0D0A1A0A`), GIF (`GIF89a`), WebP (`RIFF....WEBP`).
  - `test_validate_rejects_text_renamed_jpg`, `test_validate_rejects_empty`, `test_validate_rejects_over_5mb`.
  - `test_base64_roundtrip_and_bad_base64`.
  - `test_is_public_ip` over `10.0.0.1`, `192.168.1.1`, `172.16.0.1`, `127.0.0.1`, `169.254.1.1`, `0.0.0.0`, `::1`, `fe80::1`, `fc00::1`, `::ffff:127.0.0.1` (all false) and `8.8.8.8`, `2606:4700:4700::1111` (true).
  - `test_fetch_refuses_bad_schemes_and_private_hosts` (`file:///x`, `ftp://x`, `http://127.0.0.1/a.png`, `http://[::1]/a.png`, a name whose fake `resolve` returns `192.168.1.5`, a name resolving to a mix of public+private → refused).
  - `test_fetch_follows_redirect_and_rechecks_each_hop` (public → 302 → private → refused; 4 redirects → refused; public → 302 → public → returns bytes).
  - `test_fetch_connects_to_the_checked_ip` (the fake `open_url` records the `ip` argument equals the resolved public IP).
  - `test_fetch_stops_streaming_at_5mb`.
- [ ] **Step 2: Run** `python -m pytest tests/test_images.py -q` → fails (module missing).
- [ ] **Step 3: Implement** `images.py` per the signatures above. Approach: `ipaddress` for `is_public_ip` (unwrap `ipv4_mapped` first, use `.is_global` plus an explicit multicast check); loop up to 3 redirects, resolving and checking **all** returned addresses each hop, connecting to the first public one; read the stream in chunks and abort past `MAX_UPLOAD`; finally call `validate_image` on the bytes.
- [ ] **Step 4: Run** `python -m pytest tests/test_images.py -q` → pass.
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Add image validation and safe remote fetch"`.

---

### Task 3: InvenTree client — media read, photo write and clear

**Files:**
- Modify: `custom_components/cajonera/logic/models.py` (`Part`), `custom_components/cajonera/logic/inventree.py`, `tests/fakes.py`
- Test: `tests/test_inventree.py`, `tests/test_fake_inventory.py`

**Interfaces:**
- Consumes: `images.MAX_VIEW`, `images.MAX_UPLOAD`.
- Produces:
  - `Part` gains `image: str = ""` and `thumbnail: str = ""` (both empty when the part has no photo).
  - `InvenTreeClient.fetch_media(path: str) -> tuple[bytes, str]` — `(bytes, content_type)`; raises `InvenTreeError` for a path not starting `/media/part_images/`, containing `..`, a non-200, or a body above `MAX_VIEW`; uses a 10 s timeout.
  - `InvenTreeClient.set_part_image(pk: int, data: bytes, filename: str, content_type: str) -> None` — multipart `PATCH /api/part/<pk>/` field `image`, 20 s timeout.
  - `InvenTreeClient.clear_part_image(pk: int) -> None`.
  - `FakeInventory` gets the same three methods plus `images: dict[int, bytes]` and `media: dict[str, tuple[bytes, str]]`, updating `Part.image`/`thumbnail` on set/clear.

- [ ] **Step 1: Write failing tests** with the existing `srv`/`client` fixtures in `tests/test_inventree.py`: `test_part_maps_image_only_when_set` (`image: null` + placeholder thumbnail → both `""`; `image: "/media/part_images/a.jpg"` + thumbnail path → both set), `test_fetch_media_returns_bytes_and_type`, `test_fetch_media_refuses_other_paths_and_dotdot` (no request reaches the server), `test_fetch_media_401_and_oversize_raise`, `test_set_part_image_sends_multipart_image_field` (server records a multipart body whose `image` field has the bytes and filename), `test_set_part_image_failure_raises`. Add `test_fake_inventory.py` cases for the fake's set/clear.
- [ ] **Step 2: Run** `python -m pytest tests/test_inventree.py tests/test_fake_inventory.py -q` → fail.
- [ ] **Step 3: Implement.** In `_part`, set `image` from `d.get("image")` and `thumbnail` from `d.get("thumbnail")` **only if `image` is truthy** (the placeholder thumbnail must not count). `_request` stays JSON; add a private `_request_raw` (returns bytes + content type) and a multipart variant using `aiohttp.FormData`, each taking its own `timeout`. For `clear_part_image`, **verify against a throwaway part** the request InvenTree accepts: first try `PATCH {"image": null}` with JSON; if the part still reports an image, use multipart `image=""`; keep the one that works and say which in a comment. Create the throwaway part by hand through the API, delete it afterwards, never touch the owner's parts.
- [ ] **Step 4: Run** `python -m pytest -q` → all pass.
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Read and write part photos in the InvenTree client"`.

---

### Task 4: Photo service, version token and deadline

**Files:**
- Modify: `custom_components/cajonera/logic/images.py` (add orchestration), `custom_components/cajonera/logic/catalog.py` (`suggest`, `part_sheet`), `custom_components/cajonera/logic/service.py`
- Test: `tests/test_images.py`, `tests/test_catalog.py`, `tests/test_service.py`

**Interfaces:**
- Consumes: Task 2 and 3 functions.
- Produces:
  - `images.version_token(part: Part) -> str` — `""` when `part.image` is empty, else an 8-hex hash of `part.image`.
  - `async def set_part_photo(api, part_pk, *, data: bytes | None, url: str | None, remove: bool, fetch) -> OpResult-like dict` — exactly one of `data`, `url`, `remove`; returns `{"frase": str, "hecho": bool}`. Phrases: `"Foto guardada."`, `"Foto quitada."`, plus the `ImageError.phrase` texts, `"Indica una sola cosa: subir, enlazar o quitar la foto."`.
  - `Cajonera.pieza_imagen(pieza_pk: int, imagen_base64: str | None = None, url: str | None = None, quitar: bool = False) -> dict` — runs under `IMAGE_DEADLINE = 25.0`; timeout phrase `"No sé si se ha guardado la foto. Revisa antes de repetirlo."`; on success fires `on_change` and answers `{"frase", "hecho", "imagen": <new token>}`. `Cajonera.__init__` gains `fetch_remote: Callable | None = None` (the HA layer injects the real network fetch; default raises `ImageError`).
  - `suggest()` rows and `part_sheet()` gain `"imagen": version_token(part)`; no path or URL appears anywhere in their output.

- [ ] **Step 1: Write failing tests:** `test_version_token_empty_without_image_and_changes_with_it`; `test_set_photo_requires_exactly_one_of_three`; `test_set_photo_from_base64_stores_and_returns_token`; `test_set_photo_from_url_uses_fetch`; `test_set_photo_rejects_non_image`; `test_remove_photo`; `test_photo_service_has_its_own_deadline` (a 0.5 s fake delay with `deadline=0.2` still succeeds while `image_deadline` is larger — make `image_deadline` a constructor argument defaulting to `IMAGE_DEADLINE`); `test_photo_timeout_says_maybe_saved`; `test_suggest_and_sheet_carry_token_never_path` (assert no value in the output contains `/media/`); `test_photo_change_fires_on_change`.
- [ ] **Step 2: Run** `python -m pytest tests/test_images.py tests/test_catalog.py tests/test_service.py -q` → fail.
- [ ] **Step 3: Implement** the signatures above; `pieza_imagen` uses `_bounded` with the photo deadline (give `_bounded` an optional `deadline` parameter, default `self.deadline`). `fetch_remote` is called as `await fetch_remote(url)` returning bytes.
- [ ] **Step 4: Run** `python -m pytest -q` → all pass.
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Add the photo service and version token"`.

---

### Task 5: HA layer — image view, caches, signed access, real URL fetch, service registration

**Files:**
- Create: `custom_components/cajonera/images_view.py`
- Modify: `custom_components/cajonera/__init__.py`, `custom_components/cajonera/services.yaml`, `custom_components/cajonera/translations/en.json`, `custom_components/cajonera/translations/es.json`
- Create (pure, testable): `custom_components/cajonera/logic/mediacache.py`
- Test: `tests/test_mediacache.py`

**Interfaces:**
- Consumes: Task 3 client methods, Task 4 `Cajonera.pieza_imagen`.
- Produces:
  - `logic/mediacache.py`: `class TtlMap` (`get(key)`, `set(key, value)`, `drop(key)`, injected `clock`) and `class ByteLru(max_items: int, max_bytes: int)` (`get(key)`, `set(key, value: tuple[bytes, str])` evicting oldest first; an item larger than `max_bytes` is not stored).
  - `images_view.py`: `class CajoneraImageView(HomeAssistantView)` with `url = "/api/cajonera/imagen/{pieza_pk}/{tamano}"`, `name = "api:cajonera:imagen"`, `requires_auth = True`; `tamano` is `mini` (thumbnail) or `grande` (image); answers bytes with the real content type and `Cache-Control: private, max-age=86400`; `404` unknown part/no photo/bad size, `413` over `MAX_VIEW`, `502` InvenTree down.
  - Service `cajonera.pieza_imagen` registered with `SupportsResponse.OPTIONAL` and schema `{Required("pieza_pk"): ID, Optional("imagen_base64"): vol.All(str, vol.Length(max=7_500_000)), Optional("url"): vol.All(str, vol.Length(max=2048)), Optional("quitar", default=False): cv.boolean}`; documented in `services.yaml` and both translation files.
  - A real `fetch_remote(url) -> bytes` built in `__init__.py` from `images.fetch_remote_image`, with `resolve` via `loop.getaddrinfo` and `open_url` over a **dedicated** `aiohttp.ClientSession` (not HA's shared one) that connects to the checked IP, sends the original `Host`, `redirect` handled by `fetch_remote_image` itself, `ssl` server name set for https.
  - `suggest`/`part_sheet` fill the pk → paths map (`TtlMap`, TTL 300 s) through a callback; a photo change drops the entry.

- [ ] **Step 1: Write failing tests** for the pure parts in `tests/test_mediacache.py`: TTL expiry with a fake clock, `drop`, LRU eviction by count and by bytes, oversize item not stored, recently read item survives eviction.
- [ ] **Step 2: Run** `python -m pytest tests/test_mediacache.py -q` → fail.
- [ ] **Step 3: Implement** `mediacache.py`, then `images_view.py` and the `__init__.py` wiring (view registered with `hass.http.register_view`; the map filled where `Cajonera` builds suggestion/sheet answers via a small hook so `logic/` stays HA-free; a successful `pieza_imagen` drops the part's entry and the cached bytes for its old paths). The view and the real fetch have no unit tests (they need Home Assistant); keep them thin and put every decision in `logic/`.
- [ ] **Step 4: Run** `python -m pytest -q` and `python -c "import ast;[ast.parse(open(f,encoding='utf-8').read()) for f in ('custom_components/cajonera/__init__.py','custom_components/cajonera/images_view.py')]"` → pass.
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Serve part photos through an authenticated Home Assistant view"`.

---

### Task 6: Card — signed image URLs and showing photos

**Files:**
- Create: `custom_components/cajonera/frontend/cajonera-images.js`
- Modify: `custom_components/cajonera/frontend/cajonera-card.js`, `custom_components/cajonera/frontend/cajonera-views.js`
- Test: `tests/frontend/cajonera-images.test.mjs`, `tests/test_frontend_versioning.py`

**Interfaces:**
- Produces in `cajonera-images.js` (no DOM, no `hass` import; the caller passes `callWS`):
  - `createImageUrls(callWS, { now = Date.now, ttlMs = 50 * 60 * 1000 }) -> { get(pieza_pk, tamano, version): Promise<string|null>, clear() }` — caches per `(pk, size, version)`, de-duplicates in-flight calls, returns `null` when `version` is empty or signing fails (never throws).
  - `resizeSize(width, height, longest = 1000) -> { width, height }` (never upscales, keeps ratio, integers).
- The card imports `cajonera-images.js` dynamically with `V`, exactly like its siblings, and `tests/test_frontend_versioning.py` is extended to include the new module.
- Views: `<img class="thumb">` 48 px in each suggestion row and `<img class="photo">` (max 200 px high) in the sheet; a neutral placeholder `<span class="noimg" aria-hidden="true">📦</span>` when `imagen` is empty or signing returned `null`. `STYLE` gets the matching rules.

- [ ] **Step 1: Write failing node tests** in `tests/frontend/cajonera-images.test.mjs`: `get` signs `/api/cajonera/imagen/5/mini?v=ab12` with `expires: 3600` and caches it; two simultaneous `get` calls make one `callWS`; an expired entry is signed again; a different version signs again; empty version returns `null` without calling; a rejecting `callWS` returns `null`; `resizeSize(4000, 3000)` → `{1000, 750}`, `resizeSize(800, 600)` unchanged, `resizeSize(3000, 4000)` → `{750, 1000}`.
- [ ] **Step 2: Run** `node --test tests/frontend/` → fail.
- [ ] **Step 3: Implement** the module and the card/view changes. The card resolves URLs asynchronously: render the placeholder first, then set `src` and re-render only the affected `<img>` when the promise resolves; ignore results that arrive after the row is gone (use the existing sequencer pattern).
- [ ] **Step 4: Run** `node --test tests/frontend/` and `python -m pytest -q` → all pass (38 node + new).
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Show part photos in the card"`.

---

### Task 7: Card — upload, link and remove photo

**Files:**
- Modify: `custom_components/cajonera/frontend/cajonera-card.js`, `custom_components/cajonera/frontend/cajonera-views.js`, `custom_components/cajonera/frontend/cajonera-layout.js`
- Test: `tests/frontend/cajonera-layout.test.mjs`

**Interfaces:**
- Consumes: Task 6 helpers, service `pieza_imagen` (add it to the card's `WRITES` set).
- Produces in `cajonera-layout.js` (pure): `photoPlan(form) -> { kind: "none" | "file" | "url", file?, url? }` for the create flow; `isHttpUrl(text) -> boolean`.
- Card behaviour:
  - **Edit screen:** controls "Subir foto" (`<input type="file" accept="image/*">`), "Usar enlace" (URL field + button), "Quitar foto" (only when the part has a photo), each labelled "Se guarda al momento"; a change calls `pieza_imagen` immediately, then re-reads the sheet with `pieza` to get the new token; a failed call shows the toast and keeps the old photo. Not part of `_save` or its "No hay cambios." check.
  - **Create screen:** the same two inputs store the chosen file/URL in `this._form`; after `pieza_crear` succeeds the card calls `pieza_imagen` with it; if that fails, toast "La pieza se ha creado, pero la foto no se ha guardado. Añádela desde la ficha." and open the sheet anyway.
  - **Resize:** a picked file is decoded with `createImageBitmap` (fallback `Image`), drawn to a canvas at `resizeSize(...)`, exported as JPEG quality 0.82, sent as base64 without the `data:` prefix; a decode failure toasts "No puedo leer esa imagen. Prueba con otra o usa un enlace." and sends nothing; a result above ~5 MB toasts the size message.

- [ ] **Step 1: Write failing node tests:** `photoPlan` for no input, a file, a URL, both (file wins), blank/whitespace URL; `isHttpUrl` for `https://a/b.png`, `http://x`, `ftp://x`, `javascript:alert(1)`, `data:image/png;base64,AA`, `""` (only http/https true).
- [ ] **Step 2: Run** `node --test tests/frontend/` → fail.
- [ ] **Step 3: Implement** the helpers and the card/view wiring. The sequence in the create flow and the "part created, photo failed" outcome live in `_create`; keep the canvas/`FileReader` code in a small function `fileToJpegBase64(file)` inside `cajonera-images.js` (not unit-tested, it needs a browser) and keep every decision in the pure helpers.
- [ ] **Step 4: Run** `node --test tests/frontend/` and `python -m pytest -q` → all pass.
- [ ] **Step 5: Commit** `git add -A custom_components tests && git commit -m "Upload, link and remove part photos from the card"`.

---

### Task 8: Live check with a throwaway part

**Files:** none changed unless the check finds a bug (then fix it with a test, in the task that owns the code).

- [ ] **Step 1: Create a throwaway part** in the owner's InvenTree through the API (name `ZZ prueba foto`, any category, no stock) and note its pk. **Do not touch any other part.**
- [ ] **Step 2: Through the real `InvenTreeClient`** (a small script using `homeassistant/.env.local`, `python -I`), upload a small generated PNG, re-read the part (`image` set), `fetch_media` its `thumbnail` and `image` (bytes returned, content type `image/…`), then `clear_part_image` and re-read (`image` empty). Record in a comment in `inventree.py` the clear request that worked.
- [ ] **Step 3: Delete the throwaway part** (deactivate, then delete) and confirm it is gone.
- [ ] **Step 4: Run** `python -m pytest -q` and `node --test tests/frontend/` → all pass.
- [ ] **Step 5: Commit** only if code or comments changed: `git add -A custom_components tests && git commit -m "Record the working clear-photo request"`.

---

### Task 9: Version and README in `ha-cajonera`

**Files:**
- Modify: `custom_components/cajonera/manifest.json` (`0.3.6`), `README.md`

- [ ] **Step 1: Bump** `manifest.json` to `0.3.6`.
- [ ] **Step 2: README (English):** a "Part photos" section covering upload and link, the 5 MB limit, the refusal of private addresses, that photos are served through HA (signed URLs) and the new `cajonera.pieza_imagen` service in the services table; the low-stock-on-count behavior in one line.
- [ ] **Step 3: Run** `python -m pytest -q`, `node --test tests/frontend/` → all pass.
- [ ] **Step 4: Commit** `git add -A custom_components README.md && git commit -m "Bump to 0.3.6 and document part photos"`.

---

### Task 10: Refresh `docs/09_gestion_inventario.md` (Modular_Drawers, Spanish)

**Files:**
- Modify: `C:\Users\gomezja\Documents\Proyectos\Modular_Drawers\docs\09_gestion_inventario.md`

**Interfaces:** consumes the behavior described in `ha-cajonera/docs/superpowers/specs/` (`2026-11-24-inventory-card-design.md`, `2026-11-25-alexa-bridge-design.md`, `2026-11-26-part-photos-design.md`) and the code in `ha-cajonera`; the doc must describe the **implemented** system, and any statement that no longer matches the code is corrected, not appended.

- [ ] **Step 1: Read the whole current file** and the three specs; list what is missing or outdated (Alexa skill and Lambda, the card, `cajonera.voz`, announcements on the Echo and the `cajonera_orden` event, the Logbook, the opened-skill behavior, name matching, photos, low-stock warnings, the version/HACS flow).
- [ ] **Step 2: Update the text** keeping the file's existing numbering and terminology (Spanish).
- [ ] **Step 3: Add Mermaid diagrams** in the style the file already uses, covering: the voice flow (Alexa → Lambda → HA → InvenTree → drawer light, with the read-only fallback), the card flows including photos (upload/URL → HA → InvenTree; display through signed URLs), the Echo announcement (card action → event → automation → Echo), and the state model of a drawer light. Validate every diagram parses (render with `npx -y @mermaid-js/mermaid-cli` if available; otherwise re-read each for syntax).
- [ ] **Step 4: Verify** that every function, service or file the document names exists (`grep` each in `ha-cajonera`).
- [ ] **Step 5: Do not commit** here unless the owner asks: this repo's rule is to leave changes uncommitted and say they are ready. (The owner's earlier "haz tú los commits" was about `ha-cajonera`; ask before committing in `Modular_Drawers`.)

---

## Self-review notes

- Spec coverage: 5.1 → Tasks 2–4; 5.2 → Task 5; 5.3 → Tasks 6–7; 5.4 → Task 1; 5.5 and docs → Tasks 9–10; clear-photo request and live check → Tasks 3 and 8; tests (spec 6) are in each task; rollout → Task 9.
- Names used across tasks: `version_token`, `set_part_photo`, `pieza_imagen`, `IMAGE_DEADLINE`, `image_deadline`, `fetch_remote`, `fetch_media`, `set_part_image`, `clear_part_image`, `createImageUrls`, `resizeSize`, `photoPlan`, `isHttpUrl`, `fileToJpegBase64`.
