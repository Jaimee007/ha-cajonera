# ha-cajonera

Home Assistant integration for the modular drawer cabinet ("cajonera"): a search box, a 3D view
of the cabinet, drawer contents with a withdraw action and a low-stock list, backed by
[InvenTree](https://inventree.org). Until the cabinet controller firmware exists, a drawer
simulator inside the integration plays its part. The hardware, firmware and inventory design live in
[Modular_Drawers](https://github.com/Jaimee007/Modular_Drawers), see its
`docs/09_gestion_inventario.md`.

## Installation (HACS)

1. In HACS open the three-dot menu, choose **Custom repositories** and add
   `https://github.com/Jaimee007/ha-cajonera` with category **Integration**.
2. Install **Cajonera** and restart Home Assistant.

## Configuration

Add the integration in **Settings > Devices & services > Add integration > Cajonera** and enter the address of
InvenTree and the API token of the Home Assistant user in InvenTree. Use the LOCAL address of InvenTree when possible:
Home Assistant does not need to go through the tunnel. The connection is checked before the entry is created. Only one
entry can exist. To change the address or the token later use **Reconfigure** on the entry.

Everything else is under **Configure** on the entry (see [Lights and settings](#lights-and-settings)).

### Upgrading from the YAML configuration

Versions before 0.4.0 were configured in `configuration.yaml`. If that block is still there, the integration copies it
into an entry the first time it starts (the connection is not checked at that point, so an InvenTree that is down does
not block start-up) and Home Assistant shows a repair notice. From then on the YAML is ignored: delete the `cajonera:`
block (and `inventree_token` from `secrets.yaml` if nothing else uses it) and restart. Your sensors keep their names
(`sensor.cajonera_mapa`, `sensor.cajonera_existencias_bajas`).

The simulated drawers of the old YAML (`simulated_drawers`) are copied too, and are edited from **Configure >
Simulated drawers** as a list with the same fields (`address`, `x`, `y`, `width`, `height`). They exist only until
the real controller does.

## The card

The card has screens for search, the part sheet (add, withdraw, update, move and edit a part's
stock and details), and creating parts and categories. The integration serves the card itself, so
no dashboard resource is needed. Add it to a dashboard:

```yaml
type: custom:cajonera-card
```

The card has its own, small configuration, also available from the dashboard's visual editor:

| Option | Default | Meaning |
|---|---|---|
| `title` | `Cajonera` | The card's header |
| `drawer_color` | `#c8623f` | The colour of the drawers in the 3D view: `"#rrggbb"`, or the `[r, g, b]` list the visual editor saves |
| `debounce_ms` | `300` | How long the search waits after the last key (0 to 2000) |

```yaml
type: custom:cajonera-card
title: Taller
debounce_ms: 400
```

The lights are **not** configured in the card: voice and services light drawers too, so the pattern has to be the same
whoever asks. They are set in the integration's options and the card draws what the integration reports.

### The 3D view

The cabinet is drawn with the real printed parts of
[Modular_Drawers](https://github.com/Jaimee007/Modular_Drawers), laid out as `sensor.cajonera_mapa` says. A drawer lights
up with the colour and effect the integration reports, slides out while it is open and then shows a few pieces that
stand for its contents (chosen from the part names, they are not a count). A red dot next to a drawer's name means low
stock. Tap a drawer to choose it and drag sideways to turn the cabinet.

- Address 0 is drawn as the controller's module, with its shorter drawer. A double drawer is the single one stretched,
  because it has no CAD yet.
- Everything is served by the integration (three.js r170 and the Saira typeface included), so it works without internet.
- Where the browser has no WebGL the card draws the plain grid instead.
- To rebuild `cajonera-meshes.js` after changing the parts (needs `numpy`):
  `python tools/build_meshes.py <cajon_1x1/stl> <base/stl>`.

### Migrating from the manual zip

If you installed the card by hand before, remove the old files and resource, otherwise the card is
loaded twice:

- delete `/config/www/cajonera-card.js` and `/config/www/cajonera-layout.js`;
- delete the `/local/cajonera-card.js` resource from the dashboard resources.

## Lights and settings

**Settings > Devices & services > Cajonera > Configure** has three screens:

- **Lights of each action:** one drop-down per action, from the catalog below. The defaults are what the cabinet always did.
- **Timings and limits:** how long each light lasts and how many drawers can be lit at once.
- **Simulated drawers:** the drawer list, until the real controller exists.

Saving reloads the integration, so a light that was on goes out.

| Action | Default pattern | When |
|---|---|---|
| Searched | Blue, blinking | A drawer holding what was searched for |
| Searched, low stock | Blue and orange, alternating | The same, when the part is below its minimum |
| Found | Green, steady | The searched drawer was opened (2 s) |
| Confirmation | Green, steady | A withdrawal or count was recorded (1 s) |
| Confirmation, low stock | Orange, steady | The same, when it left the part below its minimum |
| Identify | Magenta, steady | `cajonera.identificar` (3 s) |
| Store here | Magenta, breathing | The drawer a new part should go into |
| Selected on the card | Cyan, steady glow | A drawer tapped on the card (30 s) |

An open drawer is always white and an idle one is off; neither can be changed, because an open drawer beats any order.

The patterns you can pick:

| Pattern | Effect |
|---|---|
| Blue, blinking | blinks once a second |
| Blue and orange, alternating | swaps colour once a second |
| Green, steady / Orange, steady / Magenta, steady | solid colour |
| Magenta, breathing | fades in and out |
| Magenta, fast flash / Green, fast flash / Orange, fast flash | blinks about twice as fast |
| Cyan, steady glow | solid colour with a soft glow |

The catalog avoids what the hardware reserves: red (assembly error), white (open drawer) and a slowly blinking amber (a
drawer without address). Orange is only offered steady, flashing or alternating.

| Setting | Default | Range |
|---|---|---|
| Search lasts | 30 s | 0.5 to 600 |
| Found shows for | 2 s | 0.5 to 600 |
| Confirmation shows for | 1 s | 0.5 to 600 |
| Identify lasts | 3 s | 0.5 to 600 |
| Selection lasts | 30 s | 0.5 to 600 |
| Store here lasts | 30 s | 0.5 to 600 |
| Most drawers lit at once | 10 | 1 to 31 |

With more matching drawers than that limit, the answer says so ("Hay 14 cajones; enciendo los 10 primeros.") with the
configured number.

### What the map sensor reports

`sensor.cajonera_mapa` lists each drawer under `cajones`. Besides `direccion`, `nombre`, `x`, `y`, `ancho`, `alto`,
`abierto`, `bajo` and `error`, each drawer has `modo` (the action: `reposo`, `buscado`, `buscado_bajo`, `encontrado`,
`confirmar_ok`, `confirmar_bajo`, `identificar`, `guardar`, `seleccionado` or `abierto`) and the pattern it resolves to:
`efecto` (`solid`, `glow`, `blink`, `flash`, `alternate` or `breathe`), `rgb` (the first colour) and `rgb2` (the second
colour, only for `alternate`, otherwise `null`). The controller will take the same three values.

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
| `cajonera.guardar_aqui` | Light the drawer a part is going to be stored in, with the store-here pattern |
| `cajonera.guardar_apagar` | Put out the store-here light (a search in progress is left alone) |
| `cajonera.voz` | A spoken order (search, add, withdraw, count) with the card's rules; answers a sentence and, when something is missing, a question |
| `cajonera.seleccionar` | Light only the tapped drawer with the selection pattern; every other order light goes out |
| `cajonera.seleccion_apagar` | Put out the selection light (a search or store-here in progress is left alone) |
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
