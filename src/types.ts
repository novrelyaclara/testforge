/** Shapes shared by the extension host, the command-line tools and the webviews. */

export interface FunctionOutline {
  qualname: string;
  className: string | null;
  line: number;
  startLine: number;
  endLine: number;
  /** Structural hash: unchanged when a function only moves or is re-commented. */
  hash: string;
}

export interface FunctionCoverage extends FunctionOutline {
  executedLines: number[];
  missingLines: number[];
  /** null when line coverage can't measure the function. */
  percent: number | null;
}

export interface FileCoverage {
  path: string;
  percent: number | null;
  executedLines: number[];
  missingLines: number[];
  stale: boolean;
  functions: FunctionCoverage[];
}

export interface CoverageReport {
  coverageVersion: string | null;
  timestamp: string | null;
  percent: number | null;
  coveredLines: number;
  totalLines: number;
  files: FileCoverage[];
  problems: { file: string; message: string }[];
}

export interface TargetContext {
  module: string;
  importStatement: string;
  qualname: string;
  functionName: string;
  className: string | null;
  isAsync: boolean;
  decorators: string[];
  targetSource: string;
  classSource: string | null;
  imports: string[];
  helpers: string[];
  /** Inputs on either side of each comparison, in words. */
  limits: string[];
  hash: string;
}

export interface DroppedTest {
  name: string;
  reason: string;
}

export interface ValidationResult {
  ok: boolean;
  code: string;
  tests: string[];
  errors: string[];
  dropped: DroppedTest[];
}

export type MutationOperator = 'comparison' | 'boolean' | 'arithmetic' | 'return' | 'boundary';

export interface GeneratedMutant {
  id: number;
  operator: MutationOperator;
  description: string;
  line: number;
  original: string;
  mutated: string;
  file: string;
}

export type MutantStatus = 'killed' | 'survived' | 'timeout' | 'invalid';

export interface MutantResult extends Omit<GeneratedMutant, 'file'> {
  status: MutantStatus;
  /** Test that killed the mutant. */
  killedBy: string | null;
  /** Failing assertion, or why the mutant could not be judged. */
  detail: string | null;
  durationMs: number;
}

export interface MutationSummary {
  /** Valid mutants the operators produced, before the configured limit. */
  generated: number;
  notSelected: number;
  killed: number;
  survived: number;
  timedOut: number;
  invalid: number;
  /** Mutants that ran to completion: killed + survived. */
  valid: number;
  /** killed / valid x 100, or null when nothing could be judged. */
  score: number | null;
  mutants: MutantResult[];
}

export type Verdict = 'verified' | 'weak' | 'failed';

export interface CoverageDelta {
  before: number | null;
  after: number | null;
  newlyCovered: number[];
  stillMissing: number[];
  /** Every line of the target file the tests ran, including lines outside the function. */
  fileLines: number[];
}

export interface VerificationResult {
  verdict: Verdict;
  reasons: string[];
  file: string;
  qualname: string;
  functionHash: string;
  /** "Ollama · model" or the name of a hand-written source. Never implied. */
  source: string;
  /** Where the tests will be saved if accepted, relative to the project. Null if they never ran. */
  testFile: string | null;
  code: string | null;
  tests: string[];
  dropped: DroppedTest[];
  repaired: boolean;
  /** How the untouched first draft did on the original code. Null if it was rejected before running. */
  firstRun: { passed: number; total: number } | null;
  coverage: CoverageDelta | null;
  mutation: MutationSummary | null;
  log: string;
  generationMs: number;
  verificationMs: number;
}

export type Stage = 'context' | 'generate' | 'validate' | 'execute' | 'repair' | 'coverage' | 'mutate' | 'done';

export interface Progress {
  stage: Stage;
  message: string;
  completed?: number;
  total?: number;
}

export class TestForgeError extends Error {
  constructor(
    message: string,
    readonly code: 'python' | 'packages' | 'ollama' | 'model' | 'sandbox' | 'coverage' | 'cancelled' | 'internal',
  ) {
    super(message);
    this.name = 'TestForgeError';
  }
}
