"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// tests/mutation.test.ts
var import_strict = __toESM(require("node:assert/strict"));
var import_node_test = require("node:test");

// src/coverage/functionMapper.ts
function percent(hit, total) {
  return total === 0 ? null : Math.round(1e3 * hit / total) / 10;
}
function coverageDelta(baseline2, generated) {
  const lines = [...baseline2.executedLines, ...baseline2.missingLines];
  const hit = new Set(generated);
  const newlyCovered = baseline2.missingLines.filter((line) => hit.has(line));
  const stillMissing = baseline2.missingLines.filter((line) => !hit.has(line));
  return {
    before: percent(baseline2.executedLines.length, lines.length),
    after: percent(baseline2.executedLines.length + newlyCovered.length, lines.length),
    newlyCovered,
    stillMissing,
    fileLines: [...hit]
  };
}

// src/mutation/mutationScorer.ts
function scoreMutants(mutants2, generated, notSelected) {
  const count = (status) => mutants2.filter((mutant) => mutant.status === status).length;
  const killed = count("killed");
  const survived = count("survived");
  const valid = killed + survived;
  return {
    generated,
    notSelected,
    killed,
    survived,
    timedOut: count("timeout"),
    invalid: count("invalid"),
    valid,
    score: valid === 0 ? null : Math.round(1e3 * killed / valid) / 10,
    mutants: mutants2
  };
}

// src/mutation/mutationEngine.ts
function judge(run2, passing) {
  const invalid = (detail) => ({ status: "invalid", killedBy: null, detail });
  if (run2.timedOut) return { status: "timeout", killedBy: null, detail: "The tests did not finish in time." };
  const report = run2.report;
  if (!report) return invalid(`The test process crashed. ${run2.output.slice(-300)}`.trim());
  if (report.violations.length > 0) return invalid(`Blocked by the sandbox: ${report.violations[0]}`);
  if (report.collectionErrors.length > 0) return invalid(`The module no longer imports: ${report.collectionErrors[0].slice(-300)}`);
  if (!report.targetLoaded) return invalid("The mutated file was not the one that got imported.");
  for (const [id, test2] of Object.entries(report.tests)) {
    if (test2.outcome === "failed" && passing.has(id)) {
      return { status: "killed", killedBy: id.split("::").slice(1).join("::"), detail: test2.message };
    }
  }
  const complete = [...passing].every((id) => report.tests[id]?.outcome === "passed");
  return complete ? { status: "survived", killedBy: null, detail: null } : invalid("Some tests could not run against this mutant.");
}

// src/verification/sandbox.ts
var MAX_FILE_BYTES = 5 * 1024 * 1024;
var MAX_TOTAL_BYTES = 200 * 1024 * 1024;

// src/verification/pipeline.ts
function decide(coverage, mutation, minimumScore) {
  const reasons = [];
  let verdict = "verified";
  const weaken = (reason) => {
    verdict = "weak";
    reasons.push(reason);
  };
  reasons.push("All kept tests pass on the original code, twice.");
  if (coverage.newlyCovered.length > 0) reasons.push(`Coverage of this function rises from ${coverage.before}% to ${coverage.after}%.`);
  else if (coverage.before === null) reasons.push("Line coverage can't measure this function.");
  else if (coverage.before === 100) reasons.push("The function was already fully covered, so coverage can't rise.");
  else weaken("The tests do not cover any new lines.");
  if (mutation.score === null) weaken("No planted bug could be tested, so there is no evidence that these tests catch defects.");
  else if (mutation.score < minimumScore) weaken(`Only ${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%). The minimum is ${minimumScore}%.`);
  else reasons.push(`${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%).`);
  if (mutation.survived > 0) reasons.push(`${mutation.survived} survived. Some may behave the same as the original, so check them before adding tests.`);
  if (mutation.timedOut > 0) reasons.push(`${mutation.timedOut} timed out and don't count toward the score.`);
  if (mutation.notSelected > 0) reasons.push(`${mutation.notSelected} more mutants were not run because of the limit.`);
  return { verdict, reasons };
}

// tests/mutation.test.ts
var mutants = (...statuses) => statuses.map((status, i) => ({ id: i + 1, operator: "comparison", description: "", line: 1, original: "", mutated: "", status, killedBy: null, detail: null, durationMs: 1 }));
var passed = { outcome: "passed", message: null, traceback: null };
var failed = { outcome: "failed", message: "assert 1 == 2", traceback: "" };
var run = (tests, extra = {}) => ({
  timedOut: false,
  output: "",
  durationMs: 1,
  report: { exitCode: 0, tests, collectionErrors: [], violations: [], targetLoaded: true, coverage: null, ...extra }
});
var both = /* @__PURE__ */ new Set(["t.py::a", "t.py::b"]);
(0, import_node_test.test)("score counts only mutants that ran to completion", () => {
  const summary = scoreMutants(mutants("killed", "killed", "survived", "timeout", "invalid"), 9, 5);
  import_strict.default.equal(summary.valid, 3);
  import_strict.default.equal(summary.score, 66.7);
  import_strict.default.equal(summary.timedOut, 1);
  import_strict.default.equal(summary.notSelected, 5);
});
(0, import_node_test.test)("there is no score without valid mutants", () => {
  import_strict.default.equal(scoreMutants(mutants("invalid", "timeout"), 2, 0).score, null);
  import_strict.default.equal(scoreMutants([], 0, 0).score, null);
});
(0, import_node_test.test)("a mutant is killed only by a test that passed on the original", () => {
  import_strict.default.deepEqual(judge(run({ "t.py::a": passed, "t.py::b": failed }), both), { status: "killed", killedBy: "b", detail: "assert 1 == 2" });
  import_strict.default.equal(judge(run({ "t.py::a": passed, "t.py::b": passed, "t.py::c": failed }), both).status, "survived");
});
(0, import_node_test.test)("crashes, blocked actions, import errors and missing tests are never kills", () => {
  import_strict.default.equal(judge({ ...run({}), report: null }, both).status, "invalid");
  import_strict.default.equal(judge({ ...run({}), report: null, timedOut: true }, both).status, "timeout");
  import_strict.default.equal(judge(run({ "t.py::a": failed }, { violations: ["write"] }), both).status, "invalid");
  import_strict.default.equal(judge(run({}, { collectionErrors: ["ImportError"] }), both).status, "invalid");
  import_strict.default.equal(judge(run({ "t.py::a": passed, "t.py::b": passed }, { targetLoaded: false }), both).status, "invalid");
  import_strict.default.equal(judge(run({ "t.py::a": passed }), both).status, "invalid");
});
var baseline = (executedLines, missingLines) => ({ executedLines, missingLines });
(0, import_node_test.test)("coverage is the union of existing and generated tests", () => {
  const delta = coverageDelta(baseline([2], [3, 4, 5]), [1, 3, 4]);
  import_strict.default.deepEqual([delta.before, delta.after, delta.newlyCovered, delta.stillMissing], [25, 75, [3, 4], [5]]);
  import_strict.default.equal(coverageDelta(baseline([], []), [1]).after, null);
});
(0, import_node_test.test)("verdict needs both new coverage and enough kills", () => {
  const better = coverageDelta(baseline([], [2, 3]), [2, 3]);
  const same = coverageDelta(baseline([2], [3]), [2]);
  const strong = scoreMutants(mutants("killed", "killed"), 2, 0);
  const feeble = scoreMutants(mutants("killed", "survived"), 2, 0);
  import_strict.default.equal(decide(better, strong, 70).verdict, "verified");
  import_strict.default.equal(decide(better, feeble, 70).verdict, "weak");
  import_strict.default.equal(decide(same, strong, 70).verdict, "weak");
  import_strict.default.equal(decide(better, scoreMutants([], 0, 0), 70).verdict, "weak");
  import_strict.default.equal(decide(coverageDelta(baseline([2, 3], []), [2]), strong, 70).verdict, "verified");
});
//# sourceMappingURL=mutation.test.js.map
