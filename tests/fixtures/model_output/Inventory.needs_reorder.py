import pytest
from shopkit.inventory import Inventory

@pytest.fixture
def inventory():
    return Inventory()

@pytest.mark.parametrize('sku, stock_level, expected', [
    ('A', 5, True),
    ('A', 4, False),
    ('A', 6, False),
    ('B', 0, False),
    ('C', 10, False),
    ('D', 3, False),
    ('D', 2, False),
    ('D', 4, True),
])
def test_needs_reorder(inventory, sku, stock_level, expected):
    inventory._stock[sku] = stock_level
    assert inventory.needs_reorder(sku) == expected
