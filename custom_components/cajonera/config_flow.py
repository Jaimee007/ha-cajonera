"""Config flow (URL and token), YAML import and the options screen for lights, timings and simulated drawers.

Every decision (which patterns exist, which numbers are valid) lives in `logic/` and is tested without Home
Assistant; this module only turns it into screens. See docs/superpowers/specs/2026-12-04-configurable-lights-design.md.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigEntry, ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    ObjectSelector,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .const import CONF_DRAWERS, CONF_TOKEN, CONF_URL, DOMAIN
from .logic.inventree import InvenTreeClient, InvenTreeError, connection_problem
from .logic.patterns import CATALOG
from .logic.settings import ACTIONS, MAX_LIT_RANGE, SECONDS_RANGE, Settings, validate_options
from .schemas import DRAWERS_SCHEMA

TITLE = "Cajonera"
SECONDS_KEYS = ("search_seconds", "found_seconds", "flash_seconds", "identify_seconds", "select_seconds", "store_seconds")


def drawers_of(entry: ConfigEntry) -> list[dict]:
    """The simulated drawers: the options override what the entry was created with."""
    return list(entry.options.get(CONF_DRAWERS, entry.data.get(CONF_DRAWERS, [])))


async def _check(hass: HomeAssistant, url: str, token: str) -> str | None:
    """None when InvenTree answers and accepts the token, otherwise the error key to show."""
    try:
        await InvenTreeClient(async_get_clientsession(hass), url, token, timeout=5.0).check_connection()
    except InvenTreeError as err:
        return connection_problem(err)
    return None


def _connection_schema(url: str = "", token: str = "") -> vol.Schema:
    # Selectors, not `cv.url`/`cv.string`: a form's schema is serialized for the browser and a plain validator
    # function cannot be. The URL is validated in the step (see `_valid_url`).
    return vol.Schema(
        {
            vol.Required(CONF_URL, default=url): TextSelector(TextSelectorConfig(type=TextSelectorType.URL)),
            vol.Required(CONF_TOKEN, default=token): TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD)),
        }
    )


def _valid_url(url: str) -> bool:
    try:
        cv.url(url)
    except vol.Invalid:
        return False
    return True


class CajoneraConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> CajoneraOptionsFlow:
        return CajoneraOptionsFlow()

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        errors: dict[str, str] = {}
        if user_input is not None:
            error = (
                "invalid_url"
                if not _valid_url(user_input[CONF_URL])
                else await _check(self.hass, user_input[CONF_URL], user_input[CONF_TOKEN])
            )
            if error is None:
                return self.async_create_entry(title=TITLE, data={**user_input, CONF_DRAWERS: []})
            errors["base"] = error
        user_input = user_input or {}
        schema = _connection_schema(user_input.get(CONF_URL, ""), user_input.get(CONF_TOKEN, ""))
        return self.async_show_form(step_id="user", data_schema=schema, errors=errors)

    async def async_step_import(self, import_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The old configuration.yaml block. The connection is not checked: InvenTree may be down at start-up."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        data = {
            CONF_URL: import_data[CONF_URL],
            CONF_TOKEN: import_data[CONF_TOKEN],
            CONF_DRAWERS: list(import_data.get(CONF_DRAWERS, [])),
        }
        return self.async_create_entry(title=TITLE, data=data)

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            error = (
                "invalid_url"
                if not _valid_url(user_input[CONF_URL])
                else await _check(self.hass, user_input[CONF_URL], user_input[CONF_TOKEN])
            )
            if error is None:
                # The update listener reloads the entry: do not ask for a second reload here.
                return self.async_update_and_abort(entry, data_updates=user_input)
            errors["base"] = error
        current = user_input or entry.data
        schema = _connection_schema(current.get(CONF_URL, ""), current.get(CONF_TOKEN, ""))
        return self.async_show_form(step_id="reconfigure", data_schema=schema, errors=errors)


def _number(low: float, high: float, step: float, unit: str | None = None) -> NumberSelector:
    # `unit_of_measurement` must be a string when present: passing None makes the selector's own validation fail.
    extra = {"unit_of_measurement": unit} if unit else {}
    return NumberSelector(NumberSelectorConfig(min=low, max=high, step=step, mode=NumberSelectorMode.BOX, **extra))


class CajoneraOptionsFlow(OptionsFlow):
    """Lights, timings and the simulated drawers. Saving reloads the entry (see `async_setup_entry`)."""

    def _save(self, **changes: Any) -> ConfigFlowResult:
        return self.async_create_entry(title="", data={**self.config_entry.options, **changes})

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        return self.async_show_menu(step_id="init", menu_options=["lights", "timings", "drawers"])

    async def async_step_lights(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        current = Settings.from_options(self.config_entry.options)
        errors: dict[str, str] = {}
        if user_input is not None:
            errors = validate_options({"patterns": user_input})
            if not errors:
                return self._save(patterns={**current.patterns, **user_input})
        picker = SelectSelector(
            SelectSelectorConfig(options=list(CATALOG), translation_key="pattern", mode=SelectSelectorMode.DROPDOWN)
        )
        schema = vol.Schema({vol.Required(a, default=current.patterns[a]): picker for a in ACTIONS})
        return self.async_show_form(step_id="lights", data_schema=schema, errors=errors)

    async def async_step_timings(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        current = Settings.from_options(self.config_entry.options)
        errors: dict[str, str] = {}
        if user_input is not None:
            numbers = {k: user_input[k] for k in SECONDS_KEYS}
            numbers["max_lit"] = int(user_input["max_lit"])
            errors = validate_options(numbers)
            if not errors:
                return self._save(**numbers)
        seconds = _number(SECONDS_RANGE[0], SECONDS_RANGE[1], 0.5, "s")
        fields: dict[Any, Any] = {vol.Required(k, default=getattr(current, k)): seconds for k in SECONDS_KEYS}
        fields[vol.Required("max_lit", default=current.max_lit)] = _number(MAX_LIT_RANGE[0], MAX_LIT_RANGE[1], 1)
        return self.async_show_form(step_id="timings", data_schema=vol.Schema(fields), errors=errors)

    async def async_step_drawers(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            try:
                return self._save(**{CONF_DRAWERS: DRAWERS_SCHEMA(user_input[CONF_DRAWERS])})
            except vol.Invalid:
                errors[CONF_DRAWERS] = "invalid_drawers"
        current = user_input[CONF_DRAWERS] if user_input else drawers_of(self.config_entry)
        schema = vol.Schema({vol.Required(CONF_DRAWERS, default=current): ObjectSelector()})
        return self.async_show_form(step_id="drawers", data_schema=schema, errors=errors)
