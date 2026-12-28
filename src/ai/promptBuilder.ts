import { TargetContext } from '../types';
import { ChatMessage } from './ollamaClient';

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    behaviours: { type: 'array', items: { type: 'string' } },
    test_code: { type: 'string' },
  },
  required: ['behaviours', 'test_code'],
};

const SYSTEM = `You write pytest unit tests for existing Python code.
Your tests are checked by mutation testing: small bugs are planted in the function, and your tests must fail on them.

Rules:
- Work out each expected value from the source code. Assert exact results with ==, or pytest.approx for floats.
- For every comparison, test just below, exactly at and just above the limit.
- For every branch and every "and"/"or" condition, include a test where only that condition decides the result.
- Check exceptions with pytest.raises.
- Import the code under test with the given import statement. Never copy, redefine, patch or mock it.
- Use only pytest, the standard library and the project's own modules. No files, network, subprocesses or environment access.
- Write at most 12 short test functions, each checking something different.
- New objects start in the state their constructor gives them. First bring them into the state a test needs, using their own methods.
- Write small test functions named test_<behaviour>. At the top level use only imports, constants, fixtures and tests.
- The code describes current behaviour. Test what it does, even if it looks wrong.

Reply with JSON: "behaviours" is a short list of what you test, "test_code" is the complete Python test file.`;

function block(title: string, code: string): string {
  return `## ${title}\n\`\`\`python\n${code}\n\`\`\``;
}

export function buildPrompt(context: TargetContext, missingLines: number): ChatMessage[] {
  const parts = [`Write pytest tests for \`${context.qualname.replace(/#\d+$/, '')}\` in module \`${context.module}\`.`];
  parts.push(block('Import statement to use', context.importStatement));
  if (context.imports.length) parts.push(block("The module's imports", context.imports.join('\n')));
  if (context.helpers.length) parts.push(block('Definitions it relies on (same module)', context.helpers.join('\n\n')));
  if (context.classSource) parts.push(block('The class it belongs to', context.classSource));
  parts.push(block('Code under test', context.targetSource));
  if (context.limits.length) {
    parts.push(`## Limits to test\nCover each of these with exact expected results. Skip values the function can't receive.\n${context.limits.map((limit) => `- ${limit}`).join('\n')}`);
  }
  const notes: string[] = [];
  if (context.decorators.length) notes.push(`It is decorated with ${context.decorators.map((d) => `@${d}`).join(', ')}.`);
  if (context.isAsync) notes.push('It is async. Call it with asyncio.run(...) inside normal test functions.');
  if (missingLines > 0) notes.push(`${missingLines} of its lines are not covered yet. Reach all of them.`);
  if (notes.length) parts.push(notes.join('\n'));
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: parts.join('\n\n') },
  ];
}

export function buildRepairPrompt(context: TargetContext, code: string, problem: string): ChatMessage[] {
  const [system, user] = buildPrompt(context, 0);
  return [
    system,
    user,
    { role: 'assistant', content: JSON.stringify({ behaviours: [], test_code: code }) },
    {
      role: 'user',
      content: `These tests did not work:\n\n${problem.slice(-6000)}\n\nThe code under test is correct and must not change. Fix the tests: re-derive each wrong expected value from the source. Keep the assertions exact. Reply with the complete corrected test file in the same JSON format.`,
    },
  ];
}
