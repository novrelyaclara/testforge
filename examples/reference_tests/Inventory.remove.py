import pytest

from shopkit.inventory import Inventory, OutOfStock


def test_remove_returns_what_is_left():
    inventory = Inventory()
    inventory.add("ABC-1234", 5)
    assert inventory.remove("ABC-1234", 2) == 3


def test_remove_can_empty_the_stock():
    inventory = Inventory()
    inventory.add("ABC-1234", 5)
    assert inventory.remove("ABC-1234", 5) == 0


def test_remove_more_than_available_fails():
    inventory = Inventory()
    inventory.add("ABC-1234", 5)
    with pytest.raises(OutOfStock):
        inventory.remove("ABC-1234", 6)


def test_remove_unknown_product_fails():
    with pytest.raises(OutOfStock):
        Inventory().remove("XYZ-0000", 1)
