# Configurable light patterns and settings, via a config entry

## Intent

Values that are hard-coded today (the light of each action, how long it stays lit, a few limits) should be
changeable from Home Assistant's UI without editing code or restarting. The light of each action is chosen from a
list of predefined patterns. The defaults reproduce today's behaviour exactly.

The integration must own the pattern, not the card. Search lights are also triggered by Alexa and by plain service
calls, so a pattern stored in the card would make "search by voice" and "search on the card" light the drawer
differently. The integration is the single source of truth: it sends the pattern to the cabinet (today the
simulator, later the controller's `SET_LED`) and publishes it in the map sensor, and the card draws what it receives.
Only what is purely visual and per-dashboard stays in the card's own config.

## Goals

- A real **config entry** ("Cajonera") with a config flow and an options flow, replacing the YAML-only setup
  (decision of the user: full migration, not an options-only entry).
- Existing YAML installs keep working: the YAML is **imported** into an entry on first start.
- Per action (searched, searched-and-low, found, confirm-ok, confirm-low, identify, store-here, selected) the user
  picks one pattern from a predefined catalog. Defaults = current look.
- Timings (search, found, flash, identify, selection, store-here) and the max drawers lit at once are editable.
- The card renders the pattern the integration reports instead of CSS tied to the mode name.
- The card gets a visual editor for its own settings (title and the typing debounce).

## Non-goals

- Editing the colour or effect of a pattern, or defining custom patterns. The catalog is fixed for now (user's
  decision). The data model must not forbid it later.
- Configuring `abierto` (white) or `reposo` (off): the open-drawer colour has priority over every order
  (`09_gestion_inventario.md` §7.3) and stays fixed.
- Localising the Spanish phrases the integration speaks, and the 3.5 s service deadline (tied to the Alexa Lambda's
  4 s budget).
- Real controller support: this change only keeps the pattern in a shape `SET_LED` can take.
- Multiple cabinets: one entry only.

## Anti-goals

- A default that changes what the user sees today.
- Pattern catalog entries that collide with colours the hardware spec reserves: red (assembly error), amber blinking
  slowly (no address), white (open drawer).
- Reserved colours (builder's call, mine): the catalog test rejects any entry whose colour is red (r > 200, g < 80,
  b < 80) or white (all channels > 200), whatever the effect, and any entry with an orange/amber hue (HSV hue
  20°–50°) that uses plain `blink` (a slow, continuous blink is amber's meaning for "no address"). Orange stays
  allowed in `solid`, `flash` and `alternate`, as the hardware spec distinguishes it from amber by pattern.
  Today's defaults all pass this rule.
- Losing the entity ids `sensor.cajonera_mapa` and `sensor.cajonera_existencias_bajas` (the card and users'
  dashboards depend on them).

## Constraints

- Repo audience is international: code, comments, docs and commits in English; UI strings in the existing Spanish /
  English split (`translations/es.json`, `en.json`).
- Do not commit or push unless asked.
- `logic/` stays pure Python (no `homeassistant` import) and tested with pytest; HA glue stays in `__init__.py`,
  `config_flow.py`, `sensor.py`.
- The card is served by the integration; bump the version in `manifest.json` (cache busting) and keep
  `tests/test_frontend_versioning.py` passing.
- Existing service names and fields do not change.

## Approaches considered

1. **YAML options only.** Cheapest, fits what exists, but needs a restart or reload to edit and no UI. Rejected: the
   user wants a UI.
2. **Config entry that only stores options, YAML stays for URL/token/drawers.** Smallest UI route and no migration
   risk, but mixes YAML and an entry, which Home Assistant discourages. Rejected by the user.
3. **Full migration to a config entry with YAML import (chosen).** Standard HA shape, one place to configure, ready
   for the real controller. More work and it touches start-up of every install, which is why the import and the
   entity-id preservation are explicit requirements below.

Where the pattern lives: in the integration (chosen) versus in the card. Chosen because lights are also driven by
voice and services, so the card cannot be the authority.

## Design

### Pattern catalog (`logic/patterns.py`, new, pure)

A pattern is `{id, effect, rgb, rgb2?}`. Effects: `solid`, `glow` (solid on hardware; the card adds the soft glow
the selected drawer has today), `blink`, `flash` (fast blink), `alternate` (rgb/rgb2), `breathe`. Initial catalog
(ids are stable, labels come from translations):

| id | effect | colours |
|---|---|---|
| `blue_blink` | blink | blue (0,0,255) |
| `blue_orange_alternate` | alternate | blue / orange (255,120,0) |
| `green_solid` | solid | green (0,255,0) |
| `orange_solid` | solid | orange |
| `magenta_solid` | solid | magenta (255,0,255) |
| `magenta_breathe` | breathe | magenta |
| `magenta_flash` | flash | magenta |
| `cyan_glow` | glow | cyan (0,200,255) |
| `green_flash` | flash | green |
| `orange_flash` | flash | orange |

Defaults (must equal today's `COLORS` and CSS):

| action | default pattern |
|---|---|
| searched (`buscado`) | `blue_blink` |
| searched, low (`buscado_bajo`) | `blue_orange_alternate` |
| found (`encontrado`) | `green_solid` |
| confirm ok (`confirmar_ok`) | `green_solid` |
| confirm low (`confirmar_bajo`) | `orange_solid` |
| identify (`identificar`) | `magenta_solid` |
| store here (`guardar`) | `magenta_breathe` |
| selected (`seleccionado`) | `cyan_glow` |

`reposo` and `abierto` are not in the table and keep their fixed values. The names `buscado`, `guardar`, ... stay
the internal mode names and the values of `modo` in the sensor; only what they resolve to becomes configurable.

### Settings (`logic/settings.py`, new, pure)

A frozen dataclass `Settings` with: the action-to-pattern map, `search_seconds` (30), `found_seconds` (2),
`flash_seconds` (1), `identify_seconds` (3), `select_seconds` (30), `store_seconds` (30, today a default argument of
`store_here`), `max_lit` (10, today `search.MAX_LIT`), plus validation (unknown pattern id, non-positive or absurd
durations, `max_lit` within 1..31). `Settings.default()` is the table above. `Settings.from_options(dict)` fills
every missing key with its default, so older entries and partial options never fail. The simulator takes a
`Settings` and resolves a mode to a pattern through it; `COLORS` becomes the fixed part (`reposo`, `abierto`) only.
`MAX_LIT` is read from the settings wherever it is used (`search.py`, `voice.py`, `service.py`).

### Config entry (`config_flow.py`, new; changes in `__init__.py`, `sensor.py`, `manifest.json`)

- `manifest.json`: `"config_flow": true`; `integration_type` stays `service`; `iot_class` unchanged; version 0.4.0.
- Single entry, unique id `cajonera`.
- **User step:** InvenTree URL and token. The connection is checked with a cheap authenticated call of the existing
  `InvenTreeClient` before the entry is created; errors shown: cannot connect, invalid token.
- **Import step:** receives the YAML (`inventree_url`, `inventree_token`, `simulated_drawers`). `async_setup` triggers
  it when a `cajonera:` block exists and no entry exists. The import does not validate the connection (InvenTree may
  be down at start-up; the existing code already tolerates that) and stores the drawers in the entry data. After a
  successful import the YAML is ignored and a repair issue tells the user it can be deleted. If an entry already
  exists, the YAML is ignored and the same issue is shown.
- **Entry data:** `inventree_url`, `inventree_token`, `simulated_drawers` (list of the same dicts the YAML takes,
  validated with the existing `DRAWER_SCHEMA`).
- **Options flow** (menu): *Lights* (one dropdown per action, from the catalog), *Timings and limits* (the numbers
  above), *Simulated drawers* (an object/YAML selector holding the list; kept because the drawers are the simulator,
  to be removed with it), *Connection* via the standard reconfigure flow (URL and token).
- Saving options reloads the entry (update listener). Losing the lit state of the drawers on a reload is accepted.
- **Setup/unload:** `async_setup_entry` builds the client, simulator (with `Settings`) and `Cajonera`, stores it in
  `entry.runtime_data`, forwards the `sensor` platform, starts the background sync and the 5-minute refresh, and
  registers the photo view. Services, the static card path and the card JS are registered once in `async_setup` (not
  per entry); service handlers look up the loaded entry and raise a clear error when it is not loaded.
- **Entity ids preserved:** the two sensors keep their `unique_id`s and names so the registry entries created by the
  YAML platform are adopted by the entry; this must be verified (see risks).

### Sensor and card

- Map sensor, per drawer: keep `modo`, `rgb`; add `efecto` (effect name) and `rgb2` (second colour or `null`).
- `cajonera-views.js`: the lamp is drawn from `efecto`/`rgb`/`rgb2`, with the keyframes keyed on the effect instead
  of on `.cell.<modo>`. With default settings the rendering is identical to today's (blink 1 s steps, alternate
  blue/orange, breathe 2.5 s, selected glow, solid for the rest).
- Card config: `title` (exists) and `debounce_ms` (replaces the `debounceMs` constant as default 300). A visual
  editor (`getConfigElement` with a small `ha-form`, plus `getStubConfig`) edits both. Existing YAML card configs
  keep working untouched.

### Documentation

README: replace the YAML configuration section with the config flow, describe the import and the repair notice, add
a "Lights and settings" section with the catalog and the action table, and the new sensor attributes. Update the
`services.yaml`/translations descriptions that name colours ("lights in magenta", "in cyan") to say "the configured
pattern".

### Tests

- `tests/test_patterns.py`, `tests/test_settings.py` (pure): catalog is valid and avoids the reserved colours;
  defaults equal today's colours and durations; unknown ids and bad numbers are rejected; partial options fill from
  defaults.
- `tests/test_simulator.py`: a custom `Settings` changes the mode-to-pattern resolution and the timings; defaults
  leave every existing assertion unchanged.
- `tests/test_service.py`: `max_lit` from settings caps the lit drawers.
- Frontend (`tests/frontend/*.test.mjs`): effect-to-CSS mapping and the card config defaults.
- Config flow, import and entity-id adoption need Home Assistant; if `pytest-homeassistant-custom-component` is not
  already a dev dependency, adding it is a decision left to the builder (see below). Nothing here touches hardware.

## Left to the builder

- Exact wording of the translations and the flow screens; the order of fields.
- The cheapest authenticated InvenTree call for the connection check.
- Whether `glow` and `solid` need different keyframes or just a class.
- How to adopt the existing registry entries if the straightforward route does not (see risks).
- Whether to add the HA test harness as a dev dependency or to keep the flow code thin enough to test with fakes.

## Risks

- **Entity adoption.** Entities created by `async_load_platform` have no config entry. Moving them under an entry
  with the same `unique_id` should update `config_entry_id`, but it must be proven, or the entity ids / dashboards
  could change.
- **Import timing.** The YAML is read in `async_setup`; the import must be idempotent across restarts and must never
  block start-up when InvenTree is unreachable.
- **Reload on options save** drops the in-progress light state; acceptable, documented.
- **Real controller later:** the pattern fields (`effect`, `rgb`, `rgb2`) are meant to map onto `SET_LED`
  ("alternate two colours", "N flashes and return"); the exact mapping is not defined here because the firmware does
  not exist.
