import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OllamaClient, pickModel, recommendedModel } from '../src/ai/ollamaClient';
import { buildPrompt, buildRepairPrompt } from '../src/ai/promptBuilder';
import { parseTestCode } from '../src/ai/responseParser';
import { TargetContext } from '../src/types';
import { startFakeOllama } from './support/fakeOllama';

const ask = { model: 'm', messages: [], format: {}, contextLength: 2048 };

test('parser reads structured JSON, fences inside it, and plain fenced code', () => {
  assert.equal(parseTestCode('{"behaviours": [], "test_code": "x = 1"}'), 'x = 1');
  assert.equal(parseTestCode(JSON.stringify({ test_code: '```python\nx = {"a": 1}\n```' })), 'x = {"a": 1}');
  assert.equal(parseTestCode('Here you go:\n```python\nx = {"a": 1}\n```\nEnjoy'), 'x = {"a": 1}');
  assert.equal(parseTestCode('<think>{hmm}</think>{"test_code": "y = 2"}'), 'y = 2');
});

test('parser rejects malformed replies with a reason', () => {
  assert.throws(() => parseTestCode('{"test_code": "x'), /not valid JSON/);
  assert.throws(() => parseTestCode('{"code": "x"}'), /no "test_code"/);
  assert.throws(() => parseTestCode('{"test_code": "  "}'), /empty/);
});

test('client streams a reply, including multi-byte text split across chunks', async (t) => {
  const text = 'é→✓ '.repeat(60);
  const server = await startFakeOllama([text]);
  t.after(() => server.close());
  let progress = 0;
  const reply = await new OllamaClient(server.url).chat({ ...ask, timeoutMs: 5000, onToken: (n) => (progress = n) });
  assert.equal(reply, text);
  assert.equal(progress, text.length);
});

test('client detects the server, and its absence', async (t) => {
  const server = await startFakeOllama([]);
  t.after(() => server.close());
  assert.equal(await new OllamaClient(server.url).version(), '0.0.0-test');
  assert.equal(await new OllamaClient('http://127.0.0.1:9').version(), null);
});

test('models that Ollama would forward to its cloud are never offered', async (t) => {
  const server = await startFakeOllama([], [
    { name: 'qwen3-coder:480b-cloud', size: 1 },
    { name: 'some-model:latest', size: 1, remote_host: 'https://ollama.com' },
    { name: 'codellama:7b', size: 9 },
  ]);
  t.after(() => server.close());
  assert.deepEqual((await new OllamaClient(server.url).models()).map((m) => m.name), ['codellama:7b']);
});

test('client reports server errors, timeouts and cancellation distinctly', async (t) => {
  const server = await startFakeOllama([{ status: 404, body: { error: 'model "m" not found' } }, 'hang', 'hang']);
  t.after(() => server.close());
  const client = new OllamaClient(server.url);
  await assert.rejects(client.chat({ ...ask, timeoutMs: 5000 }), { code: 'model', message: /not found/ });
  await assert.rejects(client.chat({ ...ask, timeoutMs: 100 }), { code: 'ollama', message: /did not finish/ });
  const controller = new AbortController();
  const pending = client.chat({ ...ask, timeoutMs: 5000, signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(pending, { code: 'cancelled' });
});

test('an address on another computer needs explicit permission', () => {
  assert.throws(() => new OllamaClient('http://example.com:11434'), /would leave it/);
  assert.throws(() => new OllamaClient('http://localhost.example.com'), /would leave it/);
  assert.doesNotThrow(() => new OllamaClient('http://192.168.1.5:11434', true));
  assert.doesNotThrow(() => new OllamaClient('localhost:11434'));
});

test('model choice prefers coding models and fits the recommendation to memory', () => {
  const model = (name: string, size: number) => ({ name, size, parameterSize: null });
  assert.equal(pickModel([model('llama3:8b', 5), model('qwen2.5-coder:3b', 2), model('qwen2.5-coder:7b', 5)])?.name, 'qwen2.5-coder:7b');
  assert.equal(pickModel([model('llama3:8b', 5)]), null);
  assert.equal(recommendedModel(32 * 1024 ** 3), 'qwen2.5-coder:7b');
  assert.equal(recommendedModel(8 * 1024 ** 3), 'qwen2.5-coder:3b');
});

test('prompts carry the source, context and failure', () => {
  const context: TargetContext = {
    module: 'pkg.mod', importStatement: 'from pkg.mod import f', qualname: 'f', functionName: 'f', className: null, isAsync: true,
    decorators: ['cache'], targetSource: 'async def f(): ...', classSource: null, imports: ['import math'], helpers: ['LIMIT = 3'], limits: ['`x > 3`: make `x` equal to each of 2, 3, 4'], hash: 'h',
  };
  const user = buildPrompt(context, 4)[1].content;
  for (const part of ['from pkg.mod import f', 'async def f()', 'import math', 'LIMIT = 3', '@cache', 'asyncio.run', 'each of 2, 3, 4', '4 of its lines']) {
    assert.ok(user.includes(part), part);
  }
  const repair = buildRepairPrompt(context, 'old code', 'E assert 1 == 2').at(-1)!.content;
  assert.match(repair, /assert 1 == 2/);
  assert.match(repair, /must not change/);
});
