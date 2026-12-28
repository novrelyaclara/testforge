"""Tests for the Python side of TestForge."""

import ast
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

TOOLS = Path(__file__).parents[2] / "python"
sys.path.insert(0, str(TOOLS))

import context_extractor  # noqa: E402
import coverage_analyzer  # noqa: E402
import mutation_runner  # noqa: E402
import test_validator as validator  # noqa: E402
import tf_ast  # noqa: E402


def mutate(tmp_path, body, limit=100):
    source = "def f(a, b, c=0):\n" + "\n".join("    " + line for line in body.split("\n")) + "\n"
    file = tmp_path / "mod.py"
    file.write_text(source, encoding="utf-8")
    result = mutation_runner.generate(str(file), "f", str(tmp_path / "out"), limit)
    assert file.read_text(encoding="utf-8") == source, "the original must not change"
    return result


def descriptions(result):
    return {m["description"] for m in result["mutants"]}


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ("return a < b", "< → <="), ("return a > b", "> → >="), ("return a == b", "== → !="),
        ("return a and b", "and → or"), ("return a or b", "or → and"),
        ("return a + b", "+ → -"), ("return a * b", "* → /"), ("a += b\nreturn a", "+= → -="),
        ("return True", "True → False"), ("return 5", "5 → 6"), ("return 'x'", "'x' → ''"),
        ("return a", "a → None"), ("return None", "None → 1"),
        ("return a < 10", "10 → 11"), ("return list(range(3))", "3 → 4"), ("return a[1:]", "1 → 2"),
    ],
)
def test_operators(tmp_path, body, expected):
    assert expected in descriptions(mutate(tmp_path, body))


def test_every_mutant_compiles_and_differs(tmp_path):
    result = mutate(tmp_path, "if a < 0 and b > 1:\n    return a * (b + c)\nreturn f'{a + b}' if c else -1")
    sources = {Path(m["file"]).read_text(encoding="utf-8") for m in result["mutants"]}
    assert len(sources) == len(result["mutants"]) == result["generated"]
    for source in sources:
        ast.parse(source)


def test_layout_and_comments_survive(tmp_path):
    result = mutate(tmp_path, "# keep é me\nx = 'é' * 2; y = a + b  # note\nreturn y")
    text = Path(next(m for m in result["mutants"] if m["description"] == "+ → -")["file"]).read_text(encoding="utf-8")
    assert "# keep é me" in text and "y = a - b  # note" in text


def test_precedence_is_preserved(tmp_path):
    result = mutate(tmp_path, "return a and (b or c)")
    mutant = next(m for m in result["mutants"] if m["description"] == "and → or")
    expected = ast.dump(ast.parse("a or (b or c)", mode="eval").body)
    tree = ast.parse(Path(mutant["file"]).read_text(encoding="utf-8"))
    assert ast.dump(tree.body[0].body[0].value) == expected


def test_string_joining_is_not_mutated(tmp_path):
    assert "+ → -" not in descriptions(mutate(tmp_path, "return 'a' + b"))


def test_limit_spreads_over_the_function(tmp_path):
    result = mutate(tmp_path, "\n".join(f"a = a + {n}" for n in range(20)) + "\nreturn a", limit=5)
    lines = [m["line"] for m in result["mutants"]]
    assert len(lines) == 5 and max(lines) - min(lines) > 10
    assert result["notSelected"] == result["generated"] - 5


def test_functions_are_found_with_stable_names():
    tree = ast.parse(
        "class A:\n    @property\n    def x(self): return 1\n    @x.setter\n    def x(self, v): self.v = v\n"
        "    class B:\n        def y(self): return 2\n"
        "if True:\n    async def z(): return 3\n"
        "def outer():\n    def inner(): return 1\n    return inner\n"
        "def stub(): ...\n"
    )
    assert [f.qualname for f in tf_ast.iter_functions(tree)] == ["A.x", "A.x#2", "A.B.y", "z", "outer"]


@pytest.mark.parametrize(
    ("path", "packages", "expected"),
    [
        ("mod.py", [], "mod"),
        ("pkg/sub/mod.py", ["pkg", "pkg/sub"], "pkg.sub.mod"),
        ("src/pkg/mod.py", ["src/pkg"], "pkg.mod"),
        ("src/mod.py", [], "mod"),
        ("space/mod.py", [], "space.mod"),
        ("pkg/__init__.py", ["pkg"], "pkg"),
    ],
)
def test_module_names(tmp_path, path, packages, expected):
    file = tmp_path / path
    file.parent.mkdir(parents=True, exist_ok=True)
    file.touch()
    for package in packages:
        (tmp_path / package / "__init__.py").touch()
    assert tf_ast.module_name(str(tmp_path), str(file)) == expected


def test_coverage_mapping_ignores_the_def_line():
    tree = ast.parse("@deco\ndef f(\n    a,\n):\n    '''doc'''\n    if a:\n        return 1\n    return 2\ndef g(): return 1\n")
    f, g = tf_ast.iter_functions(tree)
    mapped = coverage_analyzer.map_function(f, {1, 2, 6, 7}, {8})
    assert mapped["percent"] == 66.7 and mapped["missingLines"] == [8] and mapped["startLine"] == 1
    assert coverage_analyzer.map_function(g, {9}, set())["percent"] is None


def test_report_must_be_a_coverage_report(tmp_path):
    (tmp_path / "coverage.json").write_text("{}")
    with pytest.raises(ValueError, match="not a coverage.py JSON report"):
        coverage_analyzer.analyze_report(str(tmp_path), str(tmp_path / "coverage.json"))


def test_context_follows_references(tmp_path):
    (tmp_path / "mod.py").write_text(
        "import math\nLIMIT = 3\nUNUSED = 4\ndef helper(x):\n    return x > LIMIT\ndef f(x: float) -> bool:\n    return helper(math.floor(x))\n"
    )
    context = context_extractor.extract(str(tmp_path), str(tmp_path / "mod.py"), "f")
    assert context["importStatement"] == "from mod import f"
    assert context["helpers"] == ["LIMIT = 3", "def helper(x):\n    return x > LIMIT"]
    assert context["imports"] == ["import math"]


@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ("return a >= 50", ["`a >= 50`: make `a` equal to each of 49, 50, 51"]),
        ("return 0 < a <= 5", ["`0 < a`: make `a` equal to each of -1, 0, 1", "`a <= 5`: make `a` equal to each of 4, 5, 6"]),
        ("return a > LIMIT", ["`a > LIMIT`: make `a` equal to each of 49.99, 50.0, 50.01"]),
        ("return len(a) != 8", ["`len(a) != 8`: make `len(a)` equal to each of 7, 8, 9"]),
        ("return a == 'x' or a is None or a in b", []),
    ],
)
def test_limits(body, expected):
    tree = ast.parse(f"LIMIT = 50.0\ndef f(a, b):\n    {body}\n")
    assert context_extractor.find_limits(tree.body[1], tree) == expected


def test_limits_between_two_variables():
    tree = ast.parse("def f(a, b):\n    return a < b\n")
    [limit] = context_extractor.find_limits(tree.body[0], tree)
    assert "`a` is exactly equal to `b`" in limit


HEADER = "from mod import f\n\n"
GOOD = "def test_ok():\n    assert f(1) == 2\n"


def check(code, **extra):
    return validator.validate({"code": code, "functionName": "f", "className": None, "module": "mod", **extra})


def test_validator_accepts_good_tests():
    result = check(HEADER + GOOD)
    assert result["ok"] and result["tests"] == ["test_ok"] and not result["dropped"]


@pytest.mark.parametrize(
    ("code", "message"),
    [
        ("def test_x(:", "not valid Python"),
        (HEADER + "import os\n" + GOOD, "importing 'os'"),
        (HEADER + "import urllib.request\n" + GOOD, "importing 'urllib.request'"),
        (HEADER + "def test_x():\n    open('a')\n    assert f(1) == 2\n", "using 'open'"),
        (HEADER + "def test_x(tmp_path):\n    tmp_path.rmdir()\n    assert f(1) == 2\n", "using '.rmdir'"),
        (HEADER + "f(1)\n" + GOOD, "top level"),
        (HEADER + "def f(x):\n    return 2\n" + GOOD, "redefines 'f'"),
        (HEADER + "f = lambda x: 2\n" + GOOD, "reassigns 'f'"),
        (HEADER + "def test_x(monkeypatch):\n    monkeypatch.setattr('mod.f', None)\n    assert f(1) == 2\n", "patches 'f'"),
        (GOOD, "does not import"),
        ("from mod import g\n\ndef test_x():\n    assert g(1) == 2\n", "never uses 'f'"),
        (HEADER + "def helper():\n    return f(1)\n", "contains no test functions"),
        (HEADER + GOOD + GOOD, "more than once"),
        (HEADER + "def test_x():\n    f(1)\n", "no test has a meaningful assertion"),
    ],
)
def test_validator_rejects(code, message):
    result = check(code)
    assert not result["ok"]
    assert message in " ".join(result["errors"])


@pytest.mark.parametrize("weak", ["True", "f(1) is not None", "isinstance(f(1), int)", "f(1) == f(1)", "(f(1), 'message')"])
def test_superficial_tests_are_dropped(weak):
    result = check(f"{HEADER}def test_weak():\n    assert {weak}\n\n\n{GOOD}")
    assert result["ok"] and result["tests"] == ["test_ok"]
    assert result["dropped"] == [{"name": "test_weak", "reason": "no meaningful assertion"}]
    assert "test_weak" not in result["code"]


def fail(test, line=None, case=None):
    return {"test": test, "line": line, "case": case}


def test_removing_whole_tests_keeps_everything_else():
    code = (
        "import pytest\n" + HEADER + "X = 1\n\n@pytest.mark.skipif(False, reason='')\ndef test_a():\n    assert f(1) == 2\n\n"
        "class TestF:\n    def test_b(self):\n        assert f(1) == 2\n\n    def test_c(self):\n        assert f(2) == 3\n"
    )
    result = check(code, failures=[fail("test_a"), fail("TestF::test_b")])
    assert result["tests"] == ["TestF::test_c"]
    assert "skipif" not in result["code"] and "X = 1" in result["code"]
    assert check(code, failures=[fail("TestF::test_b"), fail("TestF::test_c")])["tests"] == ["test_a"]


CASES = "import pytest\n" + HEADER + "@pytest.mark.parametrize('n, e', [\n    (1, 'é'),\n    (2, 3),  # note\n    (3, 4),\n])\ndef test_p(n, e):\n    assert f(n) == e\n"


@pytest.mark.parametrize("bad", [[0], [1], [2], [0, 1], [1, 2], [0, 2]])
def test_only_wrong_cases_are_removed(bad):
    result = check(CASES, failures=[fail("test_p", 11, c) for c in bad])
    assert result["ok"] and len(result["dropped"]) == len(bad)
    mark = ast.parse(result["code"]).body[2].decorator_list[0]
    original = [(1, "é"), (2, 3), (3, 4)]
    assert ast.literal_eval(mark.args[1]) == [c for i, c in enumerate(original) if i not in bad]


def test_a_test_with_no_right_case_is_removed():
    result = check(CASES + "\n" + GOOD, failures=[fail("test_p", 11, c) for c in range(3)])
    assert result["tests"] == ["test_ok"]


def test_only_the_wrong_check_is_removed():
    code = HEADER + "def test_many():\n    x = 1\n    assert f(x) == 2\n    assert f(2) == 9\n    assert f(3) == 4\n"
    result = check(code, failures=[fail("test_many", 6)])
    assert "== 9" not in result["code"] and "f(x) == 2" in result["code"] and "f(3) == 4" in result["code"]
    assert result["dropped"] == [{"name": "test_many, assert f(2) == 9", "reason": "failed on the original code"}]


def test_a_failure_outside_a_check_removes_the_test():
    code = HEADER + GOOD + "\ndef test_setup():\n    x = f(None)\n    assert f(1) == 2\n    assert f(2) == 3\n"
    assert check(code, failures=[fail("test_setup", 7)])["tests"] == ["test_ok"]


@pytest.mark.parametrize(
    ("statement", "blocked"),
    [
        ("open(r'{outside}', 'w')", True),
        ("__import__('os').remove(r'{victim}')", True),
        ("__import__('os').rename(r'{victim}', 'here.txt')", True),
        ("__import__('shutil').rmtree(r'{folder}')", True),
        ("__import__('subprocess').run(['echo'])", True),
        ("__import__('socket').create_connection(('192.0.2.1', 80), 1)", True),
        ("open('inside.txt', 'w').close()", False),
        ("open(r'{victim}').close()", False),
    ],
)
def test_guard(tmp_path, statement, blocked):
    folder = tmp_path / "outside"
    folder.mkdir()
    victim = folder / "victim.txt"
    victim.write_text("precious")
    sandbox = tmp_path / "sandbox"
    sandbox.mkdir()
    (sandbox / "mod.py").write_text("def f():\n    return 1\n")
    code = statement.format(outside=folder / "new.txt", victim=victim, folder=folder)
    (sandbox / "test_it.py").write_text(f"import mod\n\ndef test_it():\n    {code}\n    assert mod.f() == 1\n")
    subprocess.run(
        [sys.executable, "-B", str(TOOLS / "sandbox_runner.py"), "--root", str(sandbox), "--test", str(sandbox / "test_it.py"),
         "--target", str(sandbox / "mod.py"), "--report", str(sandbox / "report.json")],
        cwd=sandbox, check=True, capture_output=True, env={**os.environ, "PYTHONPATH": str(sandbox), "TMPDIR": str(sandbox), "TEMP": str(sandbox)},
    )
    report = json.loads((sandbox / "report.json").read_text())
    assert bool(report["violations"]) is blocked
    assert report["tests"]["test_it.py::test_it"]["outcome"] == ("failed" if blocked else "passed")
    assert victim.read_text() == "precious" and [p.name for p in folder.iterdir()] == ["victim.txt"]
