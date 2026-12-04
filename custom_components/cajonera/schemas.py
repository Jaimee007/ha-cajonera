"""Validation shared by the YAML import and the options flow (needs voluptuous, so it lives outside `logic/`)."""

from __future__ import annotations

import voluptuous as vol

from .logic.drawer_config import duplicate_addresses

DRAWER_SCHEMA = vol.Schema(
    {
        vol.Required("address"): vol.All(vol.Coerce(int), vol.Range(min=0, max=31)),
        vol.Optional("x"): vol.Any(None, vol.Coerce(int)),
        vol.Optional("y"): vol.Any(None, vol.Coerce(int)),
        vol.Optional("width", default=1): vol.All(vol.Coerce(int), vol.Range(min=1, max=2)),
        vol.Optional("height", default=1): vol.All(vol.Coerce(int), vol.Range(min=1, max=2)),
        vol.Optional("error"): vol.In(["duplicada", "fuera_reticula", "pareja"]),
    }
)


def unique_addresses(drawers: list[dict]) -> list[dict]:
    dupes = duplicate_addresses(drawers)
    if dupes:
        raise vol.Invalid(f"simulated_drawers: repeated address {dupes}")
    return drawers


DRAWERS_SCHEMA = vol.All([DRAWER_SCHEMA], unique_addresses)
