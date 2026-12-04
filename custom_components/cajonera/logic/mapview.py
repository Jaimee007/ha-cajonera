"""What the map sensor publishes for each drawer, free of Home Assistant so it can be tested."""

from __future__ import annotations

from .simulator import DrawerState


def map_attributes(states: list[DrawerState], low_addresses: set[int]) -> list[dict]:
    """One dict per drawer. `rgb`/`rgb2`/`efecto` are the pattern of its current mode (`rgb2` only alternates)."""
    return [
        {
            "direccion": s.drawer.address,
            "nombre": None if s.drawer.error else s.name,
            "x": s.drawer.x,
            "y": s.drawer.y,
            "ancho": s.drawer.width,
            "alto": s.drawer.height,
            "modo": s.mode,
            "rgb": list(s.rgb),
            "rgb2": list(s.rgb2) if s.rgb2 is not None else None,
            "efecto": s.effect,
            "abierto": s.open,
            "bajo": s.drawer.address in low_addresses,
            "error": s.drawer.error,
        }
        for s in states
    ]
