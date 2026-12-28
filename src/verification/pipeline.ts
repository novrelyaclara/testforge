import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { TestGenerator } from '../ai/testGenerator';
import { describeError } from '../utils/logger';
import { coverageDelta, exists } from '../coverage/functionMapper';
import { runMutationTesting } from '../mutation/mutationEngine';
import {
  CoverageDelta, DroppedTest, FunctionCoverage, MutationSummary, Progress, TargetContext, TestForgeError, ValidationResult, Verdict, VerificationResult,
} from '../types';
import { PythonTools, requirePackages } from '../utils/python';
import { Sandbox } from './sandbox';
import { describeRun, describeValidation, RepairBudget } from './testRepair';
import { Failure, runTests, TestRun } from './testRunner';

export interface PipelineSettings {
  testTimeoutMs: number;
  maxMutants: number;
  concurrency: number;
  memoryMb: number;
  minimumMutationScore: number;
  sandboxExclude: string[];
}

export interface PipelineInput {
  tools: PythonTools;
  root: string;
  /** Target file relative to root, with forward slashes. */
  file: string;
  baseline: FunctionCoverage;
  generator: TestGenerator;
  settings: PipelineSettings;
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
}

const MAX_TRIM_ROUNDS = 15;

/** Two clean runs with different hash seeds. A test must pass both to count. */
interface OriginalRun {
  passing: Set<string>;
  failing: Failure[];
  problem: string | null;
  coverage: number[];
  durationMs: number;
}

/**
 * Generate tests for one function and gather evidence about them.
 * Nothing is written to the project: accepting a result is a separate step.
 */
export async function verifyFunction(input: PipelineInput): Promise<VerificationResult> {
  const { tools, generator, settings, signal, baseline } = input;
  requirePackages(tools.python);
  const report = (progress: Progress) => input.onProgress?.(progress);
  const log: string[] = [];
  let generationMs = 0;
  let verificationMs = 0;
  let repaired = false;
  let firstRun: VerificationResult['firstRun'] = null;
  let testFile: string | null = null;
  const dropped: DroppedTest[] = [];

  report({ stage: 'context', message: 'Reading the function and its context' });
  const context = await tools.json<TargetContext>(
    'context_extractor.py',
    ['--root', input.root, '--file', path.join(input.root, input.file), '--qualname', baseline.qualname],
    { signal },
  );

  const timed = async <T>(kind: 'generation' | 'verification', work: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      if (kind === 'generation') generationMs += performance.now() - start;
      else verificationMs += performance.now() - start;
    }
  };
  const result = (
    verdict: Verdict, reasons: string[], validation: ValidationResult | null,
    coverage: CoverageDelta | null = null, mutation: MutationSummary | null = null,
  ): VerificationResult => {
    report({ stage: 'done', message: reasons[0] });
    return {
      verdict, reasons, coverage, mutation, dropped, repaired, firstRun,
      file: input.file, qualname: baseline.qualname, functionHash: context.hash, source: generator.label, testFile,
      code: validation?.code ?? null, tests: validation?.ok ? validation.tests : [],
      log: log.join('\n\n'), generationMs: Math.round(generationMs), verificationMs: Math.round(verificationMs),
    };
  };

  const validate = async (code: string, failures: Failure[] = []): Promise<ValidationResult> => {
    report({ stage: 'validate', message: 'Checking the test code before running it' });
    const { functionName, className, module } = context;
    const validation = await tools.json<ValidationResult>('test_validator.py', [], {
      input: JSON.stringify({ code, functionName, className, module, failures }),
      signal,
    });
    dropped.push(...validation.dropped);
    if (validation.dropped.length > 0) log.push(`Removed:\n${validation.dropped.map((d) => `- ${d.name} (${d.reason})`).join('\n')}`);
    log.push(validation.ok ? `Static checks passed: ${validation.tests.length} test(s).` : describeValidation(validation));
    return validation;
  };

  const repair = new RepairBudget(generator, context);
  const tryRepair = async (code: string, problem: string): Promise<ValidationResult | null> => {
    report({ stage: 'repair', message: 'Asking for one correction' });
    const hooks = { signal, onToken: (n: number) => report({ stage: 'repair', message: `Writing a correction · ${n} characters` }) };
    let revised: string | null;
    try {
      revised = await timed('generation', () => repair.attempt(code, problem, hooks));
    } catch (error) {
      // A failed correction must not cost the user the tests that already work.
      if (!(error instanceof TestForgeError) || (error.code !== 'model' && error.code !== 'ollama')) throw error;
      log.push(`No correction was received: ${describeError(error)}`);
      return null;
    }
    if (revised === null) return null;
    repaired = true;
    dropped.length = 0; // Those belonged to the replaced draft.
    log.push('A repaired test file was requested and is validated from scratch.');
    return timed('verification', () => validate(revised));
  };

  report({ stage: 'generate', message: `Waiting for ${generator.label}` });
  const draft = await timed('generation', () =>
    generator.generate(context, baseline.missingLines.length, {
      signal,
      onToken: (n) => report({ stage: 'generate', message: `Writing tests · ${n} characters` }),
    }),
  );

  let validation = await timed('verification', () => validate(draft));
  if (!validation.ok) validation = (await tryRepair(draft, describeValidation(validation))) ?? validation;
  if (!validation.ok) {
    return result('failed', ['The generated test file was rejected before it ran.', ...validation.errors], validation);
  }

  const chosenFile = await proposeTestFile(input.root, input.file, baseline.qualname);
  testFile = chosenFile;
  const sandbox = await timed('verification', () => Sandbox.create(input.root, settings.sandboxExclude));
  try {
    const runOriginal = (code: string): Promise<OriginalRun> =>
      timed('verification', async () => {
        report({ stage: 'execute', message: 'Running the tests on the original code' });
        await sandbox.write(chosenFile, code);
        const options = { testFile: chosenFile, targetFile: input.file, timeoutMs: settings.testTimeoutMs, memoryMb: settings.memoryMb, signal };
        const first = await runTests(tools, sandbox, { ...options, hashSeed: 0, coverage: true });
        log.push(`Original code, run 1:\n${first.output}`);
        if (!repaired) {
          const outcomes = Object.values(first.report?.tests ?? {});
          firstRun ??= { passed: outcomes.filter((t) => t.outcome === 'passed').length, total: outcomes.length };
        }
        const problem = runProblem(first);
        if (problem) return { passing: new Set(), failing: failuresOf(first), problem: `${problem}\n${describeRun(first, options.timeoutMs)}`, coverage: [], durationMs: first.durationMs };
        const second = await runTests(tools, sandbox, { ...options, hashSeed: 1 });
        log.push(`Original code, run 2 (different hash seed):\n${second.output}`);
        const flaky = runProblem(second);
        const passedIn = (run: TestRun) => Object.entries(run.report?.tests ?? {}).filter(([, t]) => t.outcome === 'passed').map(([id]) => id);
        const again = new Set(passedIn(second));
        return {
          passing: new Set(passedIn(first).filter((id) => again.has(id))),
          failing: failuresOf(second),
          problem: flaky ? `The tests passed once and then failed, so they are not reliable.\n${describeRun(second, options.timeoutMs)}` : null,
          coverage: first.report?.coverage?.executed ?? [],
          durationMs: Math.max(first.durationMs, second.durationMs),
        };
      });

    let run = await runOriginal(validation.code);
    if (run.problem) {
      const revised = await tryRepair(validation.code, run.problem);
      if (revised && !revised.ok) {
        return result('failed', ['The repaired test file was rejected before it ran.', ...revised.errors], revised);
      }
      if (revised) {
        validation = revised;
        run = await runOriginal(validation.code);
      }
    }
    // Keep what holds up, and say what was removed. A test stops at its first wrong check,
    // so removing one can reveal the next. Every round runs again from scratch.
    for (let round = 0; run.problem && run.failing.length > 0 && round < MAX_TRIM_ROUNDS; round++) {
      const pruned = await timed('verification', () => validate(validation.code, run.failing));
      if (!pruned.ok) break;
      validation = pruned;
      run = await runOriginal(validation.code);
    }
    if (run.problem) {
      return result('failed', ['The tests do not pass on the original code.', run.problem.split('\n')[0]], validation);
    }
    if (run.passing.size === 0) return result('failed', ['Every generated test was skipped, so nothing was checked.'], validation);

    report({ stage: 'coverage', message: 'Measuring coverage' });
    const coverage = coverageDelta(baseline, run.coverage);

    const mutation = await timed('verification', () =>
      runMutationTesting(tools, sandbox, {
        targetFile: input.file,
        qualname: baseline.qualname,
        testFile: chosenFile,
        passing: run.passing,
        maxMutants: settings.maxMutants,
        concurrency: settings.concurrency,
        // Mutants get four times the normal duration, with a floor for slow machines.
        timeoutMs: Math.min(settings.testTimeoutMs, Math.max(10_000, run.durationMs * 4)),
        memoryMb: settings.memoryMb,
        signal,
        onProgress: (completed, total) => report({ stage: 'mutate', message: `Planted bugs tested: ${completed} of ${total}`, completed, total }),
      }),
    );
    const { verdict, reasons } = decide(coverage, mutation, settings.minimumMutationScore);
    if (dropped.length > 0) reasons.push(`Removed ${dropped.length} test(s) or check(s) that were wrong or checked nothing: ${dropped.slice(0, 5).map((d) => d.name).join('; ')}${dropped.length > 5 ? `; and ${dropped.length - 5} more (see the log)` : ''}.`);
    return result(verdict, reasons, validation, coverage, mutation);
  } finally {
    await sandbox.dispose();
  }
}

/** A new file next to the project's tests. Existing files are never reused. */
export async function proposeTestFile(root: string, file: string, qualname: string): Promise<string> {
  const isDirectory = (name: string) => fs.stat(path.join(root, name)).then((s) => s.isDirectory(), () => false);
  const folder = !(await isDirectory('tests')) && (await isDirectory('test')) ? 'test' : 'tests';
  const slug = (text: string) => text.replace(/\W+/g, '_').replace(/^_+|_+$/g, '').toLowerCase();
  const stem = `test_${slug(path.posix.basename(file, '.py'))}_${slug(qualname)}`;
  for (let n = 1; ; n++) {
    const candidate = `${folder}/${stem}${n === 1 ? '' : `_${n}`}.py`;
    if (!(await exists(path.join(root, candidate)))) return candidate;
  }
}

function runProblem(run: TestRun): string | null {
  if (run.timedOut) return 'The tests timed out.';
  if (!run.report) return 'The test process crashed.';
  if (run.report.violations.length > 0) return `The sandbox blocked an unsafe action: ${run.report.violations[0]}.`;
  if (run.report.collectionErrors.length > 0) return 'The test file could not be loaded.';
  if (failuresOf(run).length > 0) return `${failuresOf(run).length} test(s) failed.`;
  if (run.report.exitCode !== 0) return `pytest stopped with exit code ${run.report.exitCode}.`;
  if (!run.report.targetLoaded) return 'The tests did not import the project copy of the code under test.';
  if (run.report.coverageError) return `Coverage could not be measured: ${run.report.coverageError}`;
  return null;
}

function failuresOf(run: TestRun): Failure[] {
  const failed = Object.entries(run.report?.tests ?? {}).filter(([, test]) => test.outcome === 'failed' || test.outcome === 'error');
  return failed.map(([id, test]) => ({
    test: id.replace(/\[.*$/s, '').split('::').slice(1).join('::'),
    line: test.line ?? null,
    case: test.case ?? null,
  }));
}

/** Turn the evidence into a verdict with its reasons. */
export function decide(coverage: CoverageDelta, mutation: MutationSummary, minimumScore: number): { verdict: Verdict; reasons: string[] } {
  const reasons: string[] = [];
  let verdict: Verdict = 'verified';
  const weaken = (reason: string) => {
    verdict = 'weak';
    reasons.push(reason);
  };
  reasons.push('All kept tests pass on the original code, twice.');
  if (coverage.newlyCovered.length > 0) reasons.push(`Coverage of this function rises from ${coverage.before}% to ${coverage.after}%.`);
  else if (coverage.before === null) reasons.push('Line coverage can\'t measure this function.');
  else if (coverage.before === 100) reasons.push('The function was already fully covered, so coverage can\'t rise.');
  else weaken('The tests do not cover any new lines.');

  if (mutation.score === null) weaken('No planted bug could be tested, so there is no evidence that these tests catch defects.');
  else if (mutation.score < minimumScore) weaken(`Only ${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%). The minimum is ${minimumScore}%.`);
  else reasons.push(`${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%).`);
  if (mutation.survived > 0) reasons.push(`${mutation.survived} survived. Some may behave the same as the original, so check them before adding tests.`);
  if (mutation.timedOut > 0) reasons.push(`${mutation.timedOut} timed out and don't count toward the score.`);
  if (mutation.notSelected > 0) reasons.push(`${mutation.notSelected} more mutants were not run because of the limit.`);
  return { verdict, reasons };
}
