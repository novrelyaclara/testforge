import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coverageDelta } from '../src/coverage/functionMapper';
import { judge } from '../src/mutation/mutationEngine';
import { scoreMutants } from '../src/mutation/mutationScorer';
import { FunctionCoverage, MutantResult, MutantStatus } from '../src/types';
import { decide } from '../src/verification/pipeline';
import { TestOutcome, TestRun } from '../src/verification/testRunner';

const mutants = (...statuses: MutantStatus[]): MutantResult[] =>
  statuses.map((status, i) => ({ id: i + 1, operator: 'comparison', description: '', line: 1, original: '', mutated: '', status, killedBy: null, detail: null, durationMs: 1 }));

const passed: TestOutcome = { outcome: 'passed', message: null, traceback: null };
const failed: TestOutcome = { outcome: 'failed', message: 'assert 1 == 2', traceback: '' };
const run = (tests: Record<string, TestOutcome>, extra: Partial<NonNullable<TestRun['report']>> = {}): TestRun => ({
  timedOut: false, output: '', durationMs: 1,
  report: { exitCode: 0, tests, collectionErrors: [], violations: [], targetLoaded: true, coverage: null, ...extra },
});
const both = new Set(['t.py::a', 't.py::b']);

test('score counts only mutants that ran to completion', () => {
  const summary = scoreMutants(mutants('killed', 'killed', 'survived', 'timeout', 'invalid'), 9, 5);
  assert.equal(summary.valid, 3);
  assert.equal(summary.score, 66.7);
  assert.equal(summary.timedOut, 1);
  assert.equal(summary.notSelected, 5);
});

test('there is no score without valid mutants', () => {
  assert.equal(scoreMutants(mutants('invalid', 'timeout'), 2, 0).score, null);
  assert.equal(scoreMutants([], 0, 0).score, null);
});

test('a mutant is killed only by a test that passed on the original', () => {
  assert.deepEqual(judge(run({ 't.py::a': passed, 't.py::b': failed }), both), { status: 'killed', killedBy: 'b', detail: 'assert 1 == 2' });
  assert.equal(judge(run({ 't.py::a': passed, 't.py::b': passed, 't.py::c': failed }), both).status, 'survived');
});

test('crashes, blocked actions, import errors and missing tests are never kills', () => {
  assert.equal(judge({ ...run({}), report: null }, both).status, 'invalid');
  assert.equal(judge({ ...run({}), report: null, timedOut: true }, both).status, 'timeout');
  assert.equal(judge(run({ 't.py::a': failed }, { violations: ['write'] }), both).status, 'invalid');
  assert.equal(judge(run({}, { collectionErrors: ['ImportError'] }), both).status, 'invalid');
  assert.equal(judge(run({ 't.py::a': passed, 't.py::b': passed }, { targetLoaded: false }), both).status, 'invalid');
  assert.equal(judge(run({ 't.py::a': passed }), both).status, 'invalid');
});

const baseline = (executedLines: number[], missingLines: number[]) => ({ executedLines, missingLines }) as FunctionCoverage;

test('coverage is the union of existing and generated tests', () => {
  const delta = coverageDelta(baseline([2], [3, 4, 5]), [1, 3, 4]);
  assert.deepEqual([delta.before, delta.after, delta.newlyCovered, delta.stillMissing], [25, 75, [3, 4], [5]]);
  assert.equal(coverageDelta(baseline([], []), [1]).after, null);
});

test('verdict needs both new coverage and enough kills', () => {
  const better = coverageDelta(baseline([], [2, 3]), [2, 3]);
  const same = coverageDelta(baseline([2], [3]), [2]);
  const strong = scoreMutants(mutants('killed', 'killed'), 2, 0);
  const feeble = scoreMutants(mutants('killed', 'survived'), 2, 0);
  assert.equal(decide(better, strong, 70).verdict, 'verified');
  assert.equal(decide(better, feeble, 70).verdict, 'weak');
  assert.equal(decide(same, strong, 70).verdict, 'weak');
  assert.equal(decide(better, scoreMutants([], 0, 0), 70).verdict, 'weak');
  assert.equal(decide(coverageDelta(baseline([2, 3], []), [2]), strong, 70).verdict, 'verified');
});
