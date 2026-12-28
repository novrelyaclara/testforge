"""The project's own tests. They leave most functions uncovered on purpose."""

import pytest

from shopkit.inventory import Inventory
from shopkit.pricing import subtotal


def test_subtotal_rounds_to_cents():
    assert subtotal([1.005, 2.5, 0.25]) == 3.75


def test_add_accumulates_stock():
    inventory = Inventory()
    inventory.add("ABC-1234", 3)
    assert inventory.add("ABC-1234", 4) == 7


def test_add_rejects_non_positive_quantity():
    with pytest.raises(ValueError):
        Inventory().add("ABC-1234", 0)
