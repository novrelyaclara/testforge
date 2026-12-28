"""Collect everything a model needs to write tests for one function."""

from __future__ import annotations

import argparse
import ast
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tf_ast import find_function, module_name, read_source, use_utf8_streams  # noqa: E402

MAX_HELPER_LINES = 160
MAX_LIMITS = 10
ORDERED = (ast.Lt, ast.LtE, ast.Gt, ast.GtE)


def segment(lines: list[str], node: ast.AST) -> str:
    start = min([node.lineno, *(d.lineno for d in getattr(node, "decorator_list", []))])
    return "\n".join(lines[start - 1 : node.end_lineno])


def names_used(node: ast.AST) -> set[str]:
    return {n.id for n in ast.walk(node) if isinstance(n, ast.Name)}


def bound_names(node: ast.stmt) -> set[str]:
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
        return {node.name}
    if isinstance(node, ast.Assign):
        return {n.id for t in node.targets for n in ast.walk(t) if isinstance(n, ast.Name)}
    if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
        return {node.target.id}
    return set()


def number(node: ast.expr, constants: dict[str, ast.expr]) -> int | float | None:
    """The value of a numeric literal, or of a module constant that holds one."""
    if isinstance(node, ast.Name) and node.id in constants:
        node = constants[node.id]
    try:
        value = ast.literal_eval(node)
    except (ValueError, TypeError):
        return None
    return value if type(value) in (int, float) else None


def find_limits(function: ast.AST, tree: ast.Module) -> list[str]:
    """Boundary value analysis: which inputs sit on either side of each comparison."""
    constants = {
        name: node.value for node in tree.body
        if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value for name in bound_names(node)
    }
    limits: list[str] = []
    for node in ast.walk(function):
        if not isinstance(node, ast.Compare):
            continue
        left = node.left
        for op, right in zip(node.ops, node.comparators):
            values = number(left, constants), number(right, constants)
            subject, limit = (right, values[0]) if values[0] is not None else (left, values[1])
            code = ast.unparse(ast.Compare(left, [op], [right]))
            text = None
            if limit is not None and isinstance(op, (*ORDERED, ast.Eq, ast.NotEq)):
                step = 1 if isinstance(limit, int) else 0.01
                points = ", ".join(str(round(limit + d, 6)) for d in (-step, 0, step))
                text = f"`{code}`: make `{ast.unparse(subject)}` equal to each of {points}"
            elif isinstance(op, ORDERED):
                text = (f"`{code}`: one test where `{ast.unparse(left)}` is exactly equal to `{ast.unparse(right)}`, "
                        "one just below and one just above")
            if text and text not in limits:
                limits.append(text)
            left = right
    return limits[:MAX_LIMITS]


def extract(root: str, path: str, qualname: str) -> dict:
    source = read_source(path)
    lines = source.splitlines()
    tree = ast.parse(source, filename=path)
    info = find_function(tree, qualname)
    module = module_name(root, path)
    top_name = qualname.split(".")[0].split("#")[0]

    # For a method, the whole class matters: constructor, fields, sibling methods.
    owner = next((n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == top_name), None)
    subject: ast.AST = owner if info.class_name and owner else info.node

    imports = [segment(lines, n) for n in tree.body if isinstance(n, (ast.Import, ast.ImportFrom))]

    # Follow references to other definitions in the module, nearest first.
    definitions = {name: n for n in tree.body for name in bound_names(n)}
    chosen: list[ast.stmt] = []
    queue, visited, budget = sorted(names_used(subject)), {top_name}, MAX_HELPER_LINES
    while queue:
        name = queue.pop(0)
        node = definitions.get(name)
        if name in visited or node is None or node in chosen:
            continue
        visited.add(name)
        size = node.end_lineno - node.lineno + 1
        if size > budget:
            continue
        budget -= size
        chosen.append(node)
        queue.extend(sorted(names_used(node)))
    chosen.sort(key=lambda n: n.lineno)

    return {
        "module": module,
        "importStatement": f"from {module} import {top_name}",
        "qualname": qualname,
        "functionName": info.node.name,
        "className": info.class_name,
        "isAsync": isinstance(info.node, ast.AsyncFunctionDef),
        "decorators": [ast.unparse(d) for d in info.node.decorator_list],
        "targetSource": segment(lines, info.node),
        "classSource": segment(lines, owner) if info.class_name and owner else None,
        "imports": imports,
        "helpers": [segment(lines, n) for n in chosen],
        "limits": find_limits(info.node, tree),
        "hash": info.digest,
    }


def main() -> int:
    use_utf8_streams()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True)
    parser.add_argument("--file", required=True)
    parser.add_argument("--qualname", required=True)
    args = parser.parse_args()
    try:
        json.dump(extract(args.root, args.file, args.qualname), sys.stdout)
    except (OSError, SyntaxError, LookupError, UnicodeDecodeError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
