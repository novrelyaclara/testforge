"""Run generated tests inside a temporary project copy and report what happened.

  --root DIR --test FILE --target FILE --report FILE [--coverage] [--fail-fast]

A Python audit hook blocks writes outside the sandbox, new processes and
non-local network connections. This stops accidents, not determined attackers:
audit hooks are not a security boundary.
"""

from __future__ import annotations

import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
PATH_EVENTS = {
    "os.remove": 1, "os.rmdir": 1, "os.mkdir": 1, "os.chmod": 1, "os.chown": 1, "os.truncate": 1,
    "os.utime": 1, "shutil.rmtree": 1, "os.rename": 2, "os.link": 2, "os.symlink": 2,
}
PROCESS_EVENTS = {"subprocess.Popen", "os.system", "os.exec", "os.posix_spawn", "os.fork", "os.forkpty", "os.startfile"}
LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost"}


class SandboxViolation(PermissionError):
    pass


def install_guard(sandbox: str, violations: list[str]) -> None:
    sandbox = os.path.realpath(sandbox)
    realpath, fspath = os.path.realpath, os.fsdecode

    def block(message: str) -> None:
        violations.append(message)
        raise SandboxViolation(f"TestForge sandbox blocked: {message}")

    def check_path(value: object, action: str) -> None:
        if value is None or isinstance(value, int):
            return
        name = fspath(value)
        path = realpath(name)
        if path == os.devnull or name == os.devnull or path == sandbox or path.startswith(sandbox + os.sep):
            return
        block(f"{action} outside the sandbox: {name}")

    def hook(event: str, args: tuple) -> None:
        if event == "open":
            path, mode, flags = args
            writes = any(c in mode for c in "wax+") if isinstance(mode, str) else bool((flags or 0) & WRITE_FLAGS)
            if writes:
                check_path(path, "write")
        elif event in PATH_EVENTS:
            for value in args[: PATH_EVENTS[event]]:
                check_path(value, event)
        elif event in PROCESS_EVENTS:
            block(f"starting a process ({event})")
        elif event == "socket.connect":
            address = args[1]
            if isinstance(address, tuple) and address[0] not in LOCAL_HOSTS:
                block(f"network connection to {address[0]}")

    sys.addaudithook(hook)


def limit_memory(megabytes: int) -> None:
    """Best effort: stops a runaway mutant on Linux. Not available on Windows."""
    if megabytes <= 0 or not sys.platform.startswith("linux"):
        return
    import resource

    size = megabytes * 1024 * 1024
    _, hard = resource.getrlimit(resource.RLIMIT_AS)
    resource.setrlimit(resource.RLIMIT_AS, (size if hard < 0 else min(size, hard), hard))


class Recorder:
    """Pytest plugin that records one outcome per test."""

    def __init__(self) -> None:
        self.tests: dict[str, dict] = {}
        self.collection_errors: list[str] = []
        self.failures: dict[str, dict] = {}

    def pytest_collectreport(self, report) -> None:
        if report.failed:
            self.collection_errors.append(str(report.longrepr))

    def pytest_runtest_makereport(self, item, call) -> None:
        """Note which line and which parametrize case failed. Returns None so pytest builds its report."""
        if call.excinfo is None:
            return
        lines = [e.lineno + 1 for e in call.excinfo.traceback if str(e.path) == str(item.path)]
        cases = set(getattr(getattr(item, "callspec", None), "indices", {}).values())
        self.failures[item.nodeid] = {
            "line": lines[-1] if lines else None,
            "case": cases.pop() if len(cases) == 1 else None,
        }

    def pytest_runtest_logreport(self, report) -> None:
        entry = self.tests.setdefault(report.nodeid, {"outcome": "passed", "message": None, "traceback": None})
        if report.failed:
            crash = getattr(report.longrepr, "reprcrash", None)
            entry["outcome"] = "failed" if report.when == "call" else "error"
            entry["message"] = crash.message if crash else str(report.longrepr).splitlines()[-1]
            entry["traceback"] = report.longreprtext
            entry.update(self.failures.get(report.nodeid, {}))
        elif report.skipped and entry["outcome"] == "passed":
            entry["outcome"] = "skipped"


def loaded_from(target: str) -> bool:
    """True if the sandbox copy of the target (not an installed one) was imported."""
    wanted = os.path.realpath(target)
    for module in list(sys.modules.values()):
        origin = getattr(module, "__file__", None)
        if isinstance(origin, str) and os.path.realpath(origin) == wanted:
            return True
    return False


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True)
    parser.add_argument("--test", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--report", required=True)
    parser.add_argument("--memory-mb", type=int, default=0)
    parser.add_argument("--coverage", action="store_true")
    parser.add_argument("--fail-fast", action="store_true")
    args = parser.parse_args()

    # Our own folder must not shadow the project's modules.
    sys.path[:] = [p for p in sys.path if os.path.realpath(p or os.curdir) != os.path.realpath(HERE)]
    import pytest

    tracker = None
    if args.coverage:
        import coverage

        tracker = coverage.Coverage(data_file=None, include=[args.target], config_file=False)

    violations: list[str] = []
    recorder = Recorder()
    limit_memory(args.memory_mb)
    install_guard(args.root, violations)
    if tracker:
        tracker.start()
    options = [args.test, "-q", "--tb=short", "-p", "no:cacheprovider", "-o", "addopts=",
               "--rootdir", args.root, "--basetemp", os.path.join(args.root, ".testforge-tmp", "pytest")]
    if args.fail_fast:
        options.append("--exitfirst")
    exit_code = int(pytest.main(options, plugins=[recorder]))

    result = {
        "exitCode": exit_code,
        "tests": recorder.tests,
        "collectionErrors": recorder.collection_errors,
        "violations": violations,
        "targetLoaded": loaded_from(args.target),
        "coverage": None,
    }
    if tracker:
        tracker.stop()
        try:
            _, statements, _, missing, _ = tracker.analysis2(args.target)
            result["coverage"] = {"executed": sorted(set(statements) - set(missing)), "missing": sorted(missing)}
        except coverage.CoverageException as error:
            result["coverageError"] = str(error)
    with open(args.report, "w", encoding="utf-8") as handle:
        json.dump(result, handle)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
