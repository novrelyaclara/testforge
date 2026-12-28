import pytest

from shopkit.validation import is_valid_sku


def test_valid_code():
    assert is_valid_sku("ABC-1234") is True


@pytest.mark.parametrize(
    "sku",
    ["ABC-123", "ABC-12345", "ABC_1234", "abc-1234", "AB1-1234", "ABC-12X4", "ABC-X234"],
)
def test_invalid_codes(sku):
    assert is_valid_sku(sku) is False
