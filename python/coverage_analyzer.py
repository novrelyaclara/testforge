"""Map coverage.py line data onto functions using the AST.

Modes
  report  --root DIR --coverage FILE   Summarise a ``coverage json`` report.
  outline                              List functions in source read from stdin.
"""

from __future__ import annotations

import argparse
import ast
import fnmatch
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tf_ast import FunctionInfo, iter_functions, read_source, use_utf8_streams  # noqa: E402

TEST_FILES = ("test_*.py", "*_test.py", "conftest.py", "setup.py", "noxfile.py")
TEST_DIRS = {"tests", "test", ".venv", "venv", "site-packages", "node_modules"}


def is_test_path(relative: str) -> bool:
    parts = relative.replace("\\", "/").split("/")
    return bool(set(parts[:-1]) & TEST_DIRS) or any(fnmatch.fnmatch(parts[-1], p) for p in TEST_FILES)


def describe(info: FunctionInfo) -> dict:
    return {
        "qualname": info.qualname,
        "className": info.class_name,
        "line": info.node.lineno,
        "startLine": info.start_line,
        "endLine": info.end_line,
        "hash": info.digest,
    }


def map_function(info: FunctionInfo, executed: set[int], missing: set[int]) -> dict:
    """Attribute executable body lines to a function.

    The ``def`` line runs at import, so it says nothing about whether the
    function was called. A function whose whole body shares the ``def`` line
    therefore can't be measured with line coverage and reports ``None``.
    """
    first = max(info.node.body[0].lineno, info.node.lineno + 1)
    body = range(first, info.end_line + 1)
    hit = sorted(executed.intersection(body))
    miss = sorted(missing.intersection(body))
    total = len(hit) + len(miss)
    return {
        **describe(info),
        "executedLines": hit,
        "missingLines": miss,
        "percent": round(100 * len(hit) / total, 1) if total else None,
    }


def analyze_report(root: str, coverage_path: str) -> dict:
    with open(coverage_path, encoding="utf-8") as handle:
        report = json.load(handle)
    if not isinstance(report.get("files"), dict):
        raise ValueError(f"{coverage_path} is not a coverage.py JSON report (no 'files' section).")
    root = os.path.realpath(root)
    report_time = os.path.getmtime(coverage_path)
    files, problems, covered, statements = [], [], 0, 0
    for name, data in sorted(report["files"].items()):
        path = os.path.realpath(os.path.join(root, name))
        relative = os.path.relpath(path, root)
        if relative.startswith("..") or is_test_path(relative) or not path.endswith(".py"):
            continue
        try:
            source = read_source(path)
            tree = ast.parse(source, filename=path)
        except (OSError, SyntaxError, UnicodeDecodeError) as error:
            problems.append({"file": relative.replace(os.sep, "/"), "message": str(error)})
            continue
        executed, missing = set(data["executed_lines"]), set(data["missing_lines"])
        covered += len(executed)
        statements += len(executed) + len(missing)
        files.append({
            "path": relative.replace(os.sep, "/"),
            "percent": round(100 * len(executed) / (len(executed) + len(missing)), 1)
            if executed or missing else None,
            "executedLines": sorted(executed),
            "missingLines": sorted(missing),
            "stale": os.path.getmtime(path) > report_time,
            "functions": [map_function(f, executed, missing) for f in iter_functions(tree)],
        })
    return {
        "coverageVersion": report.get("meta", {}).get("version"),
        "timestamp": report.get("meta", {}).get("timestamp"),
        "percent": round(100 * covered / statements, 1) if statements else None,
        "coveredLines": covered,
        "totalLines": statements,
        "files": files,
        "problems": problems,
    }


def main() -> int:
    use_utf8_streams()
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    report = modes.add_parser("report")
    report.add_argument("--root", required=True)
    report.add_argument("--coverage", required=True)
    modes.add_parser("outline")
    args = parser.parse_args()
    try:
        if args.mode == "report":
            result = analyze_report(args.root, args.coverage)
        else:
            result = {"functions": [describe(f) for f in iter_functions(ast.parse(sys.stdin.read()))]}
    except (OSError, ValueError, KeyError, SyntaxError) as error:
        print(f"{type(error).__name__}: {error}", file=sys.stderr)
        return 2
    json.dump(result, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
