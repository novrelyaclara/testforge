"""Prices, discounts and shipping."""

from __future__ import annotations

FREE_SHIPPING_THRESHOLD = 50.0


def subtotal(prices: list[float]) -> float:
    """Sum of item prices, rounded to cents."""
    return round(sum(prices), 2)


def bulk_discount(quantity: int, unit_price: float) -> float:
    """Total after bulk discount: 10% off from 10 units, 20% off from 50."""
    if quantity < 0:
        raise ValueError("quantity cannot be negative")
    total = quantity * unit_price
    if quantity >= 50:
        return round(total * 0.8, 2)
    if quantity >= 10:
        return round(total * 0.9, 2)
    return round(total, 2)


def shipping_cost(order_total: float, weight_kg: float, express: bool = False) -> float:
    """Free for large standard orders, otherwise a base fee plus a weight fee."""
    if order_total >= FREE_SHIPPING_THRESHOLD and not express:
        return 0.0
    cost = 4.0 + weight_kg * 1.5
    if express:
        cost += 10.0
    return round(cost, 2)
