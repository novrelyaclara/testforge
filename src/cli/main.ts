import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { OllamaClient, pickModel, recommendedModel } from '../ai/ollamaClient';
import { FixedTestGenerator, OllamaTestGenerator, TestGenerator } from '../ai/testGenerator';
import { readCoverage, runCoverage } from '../coverage/functionMapper';
import { TestForgeError, VerificationResult } from '../types';
import { describeError } from '../utils/logger';
import { findPython, PythonTools } from '../utils/python';
import { PipelineSettings, verifyFunction } from '../verification/pipeline';
import { Measurement, renderMarkdown, summarize } from './report';

const REPO = path.resolve(__dirname, '..');
const SAMPLE = path.join(REPO, 'examples', 'sample_project');
const HAND_WRITTEN = 'Hand-written reference tests (no AI)';

const SETTINGS: PipelineSettings = {
  testTimeoutMs: 30_000, maxMutants: 40, concurrency: Math.min(4, os.availableParallelism()),
  memoryMb: 4096, minimumMutationScore: 70, sandboxExclude: [],
};

const USAGE = `Usage: node dist/cli.js <demo | benchmark | setup-ollama> [options]
  --project DIR   Python project to measure (default: the sample project)
  --model NAME    Ollama model (default: best installed coding model)
  --endpoint URL  Ollama address (default: http://localhost:11434)
  --reference     Use the hand-written sample tests instead of a model
  --limit N       Measure at most N functions
  --output DIR    Where the benchmark saves results (default: benchmark-results)`;

interface Options {
  project: string;
  model?: string;
  endpoint: string;
  reference: boolean;
  limit: number;
  output: string;
}

function referenceGenerator(): TestGenerator {
  return new FixedTestGenerator(HAND_WRITTEN, async (context) => {
    const file = path.join(REPO, 'examples', 'reference_tests', `${context.qualname}.py`);
    try {
      return await fs.readFile(file, 'utf8');
    } catch (error) {
      throw new TestForgeError(`There are no hand-written tests for ${context.qualname}: ${describeError(error)}`, 'internal');
    }
  });
}

async function ollamaGenerator(options: Options): Promise<TestGenerator> {
  const client = new OllamaClient(options.endpoint);
  if ((await client.version()) === null) throw new TestForgeError(`Ollama is not running at ${options.endpoint}. Run "npm run setup:ollama".`, 'ollama');
  const model = options.model ?? pickModel(await client.models())?.name;
  if (!model) throw new TestForgeError(`Ollama has no coding model. Run "ollama pull ${recommendedModel()}".`, 'model');
  return new OllamaTestGenerator(client, model, { timeoutMs: 600_000, contextLength: 8192 });
}

/** Measure every function that still has uncovered lines. */
async function measure(
  options: Options, generator: TestGenerator, save: (measurement: Measurement) => Promise<void> = async () => {},
): Promise<Measurement> {
  const python = await findPython(options.project);
  const tools = new PythonTools(python, path.join(REPO, 'python'));
  console.log(`Python ${python.version} at ${python.executable}\nTests from: ${generator.label}\n`);

  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'testforge-coverage-'));
  try {
    const { reportFile } = await runCoverage(tools, options.project, output, { timeoutMs: 300_000 });
    const coverage = await readCoverage(tools, options.project, reportFile);
    const targets = coverage.files
      .flatMap((file) => file.functions.filter((f) => f.missingLines.length > 0).map((baseline) => ({ file: file.path, baseline })))
      .slice(0, options.limit);
    console.log(`Coverage now: ${coverage.percent}%. ${targets.length} function(s) with uncovered lines.\n`);

    const measurement: Measurement = {
      source: generator.label, project: path.basename(options.project), python: python.version, coverage, results: [], unanswered: [],
    };
    for (const { file, baseline } of targets) {
      const started = performance.now();
      try {
        const result = await verifyFunction({ tools, root: options.project, file, baseline, generator, settings: SETTINGS });
        measurement.results.push(result);
        printResult(result);
      } catch (error) {
        // One stuck reply is a result about the model. Losing Ollama altogether ends the run.
        const fromModel = error instanceof TestForgeError && (error.code === 'model' || error.code === 'ollama');
        if (!fromModel || (await new OllamaClient(options.endpoint).version()) === null) throw error;
        const seconds = Math.round((performance.now() - started) / 1000);
        measurement.unanswered.push({ file, qualname: baseline.qualname, reason: error.message, seconds });
        console.log(`NO REPLY  ${baseline.qualname}  (${file})\n          ${error.message}`);
      }
      await save(measurement);
    }
    return measurement;
  } finally {
    await fs.rm(output, { recursive: true, force: true });
  }
}

function printResult(result: VerificationResult): void {
  const { mutation, coverage } = result;
  console.log(`${result.verdict.toUpperCase().padEnd(9)} ${result.qualname}  (${result.file})`);
  if (!mutation || !coverage) {
    result.reasons.forEach((reason) => console.log(`          ${reason}`));
    return;
  }
  console.log(`          ${result.tests.length} tests · coverage ${coverage.before}% → ${coverage.after}% · mutants: ${mutation.killed} killed, ${mutation.survived} survived, ${mutation.timedOut} timed out, ${mutation.invalid} invalid · score ${mutation.score ?? 'n/a'}%`);
  for (const mutant of mutation.mutants.filter((m) => m.status === 'survived')) {
    console.log(`          survived, line ${mutant.line}: ${mutant.original}  →  ${mutant.mutated}`);
  }
}

async function demo(options: Options): Promise<void> {
  let generator: TestGenerator;
  if (options.reference) generator = referenceGenerator();
  else {
    try {
      generator = await ollamaGenerator(options);
    } catch (error) {
      if (!(error instanceof TestForgeError) || options.model || options.project !== SAMPLE) throw error;
      console.log(`${error.message}\nUsing hand-written sample tests instead. No AI is involved in this run,\nbut the sandbox, coverage and mutation results below are real.\n`);
      generator = referenceGenerator();
    }
  }
  const measurement = await measure(options, generator);
  console.log(`\n${renderMarkdown(measurement)}`);
}

async function benchmark(options: Options): Promise<void> {
  const generator = options.reference ? referenceGenerator() : await ollamaGenerator(options);
  const folder = options.output;
  await fs.mkdir(folder, { recursive: true });
  const created = new Date().toISOString();
  const name = `${created.replace(/[:.]/g, '-')}${options.reference ? '-reference' : ''}`;
  const machine = { platform: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model, cores: os.availableParallelism(), memoryGb: Math.round(os.totalmem() / 1024 ** 3) };
  // Saved after every function, so stopping early keeps what was measured.
  const measurement = await measure(options, generator, async (partial) => {
    const { results, unanswered } = partial;
    await fs.writeFile(path.join(folder, `${name}.json`), JSON.stringify({ created, machine, settings: SETTINGS, summary: summarize(partial), results, unanswered }, null, 2));
    await fs.writeFile(path.join(folder, `${name}.md`), renderMarkdown(partial));
  });
  console.log(`\n${renderMarkdown(measurement)}\nSaved to ${path.relative(process.cwd(), folder)}/${name}.md and .json`);
}

async function setupOllama(options: Options): Promise<void> {
  const client = new OllamaClient(options.endpoint);
  const version = await client.version();
  if (version === null) {
    throw new TestForgeError(`Nothing is answering at ${options.endpoint}. Install Ollama from https://ollama.com/download, start it, and run this again.`, 'ollama');
  }
  console.log(`Ollama ${version} is running.`);
  const installed = pickModel(await client.models());
  if (installed && !options.model) {
    console.log(`Coding model ready: ${installed.name}`);
    return;
  }
  const model = options.model ?? recommendedModel();
  console.log(`Downloading ${model}. This is several gigabytes.`);
  const code = await new Promise<number | null>((resolve, reject) => {
    spawn('ollama', ['pull', model], { stdio: 'inherit' }).on('error', reject).on('close', resolve);
  });
  if (code !== 0) throw new TestForgeError(`"ollama pull ${model}" failed with exit code ${code}.`, 'model');
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      project: { type: 'string' }, model: { type: 'string' }, endpoint: { type: 'string' },
      reference: { type: 'boolean', default: false }, limit: { type: 'string' }, output: { type: 'string' },
    },
  });
  const limit = values.limit === undefined ? Infinity : Number(values.limit);
  if (Number.isNaN(limit) || limit < 1) throw new TestForgeError('--limit must be a positive number.', 'internal');
  const options: Options = {
    project: path.resolve(values.project ?? SAMPLE),
    model: values.model,
    endpoint: values.endpoint ?? 'http://localhost:11434',
    reference: values.reference,
    limit,
    output: path.resolve(values.output ?? path.join(REPO, 'benchmark-results')),
  };
  const commands: Record<string, (options: Options) => Promise<void>> = { demo, benchmark, 'setup-ollama': setupOllama };
  const command = commands[positionals[0]];
  if (!command) throw new TestForgeError(USAGE, 'internal');
  await command(options);
}

main().catch((error: unknown) => {
  console.error(describeError(error));
  process.exitCode = 1;
});
