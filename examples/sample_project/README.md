# shopkit

A small library for trying TestForge. `tests/test_existing.py` covers only `subtotal` and `Inventory.add`, so the other functions show up as untested.

`clamp` is worth a look: changing `value < low` to `value <= low` gives a function that behaves identically, so no test can kill that mutant. It's a real example of a survivor that isn't a gap in the tests.
