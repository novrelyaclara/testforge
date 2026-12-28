"""Stock tracking."""

from __future__ import annotations


class OutOfStock(Exception):
    """Raised when more units are requested than are available."""


class Inventory:
    """Units on hand, by product code."""

    def __init__(self, reorder_level: int = 5) -> None:
        self.reorder_level = reorder_level
        self._stock: dict[str, int] = {}

    def add(self, sku: str, quantity: int) -> int:
        """Add units and return the new level."""
        if quantity <= 0:
            raise ValueError("quantity must be positive")
        self._stock[sku] = self._stock.get(sku, 0) + quantity
        return self._stock[sku]

    def remove(self, sku: str, quantity: int) -> int:
        """Remove units and return what is left."""
        available = self._stock.get(sku, 0)
        if quantity > available:
            raise OutOfStock(f"{sku}: wanted {quantity}, have {available}")
        self._stock[sku] = available - quantity
        return self._stock[sku]

    def needs_reorder(self, sku: str) -> bool:
        """True for known products at or below the reorder level."""
        return sku in self._stock and self._stock[sku] <= self.reorder_level
