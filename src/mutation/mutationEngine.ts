import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { GeneratedMutant, MutantResult, MutationSummary } from '../types';
import { PythonTools } from '../utils/python';
import { Sandbox } from '../verification/sandbox';
import { runTests, TestRun } from '../verification/testRunner';
import { scoreMutants } from './mutationScorer';

export interface MutationOptions {
  targetFile: string;
  qualname: string;
  testFile: string;
  /** Tests that passed on the original code. Only these can kill a mutant. */
  passing: ReadonlySet<string>;
  maxMutants: number;
  concurrency: number;
  timeoutMs: number;
  memoryMb: number;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
}

type Judgement = Pick<MutantResult, 'status' | 'killedBy' | 'detail'>;

/** Decide a mutant's fate from one test run. */
export function judge(run: TestRun, passing: ReadonlySet<string>): Judgement {
  const invalid = (detail: string): Judgement => ({ status: 'invalid', killedBy: null, detail });
  if (run.timedOut) return { status: 'timeout', killedBy: null, detail: 'The tests did not finish in time.' };
  const report = run.report;
  if (!report) return invalid(`The test process crashed. ${run.output.slice(-300)}`.trim());
  if (report.violations.length > 0) return invalid(`Blocked by the sandbox: ${report.violations[0]}`);
  if (report.collectionErrors.length > 0) return invalid(`The module no longer imports: ${report.collectionErrors[0].slice(-300)}`);
  if (!report.targetLoaded) return invalid('The mutated file was not the one that got imported.');
  for (const [id, test] of Object.entries(report.tests)) {
    if (test.outcome === 'failed' && passing.has(id)) {
      return { status: 'killed', killedBy: id.split('::').slice(1).join('::'), detail: test.message };
    }
  }
  // Without a failure, every test must have run again and passed. Otherwise there's no evidence either way.
  const complete = [...passing].every((id) => report.tests[id]?.outcome === 'passed');
  return complete ? { status: 'survived', killedBy: null, detail: null } : invalid('Some tests could not run against this mutant.');
}

/** Plant defects one at a time and see whether the tests notice. */
export async function runMutationTesting(tools: PythonTools, base: Sandbox, options: MutationOptions): Promise<MutationSummary> {
  const generated = await tools.json<{
    mutants: GeneratedMutant[];
    invalid: (Omit<GeneratedMutant, 'file' | 'id'> & { reason: string })[];
    generated: number;
    notSelected: number;
  }>(
    'mutation_runner.py',
    [
      '--file', path.join(base.root, options.targetFile),
      '--qualname', options.qualname,
      '--out', path.join(base.home, 'mutants'),
      '--limit', String(options.maxMutants),
    ],
    { signal: options.signal },
  );

  const results: MutantResult[] = new Array(generated.mutants.length);
  let next = 0;
  let completed = 0;
  options.onProgress?.(0, results.length);
  const worker = async (): Promise<void> => {
    while (next < generated.mutants.length) {
      const index = next++;
      const { file, ...mutant } = generated.mutants[index];
      const sandbox = await base.fork(`mutant-${mutant.id}`);
      try {
        await sandbox.write(options.targetFile, await fs.readFile(file, 'utf8'));
        const run = await runTests(tools, sandbox, { ...options, hashSeed: 0, failFast: true });
        results[index] = { ...mutant, ...judge(run, options.passing), durationMs: run.durationMs };
      } finally {
        await sandbox.dispose();
      }
      options.onProgress?.(++completed, results.length);
    }
  };
  // allSettled, so that no worker is still using the sandbox when an error surfaces.
  const workers = Array.from({ length: Math.min(options.concurrency, results.length) }, worker);
  const failed = (await Promise.allSettled(workers)).find((w): w is PromiseRejectedResult => w.status === 'rejected');
  if (failed) throw failed.reason;

  const uncompilable = generated.invalid.map((mutant, index): MutantResult => {
    const { reason, ...rest } = mutant;
    return { ...rest, id: generated.generated + index + 1, status: 'invalid', killedBy: null, detail: reason, durationMs: 0 };
  });
  return scoreMutants([...results, ...uncompilable], generated.generated, generated.notSelected);
}
