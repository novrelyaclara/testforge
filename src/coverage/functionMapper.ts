import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { CoverageDelta, CoverageReport, FunctionCoverage, FunctionOutline, TestForgeError } from '../types';
import { PythonTools, requirePackages } from '../utils/python';
import { runProcess } from '../utils/process';

/** Map an existing `coverage json` report onto functions. */
export function readCoverage(tools: PythonTools, root: string, reportFile: string): Promise<CoverageReport> {
  return tools.json<CoverageReport>('coverage_analyzer.py', ['report', '--root', root, '--coverage', reportFile]);
}

/** Functions in a piece of source, which may be an unsaved editor buffer. */
export async function outline(tools: PythonTools, source: string): Promise<FunctionOutline[]> {
  return (await tools.json<{ functions: FunctionOutline[] }>('coverage_analyzer.py', ['outline'], { input: source })).functions;
}

/**
 * Run the project's own tests under coverage.py and write a JSON report.
 * These are the user's tests, so they run in place like `pytest` would, but
 * coverage data and caches go to `outDir` to keep the project clean.
 */
export async function runCoverage(
  tools: PythonTools,
  root: string,
  outDir: string,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<{ reportFile: string; log: string; testsFailed: boolean }> {
  requirePackages(tools.python);
  await fs.mkdir(outDir, { recursive: true });
  const dataFile = path.join(outDir, 'coverage.data');
  const reportFile = path.join(outDir, 'coverage.json');
  await Promise.all([dataFile, reportFile].map((file) => fs.rm(file, { force: true })));
  const python = tools.python.executable;
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' };

  const tests = await runProcess(
    python,
    ['-m', 'coverage', 'run', `--data-file=${dataFile}`, '--source=.', '-m', 'pytest', '-q', '-p', 'no:cacheprovider'],
    { cwd: root, env, ...options },
  );
  const log = [tests.stdout, tests.stderr].filter(Boolean).join('\n').trim();
  if (tests.timedOut) {
    throw new TestForgeError(`Your test suite did not finish in ${options.timeoutMs / 1000} seconds. Raise "testforge.coverageTimeoutSeconds".`, 'coverage');
  }
  // pytest: 0 passed, 1 some failed, 5 no tests found. Each still yields coverage data.
  if (![0, 1, 5].includes(tests.code ?? -1)) {
    throw new TestForgeError(`pytest could not run your tests (exit code ${tests.code}).\n${log.slice(-2000)}`, 'coverage');
  }
  const report = await runProcess(
    python,
    ['-m', 'coverage', 'json', '--ignore-errors', `--data-file=${dataFile}`, '-o', reportFile],
    { cwd: root, env, timeoutMs: 120_000, signal: options.signal },
  );
  if (report.code !== 0 && !(await exists(reportFile))) {
    throw new TestForgeError(`coverage.py could not write a report: ${(report.stdout + report.stderr).trim()}`, 'coverage');
  }
  return { reportFile, log, testsFailed: tests.code === 1 };
}

export async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

function percent(hit: number, total: number): number | null {
  return total === 0 ? null : Math.round((1000 * hit) / total) / 10;
}

/** Combine what the project's tests cover with what the generated tests cover. */
export function coverageDelta(baseline: FunctionCoverage, generated: Iterable<number>): CoverageDelta {
  const lines = [...baseline.executedLines, ...baseline.missingLines];
  const hit = new Set(generated);
  const newlyCovered = baseline.missingLines.filter((line) => hit.has(line));
  const stillMissing = baseline.missingLines.filter((line) => !hit.has(line));
  return {
    before: percent(baseline.executedLines.length, lines.length),
    after: percent(baseline.executedLines.length + newlyCovered.length, lines.length),
    newlyCovered,
    stillMissing,
    fileLines: [...hit],
  };
}
