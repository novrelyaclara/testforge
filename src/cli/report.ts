import { CoverageReport, VerificationResult } from '../types';

export interface Measurement {
  source: string;
  project: string;
  python: string;
  coverage: CoverageReport;
  results: VerificationResult[];
  /** Functions for which the model never gave a usable reply. */
  unanswered: { file: string; qualname: string; reason: string; seconds: number }[];
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const ratio = (part: number, whole: number) => (whole === 0 ? null : Math.round((1000 * part) / whole) / 10);

/** Totals computed only from recorded results. */
export function summarize({ source, project, python, coverage, results, unanswered }: Measurement) {
  const mutations = results.flatMap((r) => (r.mutation ? [r.mutation] : []));
  const ran = results.flatMap((r) => (r.firstRun ? [r.firstRun] : []));
  // Failed results never reach the project, so their coverage doesn't count.
  const gained = sum(coverage.files.map((file) => {
    const hit = new Set(results.filter((r) => r.file === file.path).flatMap((r) => r.coverage?.fileLines ?? []));
    return file.missingLines.filter((line) => hit.has(line)).length;
  }));
  const killed = sum(mutations.map((m) => m.killed));
  const valid = sum(mutations.map((m) => m.valid));
  return {
    source,
    project,
    python,
    functions: results.length + unanswered.length,
    unanswered: unanswered.length,
    verified: results.filter((r) => r.verdict === 'verified').length,
    weak: results.filter((r) => r.verdict === 'weak').length,
    failed: results.filter((r) => r.verdict === 'failed').length,
    rejectedBeforeRunning: results.length - ran.length,
    keptTests: sum(results.filter((r) => r.verdict !== 'failed').map((r) => r.tests.length)),
    firstDraftTests: sum(ran.map((r) => r.total)),
    firstDraftPassRate: ratio(sum(ran.map((r) => r.passed)), sum(ran.map((r) => r.total))),
    repaired: results.filter((r) => r.repaired).length,
    coverageBefore: coverage.percent,
    coverageAfter: ratio(coverage.coveredLines + gained, coverage.totalLines),
    validMutants: valid,
    killedMutants: killed,
    timedOutMutants: sum(mutations.map((m) => m.timedOut)),
    invalidMutants: sum(mutations.map((m) => m.invalid)),
    mutationScore: ratio(killed, valid),
    averageGenerationMs: Math.round(sum(results.map((r) => r.generationMs)) / Math.max(1, results.length)),
    averageVerificationMs: Math.round(sum(results.map((r) => r.verificationMs)) / Math.max(1, results.length)),
  };
}

export function renderMarkdown(measurement: Measurement): string {
  const s = summarize(measurement);
  const usesModel = s.source.startsWith('Ollama');
  const percent = (value: number | null) => (value === null ? 'n/a' : `${value}%`);
  const rows: [string, string][] = [
    ['Tests from', s.source],
    ['Project', `${s.project} (Python ${s.python})`],
    ['Functions', `${s.functions}: ${s.verified} verified, ${s.weak} weak, ${s.failed} failed, ${s.unanswered} without a usable reply`],
    ['Test cases in first drafts', String(s.firstDraftTests)],
    ['Pass rate of first drafts on original code', percent(s.firstDraftPassRate)],
    ['Drafts rejected before running', String(s.rejectedBeforeRunning)],
    ['Functions that needed a repair', String(s.repaired)],
    ['Test functions kept', String(s.keptTests)],
    ['Project coverage', `${percent(s.coverageBefore)} → ${percent(s.coverageAfter)}`],
    ['Valid mutants', String(s.validMutants)],
    ['Killed mutants', String(s.killedMutants)],
    ['Timed out / invalid (not scored)', `${s.timedOutMutants} / ${s.invalidMutants}`],
    ['Mutation score', percent(s.mutationScore)],
    ['Average generation time', usesModel ? `${(s.averageGenerationMs / 1000).toFixed(1)} s` : 'n/a (no model used)'],
    ['Average verification time', `${(s.averageVerificationMs / 1000).toFixed(1)} s`],
  ];
  return ['| Metric | Result |', '| --- | --- |', ...rows.map(([name, value]) => `| ${name} | ${value} |`), ''].join('\n');
}
