import { TestGenerator, GenerationHooks } from '../ai/testGenerator';
import { TargetContext, ValidationResult } from '../types';
import { TestRun } from './testRunner';

/** Allows exactly one repair per function, whatever went wrong first. */
export class RepairBudget {
  private spent = false;

  constructor(
    private readonly generator: TestGenerator,
    private readonly context: TargetContext,
  ) {}

  /** A revised test file, or null if the attempt is used up or the source can't revise. */
  async attempt(code: string, problem: string, hooks: GenerationHooks): Promise<string | null> {
    if (this.spent) return null;
    this.spent = true;
    return this.generator.repair(this.context, code, problem, hooks);
  }
}

export function describeValidation(result: ValidationResult): string {
  return `The test file was rejected before running:\n${result.errors.map((error) => `- ${error}`).join('\n')}`;
}

/** What went wrong in a run, phrased for the model and for the log. */
export function describeRun(run: TestRun, timeoutMs: number): string {
  if (run.timedOut) return `The tests did not finish within ${timeoutMs / 1000} seconds.`;
  if (!run.report) return `The test process crashed.\n${run.output}`;
  if (run.report.collectionErrors.length > 0) return `The test file could not be loaded:\n${run.report.collectionErrors.join('\n')}`;
  const failures = Object.entries(run.report.tests)
    .filter(([, test]) => test.outcome === 'failed' || test.outcome === 'error')
    .map(([id, test]) => `${id}\n${test.traceback ?? test.message ?? ''}`);
  return failures.length > 0 ? `${failures.length} test(s) failed on the original code:\n\n${failures.join('\n\n')}` : run.output;
}
