"""Static checks on generated test code, run before anything is executed.

Reads JSON from stdin:
  {"code", "functionName", "className", "module", "failures": [{"test", "line", "case"}]}
Writes JSON to stdout:
  {"ok", "code", "tests", "errors", "dropped"}

``errors`` reject the whole file. ``dropped`` lists individual tests that were
removed because they assert nothing useful, and the tests, cases and checks
removed because they failed on the original code.
"""

from __future__ import annotations

import ast
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tf_ast import use_utf8_streams  # noqa: E402

BLOCKED_MODULES = {
    "os", "sys", "subprocess", "shutil", "socket", "ctypes", "importlib", "pickle", "marshal",
    "multiprocessing", "threading", "signal", "requests", "httpx", "aiohttp", "urllib", "http",
    "ftplib", "smtplib", "telnetlib", "webbrowser", "pty", "runpy", "code", "builtins", "gc", "inspect",
}
BLOCKED_CALLS = {"eval", "exec", "compile", "__import__", "open", "input", "breakpoint", "globals", "vars"}
BLOCKED_ATTRIBUTES = {
    "unlink", "rmdir", "rmtree", "chmod", "system", "popen",
    "__subclasses__", "__globals__", "__builtins__", "__code__", "__bases__", "__mro__",
}
TOP_LEVEL = (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef,
             ast.ClassDef, ast.Assign, ast.AnnAssign)
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def safety_errors(tree: ast.Module) -> list[str]:
    errors = []
    for node in ast.walk(tree):
        modules = []
        if isinstance(node, ast.Import):
            modules = [alias.name for alias in node.names]
        elif isinstance(node, ast.ImportFrom):
            modules = [node.module or ""]
        for name in modules:
            if name.split(".")[0] in BLOCKED_MODULES and name != "unittest.mock":
                errors.append(f"line {node.lineno}: importing '{name}' is not allowed in generated tests")
        if isinstance(node, ast.Name) and node.id in BLOCKED_CALLS:
            errors.append(f"line {node.lineno}: using '{node.id}' is not allowed in generated tests")
        if isinstance(node, ast.Attribute) and node.attr in BLOCKED_ATTRIBUTES:
            errors.append(f"line {node.lineno}: using '.{node.attr}' is not allowed in generated tests")
    for node in tree.body:
        docstring = isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
        if not isinstance(node, TOP_LEVEL) and not docstring:
            errors.append(f"line {node.lineno}: only imports, constants, fixtures and tests may be at the top level")
    return errors


def target_errors(tree: ast.Module, function: str, class_name: str | None, module: str) -> list[str]:
    """The tests must exercise the real implementation, not a copy of it."""
    top = class_name.split(".")[0] if class_name else function
    errors = []
    imported = False
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module == module:
            imported = True
        elif isinstance(node, ast.ImportFrom) and node.module and f"{node.module}.{node.names[0].name}" == module:
            imported = True
        elif isinstance(node, ast.Import) and any(a.name == module for a in node.names):
            imported = True
        elif isinstance(node, (*FUNCTIONS, ast.ClassDef)) and node.name == top:
            errors.append(f"line {node.lineno}: redefines '{top}' instead of importing it from {module}")
        elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store) and node.id == top:
            errors.append(f"line {node.lineno}: reassigns '{top}', so the real code would not be tested")
        elif isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store) and node.attr == function:
            errors.append(f"line {node.lineno}: replaces '{function}' with something else")
        elif isinstance(node, ast.Call) and _patches_target(node, function):
            errors.append(f"line {node.lineno}: patches '{function}', so the real code would not be tested")
    if not imported:
        errors.append(f"does not import from the module under test ({module})")
    # Dunder methods and properties are reached through operators or attributes.
    wanted = top if function.startswith("__") else function
    used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    used |= {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    if wanted not in used:
        errors.append(f"never uses '{wanted}'")
    return errors


def _patches_target(call: ast.Call, function: str) -> bool:
    name = call.func.attr if isinstance(call.func, ast.Attribute) else getattr(call.func, "id", "")
    if name not in {"patch", "setattr", "object"}:
        return False
    text = [a.value for a in call.args if isinstance(a, ast.Constant) and isinstance(a.value, str)]
    return any(t == function or t.endswith("." + function) for t in text)


def is_meaningful(test: ast.expr) -> bool:
    """False for assertions that hold for nearly any implementation."""
    if isinstance(test, ast.Constant):
        return False
    if isinstance(test, ast.Tuple):  # assert (x, "message") is always true
        return False
    if isinstance(test, ast.BoolOp):
        return any(is_meaningful(v) for v in test.values)
    if isinstance(test, ast.Call) and getattr(test.func, "id", "") in {"isinstance", "callable", "hasattr"}:
        return False
    if isinstance(test, ast.Compare) and len(test.ops) == 1:
        left, op, right = test.left, test.ops[0], test.comparators[0]
        if isinstance(op, ast.IsNot) and isinstance(right, ast.Constant) and right.value is None:
            return False
        if ast.dump(left) == ast.dump(right):
            return False
    return True


def has_meaningful_assertion(function: ast.AST) -> bool:
    for node in ast.walk(function):
        if isinstance(node, ast.Assert) and is_meaningful(node.test):
            return True
        if isinstance(node, ast.Call):
            name = node.func.attr if isinstance(node.func, ast.Attribute) else getattr(node.func, "id", "")
            if name == "raises" or name == "warns" or name.startswith("assert"):
                return True
    return False


def collect_tests(tree: ast.Module) -> dict[str, tuple[ast.AST, ast.ClassDef | None]]:
    tests: dict[str, tuple[ast.AST, ast.ClassDef | None]] = {}
    for node in tree.body:
        if isinstance(node, FUNCTIONS) and node.name.startswith("test"):
            tests[node.name] = (node, None)
        elif isinstance(node, ast.ClassDef) and node.name.startswith("Test"):
            for child in node.body:
                if isinstance(child, FUNCTIONS) and child.name.startswith("test"):
                    tests[f"{node.name}::{child.name}"] = (child, node)
    return tests


def remove_tests(code: str, tree: ast.Module, names: set[str]) -> str:
    """Delete tests by source span so remaining code keeps its formatting."""
    tests = collect_tests(tree)
    doomed: list[ast.AST] = []
    for owner in {id(c): c for _, c in tests.values() if c}.values():
        members = {n for n, (_, c) in tests.items() if c is owner}
        if members <= names:
            doomed.append(owner)
    doomed += [node for name, (node, owner) in tests.items() if name in names and owner not in doomed]
    lines = code.splitlines()
    for node in sorted(doomed, key=lambda n: n.lineno, reverse=True):
        start = min([node.lineno, *(d.lineno for d in node.decorator_list)])
        del lines[start - 1 : node.end_lineno]
        while start - 1 < len(lines) and not lines[start - 1].strip():
            del lines[start - 1]
    return "\n".join(lines).rstrip() + "\n"


def _parametrize_cases(test: ast.AST) -> list[ast.expr] | None:
    """Literal case list of a test with exactly one parametrize decorator."""
    marks = [d for d in test.decorator_list if isinstance(d, ast.Call) and getattr(d.func, "attr", "") == "parametrize"]
    if len(marks) != 1 or marks[0].keywords or len(marks[0].args) != 2:
        return None
    cases = marks[0].args[1]
    return cases.elts if isinstance(cases, (ast.List, ast.Tuple)) else None


def _is_check(node: ast.stmt) -> bool:
    if isinstance(node, ast.With):
        return any(getattr(getattr(i.context_expr, "func", None), "attr", "") == "raises" for i in node.items)
    return isinstance(node, ast.Assert)


def remove_failures(code: str, failures: list[dict]) -> tuple[str, list[str]]:
    """Remove the smallest part that explains each failure: a case, a check, or the whole test.

    One wrong expected value shouldn't discard the correct ones next to it.
    What is left is run again from scratch, so nothing is assumed to be right.
    """
    tree = ast.parse(code)
    tests = collect_tests(tree)
    data = code.encode("utf-8")
    starts = [0]
    for line in data.split(b"\n"):
        starts.append(starts[-1] + len(line) + 1)

    def offset(line: int, column: int) -> int:
        return starts[line - 1] + column

    by_test: dict[str, list[dict]] = {}
    for failure in failures:
        by_test.setdefault(failure["test"], []).append(failure)

    whole: set[str] = set()
    cuts: list[tuple[int, int, bytes]] = []
    removed: list[str] = []
    for name, items in by_test.items():
        if name not in tests:
            continue
        test = tests[name][0]
        cases = _parametrize_cases(test)
        bad_cases = {i["case"] for i in items if i.get("case") is not None}
        checks = [n for n in test.body if _is_check(n)]
        bad_checks = [n for n in checks if any(i.get("line") and n.lineno <= i["line"] <= n.end_lineno for i in items)]
        if cases and bad_cases and len(bad_cases) < len(cases) and max(bad_cases) < len(cases):
            chunks = []
            for index, case in enumerate(cases):
                if index in bad_cases:
                    removed.append(f"{name}, case {ast.unparse(case)}")
                    continue
                last = index == len(cases) - 1
                end = (case.end_lineno, case.end_col_offset) if last else (cases[index + 1].lineno, cases[index + 1].col_offset)
                chunks.append(data[offset(case.lineno, case.col_offset) : offset(*end)])
            if len(cases) - 1 in bad_cases:
                chunks[-1] = chunks[-1].rstrip().rstrip(b",")
            cuts.append((offset(cases[0].lineno, cases[0].col_offset),
                         offset(cases[-1].end_lineno, cases[-1].end_col_offset), b"".join(chunks)))
        elif not cases and bad_checks and len(bad_checks) < len(checks):
            for node in bad_checks:
                removed.append(f"{name}, {ast.unparse(node).splitlines()[0]}")
                cuts.append((offset(node.lineno, 0), min(starts[node.end_lineno], len(data)), b""))
        else:
            whole.add(name)
            removed.append(name)
    for start, end, replacement in sorted(cuts, reverse=True):
        data = data[:start] + replacement + data[end:]
    trimmed = data.decode("utf-8")
    try:
        return remove_tests(trimmed, ast.parse(trimmed), whole), removed
    except SyntaxError:
        # An unusual layout. Removing the affected tests entirely is always safe.
        names = set(by_test) & set(tests)
        return remove_tests(code, tree, names), sorted(names)


def validate(payload: dict) -> dict:
    code = payload["code"].replace("\r\n", "\n").strip() + "\n"
    result = {"ok": False, "code": code, "tests": [], "errors": [], "dropped": []}
    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError) as error:
        result["errors"] = [f"not valid Python: {error}"]
        return result
    if payload.get("failures"):
        code, removed = remove_failures(code, payload["failures"])
        result["code"] = code
        result["dropped"] = [{"name": name, "reason": "failed on the original code"} for name in removed]
        tree = ast.parse(code)
        if not collect_tests(tree):
            result["errors"] = ["no usable test is left"]
            return result

    names = [n.name for n in tree.body if isinstance(n, FUNCTIONS) and n.name.startswith("test")]
    result["errors"] = [
        *safety_errors(tree),
        *target_errors(tree, payload["functionName"], payload.get("className"), payload["module"]),
        *(f"defines '{n}' more than once, so only the last would run" for n in sorted(set(names)) if names.count(n) > 1),
    ]
    tests = collect_tests(tree)
    if not tests:
        result["errors"].append("contains no test functions")
    if result["errors"]:
        return result

    weak = {name for name, (node, _) in tests.items() if not has_meaningful_assertion(node)}
    result["dropped"] += [{"name": n, "reason": "no meaningful assertion"} for n in tests if n in weak]
    result["tests"] = [n for n in tests if n not in weak]
    if not result["tests"]:
        result["errors"] = ["no test has a meaningful assertion"]
        return result
    if weak:
        result["code"] = remove_tests(code, tree, weak)
        ast.parse(result["code"])
    result["ok"] = True
    return result


def main() -> int:
    use_utf8_streams()
    json.dump(validate(json.load(sys.stdin)), sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
