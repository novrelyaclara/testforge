import pytest
from shopkit.validation import is_valid_sku


def test_len_sku_not_8():
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC1234')
    assert not is_valid_sku('ABC-12345')
    assert not is_valid_sku('ABC-123')


def test_sku_3_not_dash():
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC1234')
    assert not is_valid_sku('ABC-12345')
    assert not is_valid_sku('ABC-123')


def test_letters_is_alpha():
    assert is_valid_sku('ABC-1234')
    assert not is_valid_sku('abc-1234')
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC-1234')


def test_letters_is_upper():
    assert is_valid_sku('ABC-1234')
    assert not is_valid_sku('abc-1234')
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC-1234')


def test_digits_is_digit():
    assert is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC-1234')
    assert not is_valid_sku('ABC-1234')
