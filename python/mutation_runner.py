"""Generate mutants of one function by transforming its AST.

  --file PATH --qualname NAME --out DIR [--limit N]

Each mutant is written to its own file in DIR. The original is only read.
Executing the mutants is the caller's job, so generation can't be confused
with evidence that a mutant was killed.
"""

from __future__ import annotations

import argparse
import ast
import copy
import json
import os
import sys
from dataclasses import dataclass
from typing import Callable, Iterator

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tf_ast import find_function, read_source, use_utf8_streams  # noqa: E402

COMPARISONS: dict[type, type] = {
    ast.Lt: ast.LtE, ast.LtE: ast.Lt, ast.Gt: ast.GtE, ast.GtE: ast.Gt,
    ast.Eq: ast.NotEq, ast.NotEq: ast.Eq,
}
ARITHMETIC: dict[type, type] = {
    ast.Add: ast.Sub, ast.Sub: ast.Add, ast.Mult: ast.Div, ast.Div: ast.Mult, ast.FloorDiv: ast.Mult,
}
SYMBOLS = {
    ast.Lt: "<", ast.LtE: "<=", ast.Gt: ">", ast.GtE: ">=", ast.Eq: "==", ast.NotEq: "!=",
    ast.And: "and", ast.Or: "or", ast.Add: "+", ast.Sub: "-", ast.Mult: "*", ast.Div: "/", ast.FloorDiv: "//",
}


@dataclass
class Mutation:
    """An in-place edit to one node, expressed so it can be applied and undone."""

    operator: str
    node: ast.AST          # node whose source span changes
    description: str
    apply: Callable[[], None]
    undo: Callable[[], None]


def _swap(holder: object, field: str, new: object) -> tuple[Callable[[], None], Callable[[], None]]:
    old = getattr(holder, field)
    return (lambda: setattr(holder, field, new)), (lambda: setattr(holder, field, old))


def _is_number(node: ast.AST) -> bool:
    return isinstance(node, ast.Constant) and type(node.value) in (int, float)


def _is_sequence_literal(node: ast.AST) -> bool:
    """Operands where '+' means concatenation: swapping it only yields a TypeError."""
    return isinstance(node, (ast.JoinedStr, ast.List, ast.Tuple, ast.ListComp)) or (
        isinstance(node, ast.Constant) and isinstance(node.value, (str, bytes))
    )


def _shorten(text: str) -> str:
    text = " ".join(text.split())
    return text if len(text) <= 40 else text[:39] + "…"


def _alternate_return(value: ast.expr) -> ast.expr:
    """A constant of a plausible type that differs from the original value."""
    if isinstance(value, ast.Constant):
        original = value.value
        if isinstance(original, bool):
            return ast.Constant(not original)
        if isinstance(original, (int, float)):
            return ast.Constant(original + 1)
        if isinstance(original, str):
            return ast.Constant("" if original else "mutated")
        if original is None:
            return ast.Constant(1)
    if isinstance(value, ast.UnaryOp) and isinstance(value.op, ast.USub) and _is_number(value.operand):
        return ast.Constant(value.operand.value)
    return ast.Constant(None)


def comparison_mutations(node: ast.AST) -> Iterator[Mutation]:
    if isinstance(node, ast.Compare):
        for index, op in enumerate(node.ops):
            new = COMPARISONS.get(type(op))
            if new:
                ops = [*node.ops]
                ops[index] = new()
                yield Mutation("comparison", node, f"{SYMBOLS[type(op)]} → {SYMBOLS[new]}", *_swap(node, "ops", ops))


def boolean_mutations(node: ast.AST) -> Iterator[Mutation]:
    if isinstance(node, ast.BoolOp):
        new = ast.Or if isinstance(node.op, ast.And) else ast.And
        yield Mutation("boolean", node, f"{SYMBOLS[type(node.op)]} → {SYMBOLS[new]}", *_swap(node, "op", new()))


def arithmetic_mutations(node: ast.AST) -> Iterator[Mutation]:
    if isinstance(node, ast.BinOp):
        operands = (node.left, node.right)
    elif isinstance(node, ast.AugAssign):
        operands = (node.value,)
    else:
        return
    new = ARITHMETIC.get(type(node.op))
    if new and not any(_is_sequence_literal(o) for o in operands):
        suffix = "=" if isinstance(node, ast.AugAssign) else ""
        yield Mutation("arithmetic", node, f"{SYMBOLS[type(node.op)]}{suffix} → {SYMBOLS[new]}{suffix}",
                       *_swap(node, "op", new()))


def return_mutations(node: ast.AST) -> Iterator[Mutation]:
    if isinstance(node, ast.Return) and node.value is not None:
        new = _alternate_return(node.value)
        yield Mutation("return", node, f"{_shorten(ast.unparse(node.value))} → {ast.unparse(new)}", *_swap(node, "value", new))


def boundary_mutations(node: ast.AST) -> Iterator[Mutation]:
    """Shift numeric limits by one: comparison operands, range() and slice bounds."""
    holders: list[ast.expr] = []
    if isinstance(node, ast.Compare):
        holders = [node.left, *node.comparators]
    elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "range":
        holders = list(node.args)
    elif isinstance(node, ast.Slice):
        holders = [part for part in (node.lower, node.upper) if part]
    for constant in holders:
        if _is_number(constant):
            new = constant.value + 1
            yield Mutation("boundary", constant, f"{constant.value} → {new}", *_swap(constant, "value", new))


OPERATORS = (comparison_mutations, boolean_mutations, arithmetic_mutations, return_mutations, boundary_mutations)


def _executable_nodes(function: ast.AST) -> Iterator[ast.AST]:
    """Walk a function body, skipping annotations, decorators and default values."""
    stack = list(reversed(function.body))
    while stack:
        node = stack.pop()
        yield node
        skipped = {"annotation", "returns", "decorator_list", "args"} if isinstance(
            node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.AnnAssign)) else set()
        children: list[ast.AST] = []
        for name, value in ast.iter_fields(node):
            if name in skipped:
                continue
            children += [v for v in (value if isinstance(value, list) else [value]) if isinstance(v, ast.AST)]
        stack.extend(reversed(children))


def _render(source: str, tree: ast.Module, node: ast.AST) -> str:
    """Turn the mutated tree back into source, keeping the author's layout.

    Only the changed node's span is replaced. If re-parsing that text doesn't
    give exactly the mutated tree (for example inside an f-string on older
    Pythons), the whole module is unparsed instead. The AST is always the truth.
    """
    expected = ast.dump(tree)
    data = source.encode("utf-8").split(b"\n")
    first, last = node.lineno - 1, node.end_lineno - 1
    text = ast.unparse(node).encode("utf-8")
    replaced = data[first][: node.col_offset] + text + data[last][node.end_col_offset :]
    candidate = b"\n".join([*data[:first], replaced, *data[last + 1 :]]).decode("utf-8")
    try:
        if ast.dump(ast.parse(candidate)) == expected:
            return candidate
    except (SyntaxError, ValueError):
        pass
    return ast.unparse(tree) + "\n"


def _spread(items: list, limit: int) -> list:
    """Pick evenly across the function instead of only its first lines."""
    if len(items) <= limit:
        return items
    return [items[i * len(items) // limit] for i in range(limit)]


def generate(path: str, qualname: str, out: str, limit: int) -> dict:
    source = read_source(path).replace("\r\n", "\n")
    tree = ast.parse(source, filename=path)
    function = find_function(tree, qualname).node
    lines = source.split("\n")
    seen = {ast.dump(tree)}
    found: list[dict] = []
    invalid: list[dict] = []
    for node in _executable_nodes(function):
        for operator in OPERATORS:
            for mutation in operator(node):
                target = mutation.node
                mutation.apply()
                try:
                    fingerprint = ast.dump(tree)
                    if fingerprint in seen:
                        continue
                    seen.add(fingerprint)
                    text = _render(source, tree, target)
                    mutated_line = ast.unparse(copy.deepcopy(target)).split("\n")[0]
                finally:
                    mutation.undo()
                new_lines = text.split("\n")
                same_layout = len(new_lines) == len(lines)
                record = {
                    "operator": mutation.operator,
                    "description": mutation.description,
                    "line": target.lineno,
                    "original": lines[target.lineno - 1].strip(),
                    "mutated": new_lines[target.lineno - 1].strip() if same_layout else mutated_line,
                    "source": text,
                }
                try:
                    compile(text, path, "exec")
                except (SyntaxError, ValueError) as error:
                    invalid.append({**record, "reason": f"does not compile: {error}"})
                    continue
                found.append(record)
    chosen = _spread(found, limit)
    os.makedirs(out, exist_ok=True)
    for index, record in enumerate(chosen, 1):
        record["id"] = index
        record["file"] = os.path.join(out, f"mutant_{index:03d}.py")
        with open(record["file"], "w", encoding="utf-8", newline="\n") as handle:
            handle.write(record.pop("source"))
    for record in invalid:
        record.pop("source")
    return {"mutants": chosen, "invalid": invalid, "generated": len(found), "notSelected": len(found) - len(chosen)}


def main() -> int:
    use_utf8_streams()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", required=True)
    parser.add_argument("--qualname", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--limit", type=int, default=40)
    args = parser.parse_args()
    try:
        json.dump(generate(args.file, args.qualname, args.out, args.limit), sys.stdout)
    except (OSError, SyntaxError, LookupError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
