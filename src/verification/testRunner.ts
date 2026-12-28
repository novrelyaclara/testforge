import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { TestForgeError } from '../types';
import { PythonTools } from '../utils/python';
import { runProcess } from '../utils/process';
import { Sandbox } from './sandbox';

export interface TestOutcome {
  outcome: 'passed' | 'failed' | 'error' | 'skipped';
  message: string | null;
  traceback: string | null;
  /** For failures: the last line reached in the test file, and the parametrize case. */
  line?: number | null;
  case?: number | null;
}

/** A failed test, named the way the validator names it. */
export interface Failure {
  test: string;
  line: number | null;
  case: number | null;
}

interface RunnerReport {
  exitCode: number;
  tests: Record<string, TestOutcome>;
  collectionErrors: string[];
  violations: string[];
  targetLoaded: boolean;
  coverage: { executed: number[]; missing: number[] } | null;
  coverageError?: string;
}

export interface TestRun {
  /** null if the run timed out or crashed before reporting. */
  report: RunnerReport | null;
  timedOut: boolean;
  output: string;
  durationMs: number;
}

export interface RunOptions {
  testFile: string;
  targetFile: string;
  timeoutMs: number;
  memoryMb: number;
  hashSeed: number;
  coverage?: boolean;
  failFast?: boolean;
  signal?: AbortSignal;
}

/** Variables Python and the OS need. Everything else, such as API keys, is withheld from tests. */
const PASSED_VARIABLES = ['PATH', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'TZ', 'LD_LIBRARY_PATH'];

function sandboxEnvironment(sandbox: Sandbox, tools: PythonTools, targetFile: string, hashSeed: number): NodeJS.ProcessEnv {
  const temporary = path.join(sandbox.root, '.testforge-tmp');
  const env: NodeJS.ProcessEnv = {};
  for (const name of PASSED_VARIABLES) if (process.env[name] !== undefined) env[name] = process.env[name];
  const paths = [sandbox.root, path.join(sandbox.root, 'src'), path.dirname(path.join(sandbox.root, targetFile))];
  return {
    ...env,
    HOME: temporary,
    USERPROFILE: temporary,
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
    PYTHONPATH: paths.join(path.delimiter),
    PYTHONHASHSEED: String(hashSeed),
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
    ...(tools.python.userBase ? { PYTHONUSERBASE: tools.python.userBase } : {}),
  };
}

/** Run one test file in a sandbox, in its own process. */
export async function runTests(tools: PythonTools, sandbox: Sandbox, options: RunOptions): Promise<TestRun> {
  await fs.mkdir(path.join(sandbox.root, '.testforge-tmp'), { recursive: true });
  // The report lives inside the project copy because the guard blocks writes elsewhere.
  const reportFile = path.join(sandbox.root, '.testforge-tmp', 'report.json');
  await fs.rm(reportFile, { force: true });
  const args = [
    path.join(tools.scripts, 'sandbox_runner.py'),
    '--root', sandbox.root,
    '--test', path.join(sandbox.root, options.testFile),
    '--target', path.join(sandbox.root, options.targetFile),
    '--report', reportFile,
    '--memory-mb', String(options.memoryMb),
    ...(options.coverage ? ['--coverage'] : []),
    ...(options.failFast ? ['--fail-fast'] : []),
  ];
  const result = await runProcess(tools.python.executable, args, {
    cwd: sandbox.root,
    env: sandboxEnvironment(sandbox, tools, options.targetFile, options.hashSeed),
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    maxOutput: 512 * 1024,
  });
  let report: RunnerReport | null = null;
  if (!result.timedOut) {
    try {
      report = JSON.parse(await fs.readFile(reportFile, 'utf8')) as RunnerReport;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new TestForgeError(`The test runner wrote an unreadable report: ${(error as Error).message}`, 'internal');
      }
    }
  }
  // Real paths of temporary folders are noise in logs and prompts.
  const output = [result.stdout, result.stderr].join('\n').replaceAll(sandbox.root + path.sep, '').trim();
  return { report, timedOut: result.timedOut, output, durationMs: result.durationMs };
}
