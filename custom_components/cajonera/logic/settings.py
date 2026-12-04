"""What the user can configure about the cabinet's lights, free of Home Assistant.

`Settings.from_options` is lenient on purpose: options saved by an older version, or edited by hand, must never
stop the integration from starting, so anything missing or invalid becomes its default. `validate_options` is the
strict counterpart the options flow uses to tell the user what is wrong.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field

from .patterns import CATALOG, FIXED, Pattern

# The modes whose light can be chosen. `reposo` (off) and `abierto` (open drawer) are fixed.
ACTIONS = (
    "buscado", "buscado_bajo", "encontrado", "confirmar_ok", "confirmar_bajo", "identificar", "guardar", "seleccionado",
)
DEFAULT_PATTERNS: dict[str, str] = {
    "buscado": "blue_blink",
    "buscado_bajo": "blue_orange_alternate",
    "encontrado": "green_solid",
    "confirmar_ok": "green_solid",
    "confirmar_bajo": "orange_solid",
    "identificar": "magenta_solid",
    "guardar": "magenta_breathe",
    "seleccionado": "cyan_glow",
}
DEFAULT_SECONDS = {
    "search_seconds": 30.0,
    "found_seconds": 2.0,
    "flash_seconds": 1.0,
    "identify_seconds": 3.0,
    "select_seconds": 30.0,
    "store_seconds": 30.0,
}
SECONDS_RANGE = (0.5, 600.0)
DEFAULT_MAX_LIT = 10
MAX_LIT_RANGE = (1, 31)


def _is_pattern_id(value) -> bool:
    return isinstance(value, str) and value in CATALOG


def _seconds(value) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return float(value) if SECONDS_RANGE[0] <= value <= SECONDS_RANGE[1] else None


def _max_lit(value) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value if MAX_LIT_RANGE[0] <= value <= MAX_LIT_RANGE[1] else None


@dataclass(frozen=True)
class Settings:
    patterns: Mapping[str, str] = field(default_factory=lambda: dict(DEFAULT_PATTERNS))
    search_seconds: float = DEFAULT_SECONDS["search_seconds"]
    found_seconds: float = DEFAULT_SECONDS["found_seconds"]
    flash_seconds: float = DEFAULT_SECONDS["flash_seconds"]
    identify_seconds: float = DEFAULT_SECONDS["identify_seconds"]
    select_seconds: float = DEFAULT_SECONDS["select_seconds"]
    store_seconds: float = DEFAULT_SECONDS["store_seconds"]
    max_lit: int = DEFAULT_MAX_LIT

    @classmethod
    def default(cls) -> Settings:
        return cls()

    @classmethod
    def from_options(cls, options: Mapping | None) -> Settings:
        """Build settings from stored options; every missing or invalid value becomes its default."""
        options = options if isinstance(options, Mapping) else {}
        chosen = options.get("patterns")
        chosen = chosen if isinstance(chosen, Mapping) else {}
        patterns = {
            action: chosen[action] if _is_pattern_id(chosen.get(action)) else default
            for action, default in DEFAULT_PATTERNS.items()
        }
        numbers = {}
        for key, default in DEFAULT_SECONDS.items():
            value = _seconds(options.get(key))
            numbers[key] = default if value is None else value
        lit = _max_lit(options.get("max_lit"))
        return cls(patterns=patterns, max_lit=DEFAULT_MAX_LIT if lit is None else lit, **numbers)

    def pattern_for(self, mode: str) -> Pattern:
        """The pattern a mode shows: fixed for off/open, otherwise the configured one."""
        if mode in FIXED:
            return FIXED[mode]
        return CATALOG[self.patterns.get(mode) or DEFAULT_PATTERNS[mode]]


def validate_options(options: Mapping) -> dict[str, str]:
    """Strict check for the options flow: `{field: error_key}`, empty when every given value is valid."""
    errors: dict[str, str] = {}
    chosen = options.get("patterns")
    for action, pattern_id in (chosen.items() if isinstance(chosen, Mapping) else ()):
        if action in ACTIONS and not _is_pattern_id(pattern_id):
            errors[action] = "unknown_pattern"
    for key in DEFAULT_SECONDS:
        if key in options and _seconds(options[key]) is None:
            errors[key] = "out_of_range"
    if "max_lit" in options and _max_lit(options["max_lit"]) is None:
        errors["max_lit"] = "out_of_range"
    return errors
