# ha-cajonera

Home Assistant integration for the modular drawer cabinet ("cajonera"): a search box, a drawer
grid, drawer contents with a withdraw action and a low-stock list, backed by
[InvenTree](https://inventree.org). Until the cabinet controller firmware exists, a drawer
simulator inside the integration plays its part. The hardware, firmware and inventory design live in
[Modular_Drawers](https://github.com/Jaimee007/Modular_Drawers), see its
`docs/09_gestion_inventario.md`.

## Installation (HACS)

1. In HACS open the three-dot menu, choose **Custom repositories** and add
   `https://github.com/Jaimee007/ha-cajonera` with category **Integration**.
2. Install **Cajonera** and restart Home Assistant.

## Configuration

Add the block below to `configuration.yaml` and the token to `secrets.yaml`
(`inventree_token: "<token of the HA user in InvenTree>"`). Use the LOCAL address of InvenTree when
possible: Home Assistant does not need to go through the tunnel.

```yaml
cajonera:
  inventree_url: http://192.168.1.10:8000
  inventree_token: !secret inventree_token
  simulated_drawers:            # remove once the real controller exists
    - {address: 0,  x: 0, y: 0}            # A1, the base
    - {address: 3,  x: 1, y: 0}            # A2
    - {address: 4,  x: 2, y: 0}            # A3
    - {address: 17, x: 0, y: 1, width: 2}  # B1, double drawer (B1-B2)
    - {address: 21, x: 2, y: 1}            # B3
```

## The card

The card has screens for search, the part sheet (add, withdraw, update, move and edit a part's
stock and details), and creating parts and categories. The integration serves the card itself, so
no dashboard resource is needed. Add it to a dashboard:

```yaml
type: custom:cajonera-card
```

### Migrating from the manual zip

If you installed the card by hand before, remove the old files and resource, otherwise the card is
loaded twice:

- delete `/config/www/cajonera-card.js` and `/config/www/cajonera-layout.js`;
- delete the `/local/cajonera-card.js` resource from the dashboard resources.

## Part photos

Every part can have a photo, shown as a thumbnail in the search results and larger in the part sheet. A part
without a photo shows a neutral placeholder icon in the suggestions and in the edit form; the part sheet simply shows no
picture.

- **Upload:** in the edit or create screen choose **Subir foto** and take a picture with the phone camera or pick
  one from the gallery. The card shrinks it to about 1000 px before sending it.
- **Paste a link:** choose **Usar enlace** and paste an address. Home Assistant downloads the picture itself. Only
  `http` and `https` are accepted, addresses on your own network (private, loopback and link-local) are refused, and
  the picture can be at most 5 MB. The link is only checked to point at a public address: a public address that
  routes back into your own network (your public IP or DDNS name with port forwarding or hairpin NAT) is accepted.
  The downloaded bytes are only stored if they really are an image, and no credential is ever sent with the request.
- **Remove:** choose **Quitar foto** on a part that has one.

A photo change is saved at once (it is not part of the edit form's save button) and is stored in InvenTree as the part's
image. The browser never talks to InvenTree: photos are served through Home Assistant at
`/api/cajonera/imagen/...`, behind Home Assistant's own login, using signed URLs that the card requests (valid for an
hour). Home Assistant keeps a small in-memory cache, so a list of ten parts does not make twenty requests through
the tunnel.

Pasted photo links and uploaded pictures travel as service data, and Home Assistant's recorder keeps `call_service`
events (10 days by default), so do not paste links that carry credentials. Excluding that event type from the recorder
(`recorder: exclude: event_types: [call_service]`) is possible but too broad to recommend by default.

Photos are cached in memory by file path. Replacing a photo from the card always works (each upload gets a new random
file name), but replacing it in InvenTree's own web UI under the same file name keeps the old picture in Home Assistant
until it restarts. A photo uploaded through InvenTree's own web UI whose file name contains characters other than
letters, digits, dot, underscore, hyphen or space (for example accented letters) is not shown: the card falls back to
the placeholder, silently. Photos uploaded from the card are always fine.

Each photo you replace leaves the previous file in InvenTree's media directory; clean those up in InvenTree if space
matters.

### Photos need InvenTree's media files to be reachable with the API token

Home Assistant fetches `/media/part_images/...` from InvenTree with the same API token it uses for everything else.
Uploading and removing photos goes through the API and does not depend on the media proxy, but showing them needs the media files to
be served to that token. On an InvenTree 1.7.3 behind a Cloudflare tunnel, a GET of a media file with a valid token
answered `302 -> /web`; most likely the reverse proxy serves media only to browser sessions. In that case no photo can be shown
until the proxy forwards `/media/` to the InvenTree (or media) server for requests that carry the
`Authorization: Token ...` header, or exempts `/media/part_images/` from the proxy's authentication.

To check it:

```
curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Token <token>" https://<your-inventree>/media/part_images/does-not-exist.png
```

It should answer `404` (or `200` for a real file), never `302`, `401` or `403`. When it does not work, the card simply
shows the "no photo" icon and Home Assistant logs a warning once per run that begins with: "InvenTree did not serve part
photos: its media files are not reachable with the API token". A proxy that answers `200` with an HTML login page, or
answers other unusual statuses, only makes the photo show the "no photo" icon, without the warning.

After fixing the proxy, reload the card's browser page: a photo that failed to load stays marked as broken for up to 50
minutes.

## Services

All services live in the `cajonera` domain; fields and descriptions are in
[`services.yaml`](custom_components/cajonera/services.yaml).

| Service | Purpose |
|---|---|
| `cajonera.inventario_buscar` | Search the inventory and light the drawer of a part |
| `cajonera.inventario_retirar` | Withdraw stock from a part, by text (voice), stock item or part id (`pieza_pk`) |
| `cajonera.contenido_cajon` | List the contents of a drawer |
| `cajonera.identificar` | Make a drawer blink |
| `cajonera.sincronizar_ubicaciones` | Create and rename InvenTree locations to match the drawers |
| `cajonera.redescubrir` | Map the cabinet again and sync its locations |
| `cajonera.simular_apertura` | Open or close a simulated drawer (simulated drawers only) |
| `cajonera.sugerir` | Suggest parts while typing, without lighting any drawer |
| `cajonera.iluminar_busqueda` | Light the drawers of the suggestions the card shows while typing (an empty list puts them out) |
| `cajonera.pieza` | Return a part's sheet, light its drawers and remember it as the last part |
| `cajonera.inventario_anadir` | Add units of a part to a drawer |
| `cajonera.inventario_actualizar` | Set the counted quantity of a part in a drawer |
| `cajonera.inventario_mover` | Move a part from one drawer to another |
| `cajonera.categorias` | Return the InvenTree part categories |
| `cajonera.categoria_crear` | Create a part category, or return the existing one with that name |
| `cajonera.sugerir_cajon` | Suggest the drawer for a new part of a category (it lights nothing) |
| `cajonera.guardar_aqui` | Light in magenta the drawer a part is going to be stored in |
| `cajonera.guardar_apagar` | Put out the magenta store-here light (a search in progress is left alone) |
| `cajonera.voz` | A spoken order (search, add, withdraw, count) with the card's rules; answers a sentence and, when something is missing, a question |
| `cajonera.seleccionar` | Light in cyan only the tapped drawer for 30 s; every other order light goes out |
| `cajonera.seleccion_apagar` | Put out the cyan selection light (a search or store-here in progress is left alone) |
| `cajonera.pieza_crear` | Create a part with its initial quantity in a drawer |
| `cajonera.pieza_editar` | Change only the given details of a part |
| `cajonera.pieza_imagen` | Set, replace or remove a part's photo. Fields: `pieza_pk` and exactly one of `imagen_base64` (the picture as base64 text, up to 3,000,000 characters), `url` (an http/https link, up to 2048 characters; the downloaded picture up to 5 MB) or `quitar` (`true` removes the photo) |

## Voice (Alexa)

The skill "mi atlas" can search, add, withdraw and count by voice with the same rules as the card, through the
`cajonera.voz` service. The Lambda, the interaction-model generator and the steps to deploy them are in
[alexa/README.md](alexa/README.md).

### Saying card changes aloud on an Echo

Every voice order and every stock change made by hand on the card fires a `cajonera_orden` event (they also show in
the Logbook). Those from the card have `origen: panel` and a `frase` ready to be spoken ("He retirado 4 de Tornillo
M3x8 del B3. Quedan 113."). With the Alexa Media Player integration, an automation can repeat them:

```yaml
alias: Cajonera - repetir acción de la tarjeta
triggers:
  - trigger: event
    event_type: cajonera_orden
    event_data:
      origen: panel
      hecho: true
actions:
  - action: notify.alexa_media_echo_dot_max_de_jaime
    data:
      message: "{{ trigger.event.data.frase }}"
      data:
        type: tts
```

Orders made by voice (`origen: voz`) are not repeated: Alexa already answered them.

The event data differ by origin:

- Card (`origen: panel`): `accion`, `pieza` (the part name), `cajon` (the drawer name), `cantidad`, `frase` (the
  sentence to say) and `hecho` (always `true`).
- Voice (`origen: voz`): `accion`, `texto` (what was asked), `pieza_pk`, `cantidad`, `cajon` (as spoken), `frase` (what
  Alexa answered) and `hecho` (`true` when the order was carried out).

Counting a part below its minimum now says so in `frase` ("..., por debajo del mínimo de 20."), by voice and on
the Echo.

## Development

```
pip install -r requirements-dev.txt
python -m pytest -q
node --test tests/frontend/*.test.mjs
```
