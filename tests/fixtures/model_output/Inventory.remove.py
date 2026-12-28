import pytest
from shopkit.inventory import Inventory
from shopkit.inventory import OutOfStock

@pytest.fixture
def inventory():
    return Inventory()

@pytest.mark.parametrize('sku, quantity, expected', [
    ('A', 5, 0),
    ('A', 4, 4),
    ('A', 6, 5),
    ('A', 10, 5),
    ('A', -1, ValueError),
])
def test_remove(inventory, sku, quantity, expected):
    if isinstance(expected, Exception):
        with pytest.raises(expected):
            inventory.remove(sku, quantity)
    else:
        assert inventory.remove(sku, quantity) == expected
