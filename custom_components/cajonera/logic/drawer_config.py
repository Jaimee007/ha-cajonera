"""Checks on the simulated-drawer list, shared by the YAML schema and the options flow."""

from __future__ import annotations


def duplicate_addresses(drawers: list[dict]) -> list[int]:
    """Addresses that appear more than once, sorted. Each drawer is a dict with an `address` key."""
    seen = [d["address"] for d in drawers]
    return sorted({a for a in seen if seen.count(a) > 1})
