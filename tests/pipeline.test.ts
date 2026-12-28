import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { before, after, test } from 'node:test';
import { OllamaClient } from '../src/ai/ollamaClient';
import { OllamaTestGenerator } from '../src/ai/testGenerator';
import { outline, readCoverage, runCoverage } from '../src/coverage/functionMapper';
import { CoverageReport, Progress, VerificationResult } from '../src/types';
import { findPython, PythonTools } from '../src/utils/python';
import { runProcess } from '../src/utils/process';
import { PipelineSettings, verifyFunction } from '../src/verification/pipeline';
import { asReply, Reply, startFakeOllama } from './support/fakeOllama';

// Real Python, pytest, coverage.py and mutants. Only the model's replies are scripted.
const REPO = path.resolve(__dirname, '..', '..');
const settings: PipelineSettings = { testTimeoutMs: 20_000, maxMutants: 40, concurrency: 2, memoryMb: 4096, minimumMutationScore: 70, sandboxExclude: [] };

let root: string;
let scratch: string;
let tools: PythonTools;
let report: CoverageReport;

const reference = (name: string) => fs.readFile(path.join(REPO, 'examples', 'reference_tests', `${name}.py`), 'utf8');

async function fingerprint(folder: string): Promise<string> {
  const hash = createHash('sha256');
  const names = (await fs.readdir(folder, { recursive: true })).sort();
  for (const name of names) {
    const file = path.join(folder, name);
    hash.update(name);
    if ((await fs.stat(file)).isFile()) hash.update(await fs.readFile(file));
  }
  return hash.digest('hex');
}

async function leftovers(): Promise<string[]> {
  return (await fs.readdir(os.tmpdir())).filter((name) => /^testforge-(?!test-)/.test(name)).sort();
}

interface Run { result: VerificationResult; stages: string[]; requests: number; prompts: string[] }

async function verify(qualname: string, replies: Reply[], options: Partial<PipelineSettings> = {}): Promise<Run> {
  const server = await startFakeOllama(replies);
  const stages: string[] = [];
  const beforeRun = await fingerprint(root);
  const temporary = await leftovers();
  try {
    const file = report.files.find((f) => f.functions.some((fn) => fn.qualname === qualname))!;
    const result = await verifyFunction({
      tools, root, file: file.path, baseline: file.functions.find((f) => f.qualname === qualname)!,
      generator: new OllamaTestGenerator(new OllamaClient(server.url), 'scripted', { timeoutMs: 10_000, contextLength: 2048 }),
      settings: { ...settings, ...options },
      onProgress: (p: Progress) => stages.at(-1) !== p.stage && stages.push(p.stage),
    });
    return { result, stages, requests: server.requests.length, prompts: server.requests.map((r) => r.messages.at(-1)!.content) };
  } finally {
    await server.close();
    assert.equal(await fingerprint(root), beforeRun, 'the project must never change');
    assert.deepEqual(await leftovers(), temporary, 'temporary folders must be removed');
  }
}

before(async () => {
  scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'testforge-test-'));
  root = path.join(scratch, 'project');
  const sample = path.join(REPO, 'examples', 'sample_project');
  await fs.cp(sample, root, { recursive: true, filter: (source) => !/\.venv|__pycache__/.test(source) });
  tools = new PythonTools(await findPython(sample), path.join(REPO, 'python'));
  const { reportFile } = await runCoverage(tools, root, path.join(scratch, 'coverage'), { timeoutMs: 60_000 });
  report = await readCoverage(tools, root, reportFile);
});
after(() => fs.rm(scratch, { recursive: true, force: true }));

test('coverage run finds uncovered functions and leaves the project clean', async () => {
  const functions = Object.fromEntries(report.files.flatMap((f) => f.functions).map((f) => [f.qualname, f.percent]));
  assert.equal(functions.subtotal, 100);
  assert.equal(functions.bulk_discount, 0);
  assert.equal(functions['Inventory.remove'], 0);
  assert.equal(functions.clamp, 0, 'files that no test imports are reported too');
  assert.deepEqual((await fs.readdir(root)).sort(), ['README.md', 'pyproject.toml', 'shopkit', 'tests']);
});

test('good tests are verified end to end', async () => {
  const { result, stages, requests } = await verify('bulk_discount', [asReply(await reference('bulk_discount'))]);
  assert.equal(result.verdict, 'verified');
  assert.deepEqual([result.coverage?.before, result.coverage?.after], [0, 100]);
  assert.equal(result.mutation?.score, 100);
  assert.ok(result.mutation!.valid >= 10);
  assert.ok(result.mutation!.mutants.every((m) => m.status !== 'killed' || (m.killedBy && m.detail)));
  assert.equal(result.testFile, 'tests/test_pricing_bulk_discount.py');
  assert.equal(result.repaired, false);
  assert.equal(requests, 1);
  assert.deepEqual(stages, ['context', 'generate', 'validate', 'execute', 'coverage', 'mutate', 'done']);
});

test('equivalent mutants survive and lower the score', async () => {
  const { result } = await verify('clamp', [asReply(await reference('clamp'))]);
  const survivors = result.mutation!.mutants.filter((m) => m.status === 'survived').map((m) => m.description).sort();
  assert.deepEqual(survivors, ['< → <=', '> → >=']);
  assert.equal(result.verdict, 'weak');
});

test('tests that only run the code are exposed by surviving mutants', async () => {
  const code = 'from shopkit.pricing import bulk_discount\n\ndef test_runs():\n    for q in (1, 10, 50):\n        assert bulk_discount(q, 2.0) > 0\n';
  const { result } = await verify('bulk_discount', [asReply(code)]);
  assert.equal(result.verdict, 'weak');
  assert.ok(result.coverage!.after! > 80, 'coverage alone looks good');
  assert.ok(result.mutation!.score! < 70);
});

test('a wrong expectation gets one repair, validated from scratch', async () => {
  const good = await reference('clamp');
  const wrong = good.replace('clamp(5, 0, 10) == 5', 'clamp(5, 0, 10) == 6');
  const { result, requests, prompts, stages } = await verify('clamp', [asReply(wrong), asReply(good)]);
  assert.equal(requests, 2);
  assert.match(prompts[1], /assert 5 == 6/, 'the model sees the traceback');
  assert.equal(result.repaired, true);
  assert.deepEqual(result.firstRun, { passed: 3, total: 4 });
  assert.equal(result.tests.length, 4);
  assert.ok(stages.includes('repair'));
});

test('if the repair is still wrong, only failing tests are removed, and that is reported', async () => {
  const wrong = (await reference('clamp')).replace('clamp(5, 0, 10) == 5', 'clamp(5, 0, 10) == 6');
  const { result, requests } = await verify('clamp', [asReply(wrong), asReply(wrong)]);
  assert.equal(requests, 2, 'never a second repair');
  assert.deepEqual(result.dropped, [{ name: 'test_inside_range', reason: 'failed on the original code' }]);
  assert.ok(!result.code!.includes('test_inside_range'));
  assert.match(result.reasons.join(' '), /Removed 1 test\(s\) or check\(s\)/);
});

// Real answers from a small model, so this measures salvage on mistakes that models really make.
test('correct parts of real, partly wrong model output are kept', async () => {
  const recorded = (name: string) => fs.readFile(path.join(REPO, 'tests', 'fixtures', 'model_output', `${name}.py`), 'utf8');
  for (const name of ['Inventory.needs_reorder', 'shipping_cost', 'is_valid_sku']) {
    const reply = asReply(await recorded(name));
    const { result } = await verify(name, [reply, reply]);
    assert.notEqual(result.verdict, 'failed', `${name}: ${result.reasons.join(' ')}`);
    assert.ok(result.mutation!.killed > 0, name);
    assert.ok(result.dropped.length > 0, name);
  }
  const hopeless = asReply(await recorded('Inventory.remove'));
  assert.equal((await verify('Inventory.remove', [hopeless, hopeless])).result.verdict, 'failed', 'nothing in it is right');
});

test('a stuck correction keeps the tests that already work', async () => {
  const wrong = (await reference('clamp')).replace('clamp(5, 0, 10) == 5', 'clamp(5, 0, 10) == 6');
  const { result } = await verify('clamp', [asReply(wrong), 'endless']);
  assert.equal(result.tests.length, 3);
  assert.equal(result.repaired, false);
  assert.match(result.log, /No correction was received/);
});

test('one stuck reply does not stop the benchmark or lose results', async (t) => {
  const server = await startFakeOllama(['endless', 'endless', asReply(await reference('Inventory.needs_reorder'))]);
  t.after(() => server.close());
  const output = path.join(scratch, 'results');
  const { code, stdout, stderr } = await runProcess(
    process.execPath,
    [path.join(REPO, 'dist', 'cli.js'), 'benchmark', '--project', root, '--endpoint', server.url, '--limit', '2', '--output', output],
    // The copied project has no .venv, so put the test environment first on PATH.
    { timeoutMs: 60_000, env: { ...process.env, PATH: [path.dirname(tools.python.executable), process.env.PATH].join(path.delimiter) } },
  );
  assert.equal(code, 0, stderr);
  assert.match(stdout, /NO REPLY {2}Inventory\.remove/);
  assert.match(stdout, /VERIFIED {2}Inventory\.needs_reorder/);
  const saved = (await fs.readdir(output)).find((name) => name.endsWith('.json'))!;
  const { summary } = JSON.parse(await fs.readFile(path.join(output, saved), 'utf8'));
  assert.deepEqual([summary.functions, summary.unanswered, summary.verified], [2, 1, 1]);
});

test('unsafe code is rejected before it runs', async () => {
  const unsafe = asReply('import subprocess\nfrom shopkit.validation import clamp\n\ndef test_x():\n    subprocess.run(["true"])\n    assert clamp(1, 0, 2) == 1\n');
  const { result, stages } = await verify('clamp', [unsafe, unsafe]);
  assert.equal(result.verdict, 'failed');
  assert.match(result.reasons.join(' '), /subprocess/);
  assert.equal(result.testFile, null);
  assert.ok(!stages.includes('execute'));
});

test('the sandbox blocks writes that static checks can\'t see', async () => {
  const target = path.join(scratch, 'escaped.txt');
  const sneaky = asReply(`import pathlib\nfrom shopkit.validation import clamp\n\ndef test_x():\n    pathlib.Path(${JSON.stringify(target)}).write_text("x")\n    assert clamp(1, 0, 2) == 1\n`);
  const { result } = await verify('clamp', [sneaky, sneaky]);
  assert.equal(result.verdict, 'failed');
  assert.match(result.log, /outside the sandbox/);
  await assert.rejects(fs.access(target));
});

test('endless tests are stopped', async () => {
  const endless = asReply('from shopkit.validation import clamp\n\ndef test_x():\n    while clamp(1, 0, 2) == 1:\n        pass\n    assert clamp(1, 0, 2) == 2\n');
  const { result } = await verify('clamp', [endless, endless], { testTimeoutMs: 3000 });
  assert.equal(result.verdict, 'failed');
  assert.match(result.reasons.join(' '), /timed out/);
});

test('a garbled reply is asked for again, without using up the repair', async () => {
  const { result, requests } = await verify('clamp', ['{"test_code": "x', asReply(await reference('clamp'))]);
  assert.equal(requests, 2);
  assert.equal(result.repaired, false);
  assert.equal(result.coverage?.after, 100);
});

test('a runaway reply gets one shorter retry', async () => {
  const { result, prompts } = await verify('bulk_discount', ['endless', asReply(await reference('bulk_discount'))]);
  assert.equal(result.verdict, 'verified');
  assert.match(prompts[1], /at most 6 short tests/);
});

test('the prompt names the exact limits of the function', async () => {
  const { prompts } = await verify('bulk_discount', [asReply(await reference('bulk_discount'))]);
  for (const points of ['-1, 0, 1', '9, 10, 11', '49, 50, 51']) assert.ok(prompts[0].includes(points), points);
});

test('the mutant limit is respected and disclosed', async () => {
  const { result } = await verify('bulk_discount', [asReply(await reference('bulk_discount'))], { maxMutants: 4 });
  assert.equal(result.mutation!.mutants.length, 4);
  assert.equal(result.mutation!.notSelected, result.mutation!.generated - 4);
  assert.match(result.reasons.join(' '), /were not run because of the limit/);
});

test('outline ignores comments and movement but notices real edits', async () => {
  const hash = async (source: string) => (await outline(tools, source))[0].hash;
  const original = await hash('def f(x):\n    return x + 1\n');
  assert.equal(await hash('\n\n# note\ndef f(x):\n    # why\n    return x + 1\n'), original);
  assert.notEqual(await hash('def f(x):\n    return x + 2\n'), original);
});
