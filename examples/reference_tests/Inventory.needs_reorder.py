from shopkit.inventory import Inventory


def stocked(quantity):
    inventory = Inventory(reorder_level=5)
    inventory.add("ABC-1234", quantity)
    return inventory


def test_at_reorder_level():
    assert stocked(5).needs_reorder("ABC-1234") is True


def test_above_reorder_level():
    assert stocked(6).needs_reorder("ABC-1234") is False


def test_unknown_product():
    assert stocked(1).needs_reorder("XYZ-0000") is False
