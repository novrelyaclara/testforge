"""Input checks."""

from __future__ import annotations


def clamp(value: float, low: float, high: float) -> float:
    """Limit ``value`` to the range from ``low`` to ``high``."""
    if value < low:
        return low
    if value > high:
        return high
    return value


def is_valid_sku(sku: str) -> bool:
    """Product codes look like ``ABC-1234``: three capitals, a dash, four digits."""
    if len(sku) != 8 or sku[3] != "-":
        return False
    letters, digits = sku[:3], sku[4:]
    return letters.isalpha() and letters.isupper() and digits.isdigit()
