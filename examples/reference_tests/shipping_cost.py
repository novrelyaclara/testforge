from shopkit.pricing import shipping_cost

# Deliberately leaves a gap: nothing checks an order of exactly 50.00.


def test_large_standard_order_ships_free():
    assert shipping_cost(80.0, 2.0) == 0.0


def test_small_order_pays_base_and_weight():
    assert shipping_cost(20.0, 2.0) == 7.0


def test_express_is_never_free():
    assert shipping_cost(80.0, 2.0, express=True) == 17.0
