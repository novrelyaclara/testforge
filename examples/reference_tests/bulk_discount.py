import pytest

from shopkit.pricing import bulk_discount


@pytest.mark.parametrize(
    ("quantity", "expected"),
    [(0, 0.0), (9, 18.0), (10, 18.0), (49, 88.2), (50, 80.0), (60, 96.0)],
)
def test_discount_tiers(quantity, expected):
    assert bulk_discount(quantity, 2.0) == pytest.approx(expected)


def test_negative_quantity_is_rejected():
    with pytest.raises(ValueError):
        bulk_discount(-1, 2.0)
