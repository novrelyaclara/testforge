import { TestForgeError } from '../types';

/** Pull the test file out of a model reply. Safety checks happen later, in Python. */
export function parseTestCode(reply: string): string {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  let code = text;
  const start = text.indexOf('{');
  if (start === 0 || /^```json/.test(text)) {
    const json = text.slice(start, text.lastIndexOf('}') + 1);
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch (error) {
      throw new TestForgeError(`The model's reply was not valid JSON: ${(error as Error).message}`, 'model');
    }
    const value = (parsed as { test_code?: unknown }).test_code;
    if (typeof value !== 'string') throw new TestForgeError('The model\'s reply had no "test_code".', 'model');
    code = value;
  }
  // Models sometimes wrap code in a Markdown fence, even inside JSON.
  const fence = /```(?:python|py)?[ \t]*\n([\s\S]*?)\n?```/.exec(code);
  code = (fence ? fence[1] : code).trim();
  if (!code) throw new TestForgeError('The model returned an empty test file.', 'model');
  return code;
}
