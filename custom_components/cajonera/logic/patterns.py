"""The catalog of light patterns a drawer can show.

A pattern is an effect plus one or two colours. The catalog is fixed; settings (logic/settings.py) only choose
which pattern each action uses. `reposo` (off) and `abierto` (white, open drawer) are not in the catalog: the open
drawer has priority over every order (spec section 7.3) and cannot be configured.
"""

from __future__ import annotations

import colorsys
from dataclasses import dataclass

RGB = tuple[int, int, int]

EFFECTS = ("solid", "glow", "blink", "flash", "alternate", "breathe")

BLUE: RGB = (0, 0, 255)
GREEN: RGB = (0, 255, 0)
ORANGE: RGB = (255, 120, 0)
MAGENTA: RGB = (255, 0, 255)
CYAN: RGB = (0, 200, 255)


@dataclass(frozen=True)
class Pattern:
    id: str
    effect: str
    rgb: RGB
    rgb2: RGB | None = None  # only `alternate` uses a second colour


def _catalog(*patterns: Pattern) -> dict[str, Pattern]:
    return {p.id: p for p in patterns}


CATALOG: dict[str, Pattern] = _catalog(
    Pattern("blue_blink", "blink", BLUE),
    Pattern("blue_orange_alternate", "alternate", BLUE, ORANGE),
    Pattern("green_solid", "solid", GREEN),
    Pattern("orange_solid", "solid", ORANGE),
    Pattern("magenta_solid", "solid", MAGENTA),
    Pattern("magenta_breathe", "breathe", MAGENTA),
    Pattern("magenta_flash", "flash", MAGENTA),
    Pattern("cyan_glow", "glow", CYAN),
    Pattern("green_flash", "flash", GREEN),
    Pattern("orange_flash", "flash", ORANGE),
)

# Not configurable: off, and the open drawer (white beats any order).
FIXED: dict[str, Pattern] = _catalog(
    Pattern("reposo", "solid", (0, 0, 0)),
    Pattern("abierto", "solid", (255, 255, 255)),
)


def _is_red(rgb: RGB) -> bool:
    return rgb[0] > 200 and rgb[1] < 80 and rgb[2] < 80


def _is_white(rgb: RGB) -> bool:
    return all(c > 200 for c in rgb)


def _is_amber(rgb: RGB) -> bool:
    hue, sat, val = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
    return sat > 0.2 and val > 0.2 and 20 <= hue * 360 <= 50


def reserved_violation(pattern: Pattern) -> str | None:
    """Why a pattern clashes with the hardware's reserved signals, or None.

    Red means an assembly error, white an open drawer, and a slow amber blink a drawer without address
    (`01` section 4.1). Orange stays usable in other effects: the hardware tells it from amber by the pattern.
    """
    for rgb in (pattern.rgb, pattern.rgb2):
        if rgb is None:
            continue
        if _is_red(rgb):
            return "red is reserved for assembly errors"
        if _is_white(rgb):
            return "white is reserved for an open drawer"
    if pattern.effect == "blink" and _is_amber(pattern.rgb):
        return "a blinking amber means a drawer without address"
    return None
