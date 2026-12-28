import { MutantResult, MutationSummary } from '../types';

/**
 * Mutation score = killed / valid executed mutants x 100.
 *
 * Invalid mutants never count. Neither do timeouts: a planted bug that causes
 * an endless loop was probably noticed, but no test actually failed, so it is
 * shown separately instead of raising the score.
 */
export function scoreMutants(mutants: MutantResult[], generated: number, notSelected: number): MutationSummary {
  const count = (status: MutantResult['status']) => mutants.filter((mutant) => mutant.status === status).length;
  const killed = count('killed');
  const survived = count('survived');
  const valid = killed + survived;
  return {
    generated,
    notSelected,
    killed,
    survived,
    timedOut: count('timeout'),
    invalid: count('invalid'),
    valid,
    score: valid === 0 ? null : Math.round((1000 * killed) / valid) / 10,
    mutants,
  };
}
