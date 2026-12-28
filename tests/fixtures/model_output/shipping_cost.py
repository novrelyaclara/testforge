import pytest
from shopkit.pricing import shipping_cost
FREE_SHIPPING_THRESHOLD = 50.0

def test_free_shipping_thresholds():
    assert shipping_cost(49.99, 1.0) == 4.0
    assert shipping_cost(50.0, 1.0) == 0.0
    assert shipping_cost(50.01, 1.0) == 0.0

def test_base_fee_weight_fee():
    assert shipping_cost(49.99, 1.0) == 4.0
    assert shipping_cost(50.0, 1.0) == 5.5
    assert shipping_cost(50.01, 1.0) == 5.5

def test_express_shipping():
    assert shipping_cost(49.99, 1.0, express=True) == 14.0
    assert shipping_cost(50.0, 1.0, express=True) == 16.0
    assert shipping_cost(50.01, 1.0, express=True) == 16.0

def test_weight_fee_per_kg():
    assert shipping_cost(49.99, 1.0) == 4.0
    assert shipping_cost(49.99, 2.0) == 5.5
    assert shipping_cost(49.99, 3.0) == 7.0

def test_rounding():
    assert shipping_cost(49.99, 1.0) == 4.0
    assert shipping_cost(50.0, 1.0) == 5.5
    assert shipping_cost(50.01, 1.0) == 5.5
