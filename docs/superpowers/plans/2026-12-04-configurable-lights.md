# Configurable Lights and Settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the integration to a config entry with a Home Assistant options screen where each light action picks a predefined pattern and the timings and limits are editable, with the card drawing what the integration reports.

**Architecture:** Two new pure modules (`logic/patterns.py`, `logic/settings.py`) own the catalog and the settings; the simulator resolves every mode to a pattern through `Settings`, and the map sensor publishes `efecto`/`rgb`/`rgb2`. HA glue (`__init__.py`, `config_flow.py`) becomes entry-based with a YAML import. The card renders the effect and gets a small visual editor.

**Tech Stack:** Python 3.13, Home Assistant custom integration, pytest + pytest-asyncio, vanilla JS web component, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-04-configurable-lights-design.md`

## Global Constraints

- Code, comments, docs, test names and commit messages in English; UI strings follow the existing `translations/es.json` / `en.json` split.
- **Do not run `git commit` or `git push`.** No task below commits; leave every change uncommitted and report that it is ready.
- `logic/` stays free of any `homeassistant` import; HA glue stays in `__init__.py`, `config_flow.py`, `sensor.py`.
- Defaults must reproduce today's look exactly: buscado blue blink; buscado_bajo blue/orange alternate; encontrado and confirmar_ok green solid; confirmar_bajo orange solid (255,120,0); identificar and guardar magenta (255,0,255), guardar breathing; seleccionado cyan (0,200,255) glow. Timings 30/2/1/3/30 s, store 30 s, `max_lit` 10.
- `reposo` (off) and `abierto` (white) are fixed and not configurable; the internal mode names are unchanged and stay the values of `modo`.
- Keep `sensor.cajonera_mapa` and `sensor.cajonera_existencias_bajas` entity ids (`unique_id` `cajonera_mapa`, `cajonera_existencias_bajas`).
- Service names and fields do not change. The 3.5 s service deadline is not configurable.
- Bump `manifest.json` version to `0.4.0`.
- Never run anything against hardware; the verification commands are `python -m pytest -q` and `node --test tests/frontend/*.test.mjs`. Baseline today: 810 passed.

## Review Focus

- Options saved by an older version, or with a pattern id the catalog no longer has: setup must fall back to the default for that value, never fail (Task 2).
- Reloading the entry while a search/selection timer is running: timers must be cancelled, not fire into a dead object (Task 3).
- `max_lit` lower than the number of matching drawers: only that many light, and the spoken phrase names the configured number (Task 3).
- A card talking to a sensor without `efecto`/`rgb2` (older integration, stale state): drawers draw as solid, never throw (Task 4).
- The YAML block present at every restart, with InvenTree unreachable, or with an entry already existing: no duplicate entry, no blocked start-up; a service called with no loaded entry gives a clear error (Task 6).

---

### Task 1: Pattern catalog

**Files:**
- Create: `custom_components/cajonera/logic/patterns.py`
- Test: `tests/test_patterns.py`

**Interfaces:**
- Produces:
  - `@dataclass(frozen=True) class Pattern: id: str; effect: str; rgb: tuple[int, int, int]; rgb2: tuple[int, int, int] | None = None`
  - `EFFECTS: tuple[str, ...] = ("solid", "glow", "blink", "flash", "alternate", "breathe")`
  - `CATALOG: dict[str, Pattern]` with the ten ids of the spec table, in that order
  - `FIXED: dict[str, Pattern]` with `reposo` (solid, (0,0,0)) and `abierto` (solid, (255,255,255))
  - `reserved_violation(pattern: Pattern) -> str | None`

- [ ] **Step 1: Write the failing tests** in `tests/test_patterns.py`: `test_catalog_ids_and_order` (the ten ids exactly as in the spec table); `test_every_effect_is_known`; `test_alternate_has_second_colour_and_others_do_not`; `test_catalog_has_no_reserved_violation` (`reserved_violation(p) is None` for all); `test_reserved_violation_flags_red_white_and_blinking_amber` (`Pattern("x","solid",(255,0,0))` red, `Pattern("x","flash",(255,255,255))` white, `Pattern("x","blink",(255,120,0))` amber blink each return a non-empty string; amber in `solid`, `flash` and `alternate` returns `None`); `test_fixed_patterns` (`FIXED["abierto"].rgb == (255,255,255)`, `FIXED["reposo"].rgb == (0,0,0)`).
- [ ] **Step 2: Run** `python -m pytest tests/test_patterns.py -q`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `logic/patterns.py`.** Colours are the spec table's. `reserved_violation` applies the rule written in the spec's Anti-goals: red (r>200, g<80, b<80) or white (all >200) in `rgb` or `rgb2` for any effect; hue 20°–50° (use `colorsys.rgb_to_hsv`) with effect `blink` only.
- [ ] **Step 4: Run** the same command. Expected: PASS.

---

### Task 2: Settings

**Files:**
- Create: `custom_components/cajonera/logic/settings.py`
- Test: `tests/test_settings.py`

**Interfaces:**
- Consumes: `CATALOG`, `FIXED`, `Pattern` from Task 1.
- Produces:
  - `ACTIONS: tuple[str, ...] = ("buscado", "buscado_bajo", "encontrado", "confirmar_ok", "confirmar_bajo", "identificar", "guardar", "seleccionado")`
  - `DEFAULT_PATTERNS: dict[str, str]` (action → catalog id, the defaults table)
  - `@dataclass(frozen=True) class Settings: patterns: Mapping[str, str]; search_seconds: float = 30; found_seconds: float = 2; flash_seconds: float = 1; identify_seconds: float = 3; select_seconds: float = 30; store_seconds: float = 30; max_lit: int = 10`
  - `Settings.default() -> Settings`
  - `Settings.from_options(options: Mapping | None) -> Settings` — lenient: never raises; any missing, unknown or out-of-range value becomes its default
  - `Settings.pattern_for(mode: str) -> Pattern` — `FIXED` for `reposo`/`abierto`, otherwise the configured catalog pattern
  - `validate_options(options: Mapping) -> dict[str, str]` — strict, for the flow: returns `{field: error_key}` (`unknown_pattern`, `out_of_range`), empty when valid
  - Stored options shape: `{"patterns": {action: id}, "search_seconds": ..., "found_seconds": ..., "flash_seconds": ..., "identify_seconds": ..., "select_seconds": ..., "store_seconds": ..., "max_lit": ...}`. Ranges: seconds 0.5–600, `max_lit` 1–31.

- [ ] **Step 1: Write the failing tests:** `test_default_matches_todays_look` (for each mode, `pattern_for(mode)` has the colour and effect from Global Constraints; `search_seconds == 30` etc.); `test_from_options_none_and_empty_give_defaults`; `test_partial_options_fill_from_defaults` (only `{"search_seconds": 10}` keeps every pattern default); `test_unknown_pattern_id_falls_back_to_default_for_that_action_only`; `test_out_of_range_numbers_fall_back` (0, -1, 10_000, `"abc"`, 32 for `max_lit`); `test_reposo_and_abierto_cannot_be_overridden` (an options `patterns` entry for `abierto` is ignored); `test_validate_options_reports_each_bad_field` and `test_validate_options_accepts_defaults`.
- [ ] **Step 2: Run** `python -m pytest tests/test_settings.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement `logic/settings.py`** per the interfaces.
- [ ] **Step 4: Run** the same command. Expected: PASS.

---

### Task 3: Simulator resolves patterns and timings from Settings; `max_lit` threaded

**Files:**
- Modify: `custom_components/cajonera/logic/simulator.py`, `logic/search.py`, `logic/voice.py`, `logic/service.py`
- Test: `tests/test_simulator.py`, `tests/test_service.py`, `tests/test_search.py`, `tests/test_voice.py`

**Interfaces:**
- Consumes: `Settings`, `Pattern` (Tasks 1–2).
- Produces:
  - `DrawerSimulator.__init__(self, drawers, search_seconds=None, found_seconds=None, flash_seconds=None, identify_seconds=None, select_seconds=None, settings: Settings | None = None)` — an explicit seconds argument wins, else the settings value, else the default. Existing tests keep passing unchanged.
  - `DrawerSimulator.settings: Settings` (read-only property)
  - `DrawerSimulator.store_here(address, seconds=None)` — `None` means `settings.store_seconds`
  - `DrawerSimulator.close() -> None` — cancels every timer (search, store, select, every overlay) and does not notify
  - `DrawerState` gains `effect: str = "solid"` and `rgb2: tuple[int,int,int] | None = None` after `open`; `rgb` stays the pattern's primary colour. `COLORS` is removed in favour of `settings.pattern_for`.
  - `search.search(api, text, locations, max_lit: int = MAX_LIT)` and `search.search_parts_result(api, parts, locations, outside=None, max_lit: int = MAX_LIT)`; the voice functions that cap with `MAX_LIT` take a `max_lit` argument with the same default; `Cajonera` passes `self.simulator.settings.max_lit` at every call site (`service.py` lines near 193, 322, 488).

- [ ] **Step 1: Write the failing tests.** Simulator: `test_default_states_carry_effect_and_rgb2` (a search gives `("blink", (0,0,255), None)`, a low search `("alternate", (0,0,255), (255,120,0))`); `test_custom_settings_change_the_pattern` (`Settings.from_options({"patterns": {"buscado": "green_flash"}})` → `effect == "flash"`, rgb green); `test_settings_timings_are_used` (`search_seconds` 0.05 via settings ends the search); `test_close_cancels_every_timer` (start a search, a selection and an overlay, `close()`, wait longer than the timers, assert no state changed and no listener was called). Search/voice: `test_search_caps_at_max_lit_and_says_so` (`max_lit=2` with 3 drawers: two addresses, phrase says "enciendo los 2 primeros"). Service: `test_iluminar_busqueda_uses_configured_max_lit`.
- [ ] **Step 2: Run** `python -m pytest tests/test_simulator.py tests/test_search.py tests/test_voice.py tests/test_service.py -q`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the interfaces above. Keep `search.MAX_LIT` as the default value.
- [ ] **Step 4: Run** `python -m pytest -q`. Expected: all pass (810 + new).

---

### Task 4: Map attributes and lamp rendering by effect

**Files:**
- Create: `custom_components/cajonera/logic/mapview.py`
- Modify: `custom_components/cajonera/sensor.py`, `frontend/cajonera-layout.js`, `frontend/cajonera-views.js`
- Test: `tests/test_mapview.py`, `tests/frontend/cajonera-layout.test.mjs`

**Interfaces:**
- Consumes: `DrawerState` (Task 3).
- Produces:
  - Python `map_attributes(states: list[DrawerState], low_addresses: set[int]) -> list[dict]`: the per-drawer dicts `MapSensor` builds today plus `"efecto": state.effect` and `"rgb2": list(state.rgb2) | None`. `MapSensor.extra_state_attributes` returns `{"cajones": map_attributes(...)}`.
  - JS `gridCells` cells gain `efecto` (default `"solid"`) and `rgb2` (default `null`).
  - JS `lampSpec(cell) -> { cls: string, style: string }` exported from `cajonera-layout.js`: `cls` is `fx-<efecto>` for a known effect (`solid`, `glow`, `blink`, `flash`, `alternate`, `breathe`), else `fx-solid`; `style` sets `--c1` (and `--c2` for `alternate`) and the background; returns `null` when `rgb` is all zero.

- [ ] **Step 1: Write the failing tests.** Python: `test_map_attributes_keeps_existing_fields_and_adds_effect` (existing keys `direccion, nombre, x, y, ancho, alto, modo, rgb, abierto, bajo, error` unchanged; `efecto`, `rgb2` added), `test_error_drawer_has_no_name`. JS: `lampSpec` for each effect, `lampSpec` with a cell lacking `efecto` → `fx-solid`, unknown effect → `fx-solid`, all-zero rgb → `null`, `gridCells` defaults.
- [ ] **Step 2: Run** `python -m pytest tests/test_mapview.py -q` and `node --test tests/frontend/cajonera-layout.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** `mapview.py` and the sensor change; implement `lampSpec` and the `gridCells` fields.
- [ ] **Step 4: Rewrite the lamp CSS and `_gridHtml` in `cajonera-views.js`.** Replace the `.cell.buscado .lamp …` mode rules with effect rules that reproduce today's animations: `fx-blink` 1 s `steps(2, start)`; `fx-flash` same keyframes at 0.4 s; `fx-alternate` 1 s between `--c1` and `--c2`; `fx-breathe` 2.5 s ease-in-out; `fx-glow` opacity .8 with the white inset glow; `fx-solid` nothing. Keep the `modo` class on `.cell` (the `bajo`/`selected` rules use other classes). Render the lamp from `lampSpec`.
- [ ] **Step 5: Run** `python -m pytest -q` and `node --test tests/frontend/*.test.mjs`. Expected: all pass.

---

### Task 5: Card config and visual editor

**Files:**
- Create: `custom_components/cajonera/frontend/cajonera-editor.js` (leaf module, no imports)
- Modify: `frontend/cajonera-layout.js`, `frontend/cajonera-card.js`, `tests/test_frontend_versioning.py`
- Test: `tests/frontend/cajonera-layout.test.mjs`, `tests/test_frontend_versioning.py`

**Interfaces:**
- Produces:
  - JS `resolveCardConfig(config) -> { title: string, debounceMs: number }` in `cajonera-layout.js`: `title` default `"Cajonera"`; `debounce_ms` accepted when a finite number in 0–2000, else `debounceMs` (300).
  - `cajonera-editor.js` default-exports nothing; it registers `cajonera-card-editor` (`setConfig`, `hass` setter, fires `config-changed`) with an `ha-form` of two fields: `title` (text) and `debounce_ms` (number, 0–2000).
  - Card: `static getConfigElement()` (async-imports the editor with the entry's `?v=` query) and `static getStubConfig()` returning `{}`; `_suggest` debounce uses `resolveCardConfig(this._config).debounceMs`; the header uses `.title`.

- [ ] **Step 1: Write the failing tests:** `resolveCardConfig` — `{}` gives defaults; `{title:"X", debounce_ms:500}`; `debounce_ms: -1`, `5000`, `"x"`, `NaN` fall back to 300; `null` config. Versioning: extend `test_entry_and_views_have_no_static_relative_imports` to include `cajonera-editor.js`, `test_layout_and_images_stay_leaf_modules` to include it, and add `test_card_imports_the_editor_with_the_entry_version` (`await import(\`./cajonera-editor.js${V}\`)` in the card).
- [ ] **Step 2: Run** `node --test tests/frontend/*.test.mjs` and `python -m pytest tests/test_frontend_versioning.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** `resolveCardConfig`, the editor, and the card changes. Existing card configs (`type: custom:cajonera-card`, optional `title`) must behave as before.
- [ ] **Step 4: Run** the same commands. Expected: PASS.

---

### Task 6: Config entry, YAML import, options flow, setup and unload

**Files:**
- Create: `custom_components/cajonera/config_flow.py`
- Modify: `custom_components/cajonera/__init__.py`, `sensor.py`, `manifest.json`, `translations/en.json`, `translations/es.json`, `strings`-equivalents as needed
- Test: `tests/test_settings.py` (already covers option validation); flow tests per the harness decision below

**Interfaces:**
- Consumes: `Settings`, `validate_options` (Task 2), `DrawerSimulator(settings=...)`, `close()` (Task 3), `map_attributes` (Task 4), `DRAWER_SCHEMA`, `InvenTreeClient`.
- Produces:
  - `manifest.json`: `"config_flow": true`, version `0.4.0`.
  - `CajoneraConfigFlow` (domain `cajonera`, single entry, unique id `cajonera`) with steps `user` (URL + token, checked with a cheap authenticated call of `InvenTreeClient`; errors `cannot_connect`, `invalid_auth`), `import` (stores YAML as entry data without validating the connection; aborts `already_configured` when an entry exists), `reconfigure` (URL + token).
  - Entry data: `inventree_url`, `inventree_token`, `simulated_drawers` (list validated with `DRAWER_SCHEMA`).
  - `CajoneraOptionsFlow` with a menu: `lights` (one dropdown per action, options from `CATALOG`), `timings` (the numbers), `drawers` (an object selector holding `simulated_drawers`, validated with `DRAWER_SCHEMA` and the unique-address check). Saved options use the Task 2 shape and are checked with `validate_options` before saving.
  - `async_setup(hass, config)`: registers every service, the static card path, the card JS and the photo view once; if a `cajonera:` YAML block exists, starts the import flow and creates a repair issue saying the YAML can be deleted. `async_setup_entry` builds client, simulator (`Settings.from_options(entry.options)`), `Cajonera`, `PartPhotos`, stores them in `entry.runtime_data`, forwards `sensor`, starts the background sync and the 5-minute refresh, and registers an update listener that reloads the entry. `async_unload_entry` unloads `sensor`, cancels the refresh, and calls `simulator.close()`. Service handlers resolve the loaded entry and raise `HomeAssistantError` with a clear message when none is loaded.

- [ ] **Step 1: Decide the HA test harness.** Try `pip install pytest-homeassistant-custom-component` in a throwaway venv on this Python. If it installs, add it to `requirements-dev.txt` and write the flow tests with it; if not, keep the flow code thin (all decisions live in `Settings`/`validate_options`) and cover it with the manual check in Step 6. Record which was chosen in the final report.
- [ ] **Step 2: Write the failing tests that need no HA** (if the harness is unavailable, only these): `tests/test_frontend_versioning.py::test_manifest_version_is_what_the_entry_url_gets` must still pass after the refactor (the `__init__.py` strings it asserts stay). With the harness, also: `test_user_step_creates_entry`, `test_user_step_reports_cannot_connect_and_invalid_auth`, `test_import_creates_entry_once_and_aborts_the_second_time`, `test_import_does_not_need_inventree_to_be_reachable`, `test_options_flow_saves_patterns_and_reloads`, `test_options_flow_rejects_unknown_pattern`, `test_unload_cancels_simulator_timers`, `test_service_without_loaded_entry_raises`, `test_sensors_keep_their_unique_ids`.
- [ ] **Step 3: Run** the tests. Expected: FAIL.
- [ ] **Step 4: Implement** the interfaces. The simulator-drawer `_unique_addresses` check moves into a shared helper used by the YAML schema and the options step. Photo view and static path cannot be unregistered, so they are registered once in `async_setup`; the view looks the current `PartPhotos` up from the loaded entry on each request.
- [ ] **Step 5: Translations.** Add the config-flow, options-flow, error and repair-issue strings to both `en.json` and `es.json`; pattern labels live under a `selector` entry keyed by catalog id. Update the service descriptions that name colours ("Lights in magenta", "in cyan") to say "the configured pattern".
- [ ] **Step 6: Verify.** `python -m pytest -q` passes. Without a Home Assistant at hand, state plainly that the flow and entity adoption were not exercised, and give the manual check: install 0.4.0 over a YAML install, restart, confirm one "Cajonera" entry appears, both sensors keep their entity ids and history, the repair notice shows, and changing a pattern in Options changes the card's lamp.

---

### Task 7: Documentation and release

**Files:**
- Modify: `README.md`, `custom_components/cajonera/services.yaml`
- Test: none beyond the full suites

- [ ] **Step 1: README.** Replace the YAML "Configuration" section with the config-flow instructions, the YAML import and repair notice, the single-entry rule; add a "Lights and settings" section with the ten-pattern catalog, the action → default table, the timings and limits, the new sensor attributes (`efecto`, `rgb2`), and the card's `title`/`debounce_ms` options with the visual editor. Keep the services table.
- [ ] **Step 2: `services.yaml`** descriptions that name colours say "the configured pattern" (same wording as the translations in Task 6).
- [ ] **Step 3: Verify.** `python -m pytest -q` and `node --test tests/frontend/*.test.mjs` both pass; `manifest.json` version is `0.4.0`. Report that all changes are uncommitted.
