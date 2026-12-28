import { MutationOperator } from '../types';

/** Names and plain-language explanations. The transformations live in python/mutation_runner.py. */
export const OPERATOR_INFO: Record<MutationOperator, { label: string; hint: string }> = {
  comparison: { label: 'Comparison', hint: 'Add a test exactly at the limit.' },
  boolean: { label: 'Boolean', hint: 'Add a test where only one of the conditions is true.' },
  arithmetic: { label: 'Arithmetic', hint: 'Assert the exact result with values where + and -, or * and /, differ.' },
  return: { label: 'Return value', hint: 'Assert the exact returned value on this path.' },
  boundary: { label: 'Boundary', hint: 'Test the values on both sides of this number.' },
};
