"""Shared AST helpers for TestForge's Python tools. Standard library only."""

from __future__ import annotations

import ast
import hashlib
import os
import sys
import tokenize
from dataclasses import dataclass
from typing import Iterator, Union

FunctionNode = Union[ast.FunctionDef, ast.AsyncFunctionDef]


@dataclass(frozen=True)
class FunctionInfo:
    """A module-level function or a method, addressed by a stable qualified name."""

    node: FunctionNode
    qualname: str
    class_name: str | None

    @property
    def start_line(self) -> int:
        """First line including decorators."""
        return min([self.node.lineno, *(d.lineno for d in self.node.decorator_list)])

    @property
    def end_line(self) -> int:
        return self.node.end_lineno or self.node.lineno

    @property
    def digest(self) -> str:
        """Hash of the function's structure. Moving or re-commenting it keeps the hash."""
        dump = ast.dump(self.node, include_attributes=False)
        return hashlib.sha256(dump.encode("utf-8")).hexdigest()[:16]


def use_utf8_streams() -> None:
    """Windows defaults to a legacy code page for pipes; the extension speaks UTF-8."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")


def read_source(path: str) -> str:
    """Read Python source honouring PEP 263 encoding declarations."""
    with tokenize.open(path) as handle:
        return handle.read()


def _decorator_name(node: ast.expr) -> str:
    if isinstance(node, ast.Call):
        node = node.func
    return node.attr if isinstance(node, ast.Attribute) else getattr(node, "id", "")


def _is_declaration_only(node: FunctionNode) -> bool:
    if {_decorator_name(d) for d in node.decorator_list} & {"overload", "abstractmethod"}:
        return True
    return all(
        isinstance(s, ast.Pass) or (isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant))
        for s in node.body
    )


def iter_functions(tree: ast.Module) -> Iterator[FunctionInfo]:
    """Yield module-level functions and methods in source order.

    Functions nested in other functions belong to the enclosing one. Stubs,
    overloads and abstract methods have no behaviour to test and are skipped.
    Repeated names (property getter and setter) get a ``#2`` suffix.
    """
    seen: dict[str, int] = {}

    def visit(body: list[ast.stmt], prefix: str, class_name: str | None) -> Iterator[FunctionInfo]:
        for node in body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                if _is_declaration_only(node):
                    continue
                name = prefix + node.name
                seen[name] = seen.get(name, 0) + 1
                unique = name if seen[name] == 1 else f"{name}#{seen[name]}"
                yield FunctionInfo(node, unique, class_name)
            elif isinstance(node, ast.ClassDef):
                qualified = prefix + node.name
                yield from visit(node.body, qualified + ".", qualified)
            elif isinstance(node, ast.If):
                yield from visit(node.body, prefix, class_name)
                yield from visit(node.orelse, prefix, class_name)
            elif isinstance(node, ast.Try):
                yield from visit(node.body, prefix, class_name)
                for handler in node.handlers:
                    yield from visit(handler.body, prefix, class_name)

    yield from visit(tree.body, "", None)


def find_function(tree: ast.Module, qualname: str) -> FunctionInfo:
    for info in iter_functions(tree):
        if info.qualname == qualname:
            return info
    raise LookupError(f"Function {qualname!r} was not found. It may have been renamed or removed.")


def module_name(root: str, path: str) -> str:
    """Dotted import name for ``path``, supporting flat, src and namespace layouts."""
    root, path = os.path.realpath(root), os.path.realpath(path)
    src = os.path.join(root, "src")
    base = src if os.path.commonpath([src, path]) == src else root
    folder = os.path.dirname(path)
    if os.path.isfile(os.path.join(folder, "__init__.py")):
        top = folder
        while top != root and os.path.isfile(os.path.join(os.path.dirname(top), "__init__.py")):
            top = os.path.dirname(top)
        base = os.path.dirname(top) if top != root else root
    parts = os.path.relpath(path, base)[: -len(".py")].split(os.sep)
    if parts[-1] == "__init__" and len(parts) > 1:
        parts.pop()
    return ".".join(parts)
