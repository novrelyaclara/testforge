"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/extension.ts
var extension_exports = {};
__export(extension_exports, {
  activate: () => activate
});
module.exports = __toCommonJS(extension_exports);
var vscode13 = __toESM(require("vscode"));

// src/commands/errors.ts
var vscode = __toESM(require("vscode"));

// src/types.ts
var TestForgeError = class extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = "TestForgeError";
  }
  code;
};

// src/utils/logger.ts
function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/commands/errors.ts
async function showError(session, error) {
  const code = error instanceof TestForgeError ? error.code : "internal";
  if (code === "cancelled") return;
  session.logger.error("Operation failed", error);
  const message = describeError(error).split("\n")[0];
  const actions = {};
  if (code === "packages") actions["Install in Terminal"] = () => vscode.commands.executeCommand("testforge.installPackages");
  if (code === "python") {
    actions["Open Settings"] = () => vscode.commands.executeCommand("workbench.action.openSettings", "testforge.pythonPath");
    actions["Get Python"] = () => vscode.env.openExternal(vscode.Uri.parse("https://www.python.org/downloads/"));
  }
  if (code === "ollama") {
    actions["Get Ollama"] = () => vscode.env.openExternal(vscode.Uri.parse("https://ollama.com/download"));
    actions["Try Again"] = () => vscode.commands.executeCommand("testforge.checkEnvironment");
  }
  if (code === "model") actions["Select Model"] = () => vscode.commands.executeCommand("testforge.selectModel");
  actions["Show Log"] = () => vscode.commands.executeCommand("testforge.showLog");
  const choice = await vscode.window.showErrorMessage(`TestForge: ${message}`, ...Object.keys(actions));
  if (choice) await actions[choice]();
}

// src/commands/generateTests.ts
var vscode5 = __toESM(require("vscode"));

// src/ai/promptBuilder.ts
var RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    behaviours: { type: "array", items: { type: "string" } },
    test_code: { type: "string" }
  },
  required: ["behaviours", "test_code"]
};
var SYSTEM = `You write pytest unit tests for existing Python code.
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
function block(title, code) {
  return `## ${title}
\`\`\`python
${code}
\`\`\``;
}
function buildPrompt(context, missingLines) {
  const parts = [`Write pytest tests for \`${context.qualname.replace(/#\d+$/, "")}\` in module \`${context.module}\`.`];
  parts.push(block("Import statement to use", context.importStatement));
  if (context.imports.length) parts.push(block("The module's imports", context.imports.join("\n")));
  if (context.helpers.length) parts.push(block("Definitions it relies on (same module)", context.helpers.join("\n\n")));
  if (context.classSource) parts.push(block("The class it belongs to", context.classSource));
  parts.push(block("Code under test", context.targetSource));
  if (context.limits.length) {
    parts.push(`## Limits to test
Cover each of these with exact expected results. Skip values the function can't receive.
${context.limits.map((limit) => `- ${limit}`).join("\n")}`);
  }
  const notes = [];
  if (context.decorators.length) notes.push(`It is decorated with ${context.decorators.map((d) => `@${d}`).join(", ")}.`);
  if (context.isAsync) notes.push("It is async. Call it with asyncio.run(...) inside normal test functions.");
  if (missingLines > 0) notes.push(`${missingLines} of its lines are not covered yet. Reach all of them.`);
  if (notes.length) parts.push(notes.join("\n"));
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: parts.join("\n\n") }
  ];
}
function buildRepairPrompt(context, code, problem) {
  const [system, user] = buildPrompt(context, 0);
  return [
    system,
    user,
    { role: "assistant", content: JSON.stringify({ behaviours: [], test_code: code }) },
    {
      role: "user",
      content: `These tests did not work:

${problem.slice(-6e3)}

The code under test is correct and must not change. Fix the tests: re-derive each wrong expected value from the source. Keep the assertions exact. Reply with the complete corrected test file in the same JSON format.`
    }
  ];
}

// src/ai/responseParser.ts
function parseTestCode(reply) {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  let code = text;
  const start = text.indexOf("{");
  if (start === 0 || /^```json/.test(text)) {
    const json = text.slice(start, text.lastIndexOf("}") + 1);
    let parsed;
    try {
      parsed = JSON.parse(json);
    } catch (error) {
      throw new TestForgeError(`The model's reply was not valid JSON: ${error.message}`, "model");
    }
    const value = parsed.test_code;
    if (typeof value !== "string") throw new TestForgeError(`The model's reply had no "test_code".`, "model");
    code = value;
  }
  const fence = /```(?:python|py)?[ \t]*\n([\s\S]*?)\n?```/.exec(code);
  code = (fence ? fence[1] : code).trim();
  if (!code) throw new TestForgeError("The model returned an empty test file.", "model");
  return code;
}

// src/ai/testGenerator.ts
var OllamaTestGenerator = class {
  constructor(client, model, options) {
    this.client = client;
    this.model = model;
    this.options = options;
    this.label = `Ollama \xB7 ${model}`;
  }
  client;
  model;
  options;
  label;
  async generate(context, missingLines, hooks) {
    const messages = buildPrompt(context, missingLines);
    try {
      return await this.ask(messages, hooks);
    } catch (error) {
      if (!(error instanceof TestForgeError) || error.code !== "model" || !/reply|empty|cut off/.test(error.message)) throw error;
      return this.ask([...messages, { role: "user", content: /cut off/.test(error.message) ? "Your last reply was far too long. Reply again with at most 6 short tests, in valid JSON only." : `${error.message} Reply again with valid JSON only.` }], hooks);
    }
  }
  repair(context, code, problem, hooks) {
    return this.ask(buildRepairPrompt(context, code, problem), hooks);
  }
  async ask(messages, hooks) {
    return parseTestCode(
      await this.client.chat({ model: this.model, messages, format: RESPONSE_SCHEMA, ...this.options, ...hooks })
    );
  }
};
var FixedTestGenerator = class {
  constructor(label, read) {
    this.label = label;
    this.read = read;
  }
  label;
  read;
  generate(context) {
    return this.read(context);
  }
  async repair() {
    return null;
  }
};

// src/coverage/coverageProvider.ts
var fs3 = __toESM(require("node:fs/promises"));
var path3 = __toESM(require("node:path"));
var import_node_crypto = require("node:crypto");
var vscode2 = __toESM(require("vscode"));

// src/coverage/functionMapper.ts
var fs2 = __toESM(require("node:fs/promises"));
var path2 = __toESM(require("node:path"));

// src/utils/python.ts
var fs = __toESM(require("node:fs"));
var path = __toESM(require("node:path"));

// src/utils/process.ts
var import_node_child_process = require("node:child_process");
function killTree(pid) {
  if (process.platform === "win32") {
    (0, import_node_child_process.spawnSync)("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}
function runProcess(command, args, options) {
  const { signal, timeoutMs, maxOutput = 4 * 1024 * 1024 } = options;
  return new Promise((resolve3, reject) => {
    if (signal?.aborted) {
      reject(new TestForgeError("Cancelled.", "cancelled"));
      return;
    }
    const started = performance.now();
    const child = (0, import_node_child_process.spawn)(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      detached: process.platform !== "win32"
    });
    const chunks = { stdout: [], stderr: [] };
    const sizes = { stdout: 0, stderr: 0 };
    let timedOut = false;
    const stop = () => {
      if (child.pid) killTree(child.pid);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal?.addEventListener("abort", stop, { once: true });
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
    };
    for (const name of ["stdout", "stderr"]) {
      child[name].on("data", (chunk) => {
        if (sizes[name] < maxOutput) chunks[name].push(chunk);
        sizes[name] += chunk.length;
      });
    }
    child.on("error", (error) => {
      finish();
      reject(error);
    });
    child.on("close", (code) => {
      finish();
      if (signal?.aborted) {
        reject(new TestForgeError("Cancelled.", "cancelled"));
        return;
      }
      resolve3({
        code,
        stdout: Buffer.concat(chunks.stdout).toString("utf8"),
        stderr: Buffer.concat(chunks.stderr).toString("utf8"),
        timedOut,
        durationMs: performance.now() - started
      });
    });
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE" && error.code !== "EOF") reject(error);
    });
    child.stdin.end(options.input ?? "");
  });
}

// src/utils/python.ts
var PROBE = `
import json, site, sys
from importlib import metadata
def version(name):
    try:
        return metadata.version(name)
    except metadata.PackageNotFoundError:
        return None
print(json.dumps({"executable": sys.executable, "version": ".".join(map(str, sys.version_info[:3])),
  "ok": sys.version_info >= (3, 10), "pytest": version("pytest"), "coverage": version("coverage"),
  "userBase": site.getuserbase() if site.ENABLE_USER_SITE else None}))
`;
function pythonCandidates(root, suggested) {
  const bin = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
  const environments = [".venv", "venv", "env"].map((name) => path.join(root, name, bin)).filter((p) => fs.existsSync(p));
  const system = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  return [...suggested ? [suggested] : [], ...environments, ...system];
}
async function probePython(executable) {
  let result;
  try {
    result = await runProcess(executable, ["-c", PROBE], { timeoutMs: 2e4 });
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (result.code !== 0) return null;
  const { ok, ...environment } = JSON.parse(result.stdout);
  return ok ? environment : null;
}
async function findPython(root, options = {}) {
  if (options.explicit) {
    const environment = await probePython(options.explicit);
    if (environment) return environment;
    throw new TestForgeError(`"testforge.pythonPath" (${options.explicit}) is not a working Python 3.10 or newer.`, "python");
  }
  const candidates = pythonCandidates(root, options.suggested);
  let fallback = null;
  for (const candidate of candidates) {
    const environment = await probePython(candidate);
    if (environment?.pytest && environment.coverage) return environment;
    fallback ??= environment;
  }
  if (fallback) return fallback;
  throw new TestForgeError(
    `No Python 3.10 or newer was found (tried ${candidates.join(", ")}). Install Python or set "testforge.pythonPath".`,
    "python"
  );
}
function requirePackages(python) {
  const missing = [!python.pytest && "pytest", !python.coverage && "coverage"].filter(Boolean);
  if (missing.length > 0) {
    throw new TestForgeError(`${python.executable} is missing ${missing.join(" and ")}.`, "packages");
  }
}
var PythonTools = class {
  constructor(python, scripts) {
    this.python = python;
    this.scripts = scripts;
  }
  python;
  scripts;
  async json(script, args, options = {}) {
    const result = await runProcess(this.python.executable, ["-I", "-B", path.join(this.scripts, script), ...args], {
      timeoutMs: 6e4,
      maxOutput: 64 * 1024 * 1024,
      ...options
    });
    if (result.timedOut) throw new TestForgeError(`${script} took longer than 60 seconds.`, "internal");
    if (result.code !== 0) {
      throw new TestForgeError(result.stderr.trim().split("\n").pop() || `${script} exited with ${result.code}.`, "internal");
    }
    return JSON.parse(result.stdout);
  }
};

// src/coverage/functionMapper.ts
function readCoverage(tools, root, reportFile) {
  return tools.json("coverage_analyzer.py", ["report", "--root", root, "--coverage", reportFile]);
}
async function outline(tools, source) {
  return (await tools.json("coverage_analyzer.py", ["outline"], { input: source })).functions;
}
async function runCoverage(tools, root, outDir, options) {
  requirePackages(tools.python);
  await fs2.mkdir(outDir, { recursive: true });
  const dataFile = path2.join(outDir, "coverage.data");
  const reportFile = path2.join(outDir, "coverage.json");
  await Promise.all([dataFile, reportFile].map((file) => fs2.rm(file, { force: true })));
  const python = tools.python.executable;
  const env2 = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" };
  const tests = await runProcess(
    python,
    ["-m", "coverage", "run", `--data-file=${dataFile}`, "--source=.", "-m", "pytest", "-q", "-p", "no:cacheprovider"],
    { cwd: root, env: env2, ...options }
  );
  const log = [tests.stdout, tests.stderr].filter(Boolean).join("\n").trim();
  if (tests.timedOut) {
    throw new TestForgeError(`Your test suite did not finish in ${options.timeoutMs / 1e3} seconds. Raise "testforge.coverageTimeoutSeconds".`, "coverage");
  }
  if (![0, 1, 5].includes(tests.code ?? -1)) {
    throw new TestForgeError(`pytest could not run your tests (exit code ${tests.code}).
${log.slice(-2e3)}`, "coverage");
  }
  const report = await runProcess(
    python,
    ["-m", "coverage", "json", "--ignore-errors", `--data-file=${dataFile}`, "-o", reportFile],
    { cwd: root, env: env2, timeoutMs: 12e4, signal: options.signal }
  );
  if (report.code !== 0 && !await exists(reportFile)) {
    throw new TestForgeError(`coverage.py could not write a report: ${(report.stdout + report.stderr).trim()}`, "coverage");
  }
  return { reportFile, log, testsFailed: tests.code === 1 };
}
async function exists(file) {
  return fs2.access(file).then(() => true, () => false);
}
function percent(hit, total) {
  return total === 0 ? null : Math.round(1e3 * hit / total) / 10;
}
function coverageDelta(baseline, generated) {
  const lines = [...baseline.executedLines, ...baseline.missingLines];
  const hit = new Set(generated);
  const newlyCovered = baseline.missingLines.filter((line) => hit.has(line));
  const stillMissing = baseline.missingLines.filter((line) => !hit.has(line));
  return {
    before: percent(baseline.executedLines.length, lines.length),
    after: percent(baseline.executedLines.length + newlyCovered.length, lines.length),
    newlyCovered,
    stillMissing,
    fileLines: [...hit]
  };
}

// src/coverage/coverageProvider.ts
var CoverageProvider = class {
  constructor(storage) {
    this.storage = storage;
  }
  storage;
  reports = /* @__PURE__ */ new Map();
  outlines = /* @__PURE__ */ new Map();
  changed = new vscode2.EventEmitter();
  onDidChange = this.changed.event;
  dispose() {
    this.changed.dispose();
  }
  report(folder) {
    return this.reports.get(folder.uri.fsPath);
  }
  /** Load the newest existing report: TestForge's own or one the user made with `coverage json`. */
  async load(folder, tools, coverageFile) {
    const root = folder.uri.fsPath;
    const candidates = [path3.join(this.outputFolder(root), "coverage.json"), path3.resolve(root, coverageFile)];
    const found = [];
    for (const file of candidates) {
      if (await exists(file)) found.push({ file, time: (await fs3.stat(file)).mtimeMs });
    }
    if (found.length === 0) return false;
    found.sort((a, b) => b.time - a.time);
    this.reports.set(root, await readCoverage(tools, root, found[0].file));
    this.changed.fire();
    return true;
  }
  async refresh(folder, tools, options) {
    const root = folder.uri.fsPath;
    const { reportFile, log, testsFailed } = await runCoverage(tools, root, this.outputFolder(root), options);
    const report = await readCoverage(tools, root, reportFile);
    this.reports.set(root, report);
    this.changed.fire();
    return { report, log, testsFailed };
  }
  /**
   * Functions in an open document with their coverage. Coverage is matched by
   * structural hash, so numbers survive edits elsewhere in the file and are
   * dropped as soon as the function itself changes.
   */
  async functions(document, folder, tools) {
    const key = document.uri.toString();
    let cached = this.outlines.get(key);
    if (cached?.version !== document.version) {
      cached = { version: document.version, functions: await outline(tools, document.getText()) };
      this.outlines.set(key, cached);
    }
    const file = relativePath(folder, document.uri);
    const known = new Map(this.report(folder)?.files.find((f) => f.path === file)?.functions.map((f) => [f.qualname, f]));
    return cached.functions.map((item) => {
      const coverage = known.get(item.qualname);
      return { outline: item, coverage: coverage?.hash === item.hash ? coverage : null };
    });
  }
  forget(document) {
    this.outlines.delete(document.uri.toString());
  }
  outputFolder(root) {
    return path3.join(this.storage, (0, import_node_crypto.createHash)("sha256").update(root).digest("hex").slice(0, 16));
  }
};
function relativePath(folder, uri) {
  return path3.relative(folder.uri.fsPath, uri.fsPath).split(path3.sep).join("/");
}
var TEST_FILE = /(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$|(^|\/)tests?\//;
function isTestFile(relative2) {
  return TEST_FILE.test(relative2);
}

// src/utils/configuration.ts
var vscode3 = __toESM(require("vscode"));
function readSettings(scope) {
  const config = vscode3.workspace.getConfiguration("testforge", scope);
  const get = (key) => config.get(key);
  return {
    pythonPath: get("pythonPath").trim(),
    coverageFile: get("coverageFile"),
    coverageTimeoutMs: get("coverageTimeoutSeconds") * 1e3,
    ollamaEndpoint: get("ollamaEndpoint"),
    allowRemoteOllama: get("allowRemoteOllama"),
    model: get("model").trim(),
    generationTimeoutMs: get("generationTimeoutSeconds") * 1e3,
    contextLength: get("contextLength"),
    codeLens: get("codeLens"),
    testTimeoutMs: get("testTimeoutSeconds") * 1e3,
    maxMutants: get("maxMutants"),
    concurrency: get("concurrency"),
    memoryMb: get("memoryLimitMb"),
    minimumMutationScore: get("minimumMutationScore"),
    sandboxExclude: get("sandboxExclude")
  };
}
async function selectedInterpreter(folder) {
  const extension = vscode3.extensions.getExtension("ms-python.python");
  if (!extension) return void 0;
  const api = extension.isActive ? extension.exports : await extension.activate();
  if (!api?.environments) return void 0;
  const resolved = await api.environments.resolveEnvironment(api.environments.getActiveEnvironmentPath(folder));
  return resolved?.executable.uri?.fsPath;
}

// src/verification/pipeline.ts
var fs7 = __toESM(require("node:fs/promises"));
var path7 = __toESM(require("node:path"));

// src/mutation/mutationEngine.ts
var fs5 = __toESM(require("node:fs/promises"));
var path5 = __toESM(require("node:path"));

// src/verification/testRunner.ts
var fs4 = __toESM(require("node:fs/promises"));
var path4 = __toESM(require("node:path"));
var PASSED_VARIABLES = ["PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "TZ", "LD_LIBRARY_PATH"];
function sandboxEnvironment(sandbox, tools, targetFile, hashSeed) {
  const temporary = path4.join(sandbox.root, ".testforge-tmp");
  const env2 = {};
  for (const name of PASSED_VARIABLES) if (process.env[name] !== void 0) env2[name] = process.env[name];
  const paths = [sandbox.root, path4.join(sandbox.root, "src"), path4.dirname(path4.join(sandbox.root, targetFile))];
  return {
    ...env2,
    HOME: temporary,
    USERPROFILE: temporary,
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
    PYTHONPATH: paths.join(path4.delimiter),
    PYTHONHASHSEED: String(hashSeed),
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONUTF8: "1",
    ...tools.python.userBase ? { PYTHONUSERBASE: tools.python.userBase } : {}
  };
}
async function runTests(tools, sandbox, options) {
  await fs4.mkdir(path4.join(sandbox.root, ".testforge-tmp"), { recursive: true });
  const reportFile = path4.join(sandbox.root, ".testforge-tmp", "report.json");
  await fs4.rm(reportFile, { force: true });
  const args = [
    path4.join(tools.scripts, "sandbox_runner.py"),
    "--root",
    sandbox.root,
    "--test",
    path4.join(sandbox.root, options.testFile),
    "--target",
    path4.join(sandbox.root, options.targetFile),
    "--report",
    reportFile,
    "--memory-mb",
    String(options.memoryMb),
    ...options.coverage ? ["--coverage"] : [],
    ...options.failFast ? ["--fail-fast"] : []
  ];
  const result = await runProcess(tools.python.executable, args, {
    cwd: sandbox.root,
    env: sandboxEnvironment(sandbox, tools, options.targetFile, options.hashSeed),
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    maxOutput: 512 * 1024
  });
  let report = null;
  if (!result.timedOut) {
    try {
      report = JSON.parse(await fs4.readFile(reportFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw new TestForgeError(`The test runner wrote an unreadable report: ${error.message}`, "internal");
      }
    }
  }
  const output = [result.stdout, result.stderr].join("\n").replaceAll(sandbox.root + path4.sep, "").trim();
  return { report, timedOut: result.timedOut, output, durationMs: result.durationMs };
}

// src/mutation/mutationScorer.ts
function scoreMutants(mutants, generated, notSelected) {
  const count = (status) => mutants.filter((mutant) => mutant.status === status).length;
  const killed = count("killed");
  const survived = count("survived");
  const valid = killed + survived;
  return {
    generated,
    notSelected,
    killed,
    survived,
    timedOut: count("timeout"),
    invalid: count("invalid"),
    valid,
    score: valid === 0 ? null : Math.round(1e3 * killed / valid) / 10,
    mutants
  };
}

// src/mutation/mutationEngine.ts
function judge(run, passing) {
  const invalid = (detail) => ({ status: "invalid", killedBy: null, detail });
  if (run.timedOut) return { status: "timeout", killedBy: null, detail: "The tests did not finish in time." };
  const report = run.report;
  if (!report) return invalid(`The test process crashed. ${run.output.slice(-300)}`.trim());
  if (report.violations.length > 0) return invalid(`Blocked by the sandbox: ${report.violations[0]}`);
  if (report.collectionErrors.length > 0) return invalid(`The module no longer imports: ${report.collectionErrors[0].slice(-300)}`);
  if (!report.targetLoaded) return invalid("The mutated file was not the one that got imported.");
  for (const [id, test] of Object.entries(report.tests)) {
    if (test.outcome === "failed" && passing.has(id)) {
      return { status: "killed", killedBy: id.split("::").slice(1).join("::"), detail: test.message };
    }
  }
  const complete = [...passing].every((id) => report.tests[id]?.outcome === "passed");
  return complete ? { status: "survived", killedBy: null, detail: null } : invalid("Some tests could not run against this mutant.");
}
async function runMutationTesting(tools, base, options) {
  const generated = await tools.json(
    "mutation_runner.py",
    [
      "--file",
      path5.join(base.root, options.targetFile),
      "--qualname",
      options.qualname,
      "--out",
      path5.join(base.home, "mutants"),
      "--limit",
      String(options.maxMutants)
    ],
    { signal: options.signal }
  );
  const results = new Array(generated.mutants.length);
  let next = 0;
  let completed = 0;
  options.onProgress?.(0, results.length);
  const worker = async () => {
    while (next < generated.mutants.length) {
      const index = next++;
      const { file, ...mutant } = generated.mutants[index];
      const sandbox = await base.fork(`mutant-${mutant.id}`);
      try {
        await sandbox.write(options.targetFile, await fs5.readFile(file, "utf8"));
        const run = await runTests(tools, sandbox, { ...options, hashSeed: 0, failFast: true });
        results[index] = { ...mutant, ...judge(run, options.passing), durationMs: run.durationMs };
      } finally {
        await sandbox.dispose();
      }
      options.onProgress?.(++completed, results.length);
    }
  };
  const workers = Array.from({ length: Math.min(options.concurrency, results.length) }, worker);
  const failed = (await Promise.allSettled(workers)).find((w) => w.status === "rejected");
  if (failed) throw failed.reason;
  const uncompilable = generated.invalid.map((mutant, index) => {
    const { reason, ...rest } = mutant;
    return { ...rest, id: generated.generated + index + 1, status: "invalid", killedBy: null, detail: reason, durationMs: 0 };
  });
  return scoreMutants([...results, ...uncompilable], generated.generated, generated.notSelected);
}

// src/verification/sandbox.ts
var fs6 = __toESM(require("node:fs/promises"));
var os = __toESM(require("node:os"));
var path6 = __toESM(require("node:path"));
var SKIPPED_FOLDERS = /* @__PURE__ */ new Set([
  ".git",
  ".hg",
  ".svn",
  ".venv",
  "venv",
  "env",
  "node_modules",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  ".nox",
  ".idea",
  ".vscode",
  "dist",
  "build",
  "htmlcov",
  ".testforge-tmp"
]);
var MAX_FILE_BYTES = 5 * 1024 * 1024;
var MAX_TOTAL_BYTES = 200 * 1024 * 1024;
var SECRET_FILE = /^\.env(\..*)?$|\.(pem|key|p12)$/;
var Sandbox = class _Sandbox {
  constructor(home, root) {
    this.home = home;
    this.root = root;
  }
  home;
  root;
  static async create(projectRoot, exclude = []) {
    const home = await fs6.realpath(await fs6.mkdtemp(path6.join(os.tmpdir(), "testforge-")));
    const sandbox = new _Sandbox(home, path6.join(home, "project"));
    try {
      let total = 0;
      const skipped = /* @__PURE__ */ new Set([...SKIPPED_FOLDERS, ...exclude]);
      const copy = async (from, to) => {
        await fs6.mkdir(to, { recursive: true });
        for (const entry of await fs6.readdir(from, { withFileTypes: true })) {
          const source = path6.join(from, entry.name);
          if (skipped.has(entry.name) || SECRET_FILE.test(entry.name)) continue;
          if (entry.isDirectory()) {
            const isVirtualEnvironment = await fs6.access(path6.join(source, "pyvenv.cfg")).then(() => true, () => false);
            if (!isVirtualEnvironment) await copy(source, path6.join(to, entry.name));
          } else if (entry.isFile()) {
            const { size } = await fs6.stat(source);
            if (size > MAX_FILE_BYTES) continue;
            total += size;
            if (total > MAX_TOTAL_BYTES) {
              throw new TestForgeError('This project is too large to copy. List data folders in "testforge.sandboxExclude".', "sandbox");
            }
            await fs6.copyFile(source, path6.join(to, entry.name), fs6.constants.COPYFILE_FICLONE);
          }
        }
      };
      await copy(projectRoot, sandbox.root);
      return sandbox;
    } catch (error) {
      await sandbox.dispose();
      throw error;
    }
  }
  /** A separate copy of this copy, used for a single mutant. */
  async fork(name) {
    const home = path6.join(this.home, name);
    await fs6.cp(this.root, path6.join(home, "project"), { recursive: true, mode: fs6.constants.COPYFILE_FICLONE });
    return new _Sandbox(home, path6.join(home, "project"));
  }
  async write(relative2, content) {
    const file = path6.resolve(this.root, relative2);
    if (!file.startsWith(this.root + path6.sep)) throw new TestForgeError(`${relative2} is outside the sandbox.`, "sandbox");
    await fs6.mkdir(path6.dirname(file), { recursive: true });
    await fs6.writeFile(file, content, "utf8");
    return file;
  }
  async dispose() {
    await fs6.rm(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
};

// src/verification/testRepair.ts
var RepairBudget = class {
  constructor(generator, context) {
    this.generator = generator;
    this.context = context;
  }
  generator;
  context;
  spent = false;
  /** A revised test file, or null if the attempt is used up or the source can't revise. */
  async attempt(code, problem, hooks) {
    if (this.spent) return null;
    this.spent = true;
    return this.generator.repair(this.context, code, problem, hooks);
  }
};
function describeValidation(result) {
  return `The test file was rejected before running:
${result.errors.map((error) => `- ${error}`).join("\n")}`;
}
function describeRun(run, timeoutMs) {
  if (run.timedOut) return `The tests did not finish within ${timeoutMs / 1e3} seconds.`;
  if (!run.report) return `The test process crashed.
${run.output}`;
  if (run.report.collectionErrors.length > 0) return `The test file could not be loaded:
${run.report.collectionErrors.join("\n")}`;
  const failures = Object.entries(run.report.tests).filter(([, test]) => test.outcome === "failed" || test.outcome === "error").map(([id, test]) => `${id}
${test.traceback ?? test.message ?? ""}`);
  return failures.length > 0 ? `${failures.length} test(s) failed on the original code:

${failures.join("\n\n")}` : run.output;
}

// src/verification/pipeline.ts
var MAX_TRIM_ROUNDS = 15;
async function verifyFunction(input) {
  const { tools, generator, settings, signal, baseline } = input;
  requirePackages(tools.python);
  const report = (progress) => input.onProgress?.(progress);
  const log = [];
  let generationMs = 0;
  let verificationMs = 0;
  let repaired = false;
  let firstRun = null;
  let testFile = null;
  const dropped = [];
  report({ stage: "context", message: "Reading the function and its context" });
  const context = await tools.json(
    "context_extractor.py",
    ["--root", input.root, "--file", path7.join(input.root, input.file), "--qualname", baseline.qualname],
    { signal }
  );
  const timed = async (kind, work) => {
    const start = performance.now();
    try {
      return await work();
    } finally {
      if (kind === "generation") generationMs += performance.now() - start;
      else verificationMs += performance.now() - start;
    }
  };
  const result = (verdict, reasons, validation2, coverage = null, mutation = null) => {
    report({ stage: "done", message: reasons[0] });
    return {
      verdict,
      reasons,
      coverage,
      mutation,
      dropped,
      repaired,
      firstRun,
      file: input.file,
      qualname: baseline.qualname,
      functionHash: context.hash,
      source: generator.label,
      testFile,
      code: validation2?.code ?? null,
      tests: validation2?.ok ? validation2.tests : [],
      log: log.join("\n\n"),
      generationMs: Math.round(generationMs),
      verificationMs: Math.round(verificationMs)
    };
  };
  const validate = async (code, failures = []) => {
    report({ stage: "validate", message: "Checking the test code before running it" });
    const { functionName, className, module: module2 } = context;
    const validation2 = await tools.json("test_validator.py", [], {
      input: JSON.stringify({ code, functionName, className, module: module2, failures }),
      signal
    });
    dropped.push(...validation2.dropped);
    if (validation2.dropped.length > 0) log.push(`Removed:
${validation2.dropped.map((d) => `- ${d.name} (${d.reason})`).join("\n")}`);
    log.push(validation2.ok ? `Static checks passed: ${validation2.tests.length} test(s).` : describeValidation(validation2));
    return validation2;
  };
  const repair = new RepairBudget(generator, context);
  const tryRepair = async (code, problem) => {
    report({ stage: "repair", message: "Asking for one correction" });
    const hooks = { signal, onToken: (n) => report({ stage: "repair", message: `Writing a correction \xB7 ${n} characters` }) };
    let revised;
    try {
      revised = await timed("generation", () => repair.attempt(code, problem, hooks));
    } catch (error) {
      if (!(error instanceof TestForgeError) || error.code !== "model" && error.code !== "ollama") throw error;
      log.push(`No correction was received: ${describeError(error)}`);
      return null;
    }
    if (revised === null) return null;
    repaired = true;
    dropped.length = 0;
    log.push("A repaired test file was requested and is validated from scratch.");
    return timed("verification", () => validate(revised));
  };
  report({ stage: "generate", message: `Waiting for ${generator.label}` });
  const draft = await timed(
    "generation",
    () => generator.generate(context, baseline.missingLines.length, {
      signal,
      onToken: (n) => report({ stage: "generate", message: `Writing tests \xB7 ${n} characters` })
    })
  );
  let validation = await timed("verification", () => validate(draft));
  if (!validation.ok) validation = await tryRepair(draft, describeValidation(validation)) ?? validation;
  if (!validation.ok) {
    return result("failed", ["The generated test file was rejected before it ran.", ...validation.errors], validation);
  }
  const chosenFile = await proposeTestFile(input.root, input.file, baseline.qualname);
  testFile = chosenFile;
  const sandbox = await timed("verification", () => Sandbox.create(input.root, settings.sandboxExclude));
  try {
    const runOriginal = (code) => timed("verification", async () => {
      report({ stage: "execute", message: "Running the tests on the original code" });
      await sandbox.write(chosenFile, code);
      const options = { testFile: chosenFile, targetFile: input.file, timeoutMs: settings.testTimeoutMs, memoryMb: settings.memoryMb, signal };
      const first = await runTests(tools, sandbox, { ...options, hashSeed: 0, coverage: true });
      log.push(`Original code, run 1:
${first.output}`);
      if (!repaired) {
        const outcomes = Object.values(first.report?.tests ?? {});
        firstRun ??= { passed: outcomes.filter((t) => t.outcome === "passed").length, total: outcomes.length };
      }
      const problem = runProblem(first);
      if (problem) return { passing: /* @__PURE__ */ new Set(), failing: failuresOf(first), problem: `${problem}
${describeRun(first, options.timeoutMs)}`, coverage: [], durationMs: first.durationMs };
      const second = await runTests(tools, sandbox, { ...options, hashSeed: 1 });
      log.push(`Original code, run 2 (different hash seed):
${second.output}`);
      const flaky = runProblem(second);
      const passedIn = (run2) => Object.entries(run2.report?.tests ?? {}).filter(([, t]) => t.outcome === "passed").map(([id]) => id);
      const again = new Set(passedIn(second));
      return {
        passing: new Set(passedIn(first).filter((id) => again.has(id))),
        failing: failuresOf(second),
        problem: flaky ? `The tests passed once and then failed, so they are not reliable.
${describeRun(second, options.timeoutMs)}` : null,
        coverage: first.report?.coverage?.executed ?? [],
        durationMs: Math.max(first.durationMs, second.durationMs)
      };
    });
    let run = await runOriginal(validation.code);
    if (run.problem) {
      const revised = await tryRepair(validation.code, run.problem);
      if (revised && !revised.ok) {
        return result("failed", ["The repaired test file was rejected before it ran.", ...revised.errors], revised);
      }
      if (revised) {
        validation = revised;
        run = await runOriginal(validation.code);
      }
    }
    for (let round = 0; run.problem && run.failing.length > 0 && round < MAX_TRIM_ROUNDS; round++) {
      const pruned = await timed("verification", () => validate(validation.code, run.failing));
      if (!pruned.ok) break;
      validation = pruned;
      run = await runOriginal(validation.code);
    }
    if (run.problem) {
      return result("failed", ["The tests do not pass on the original code.", run.problem.split("\n")[0]], validation);
    }
    if (run.passing.size === 0) return result("failed", ["Every generated test was skipped, so nothing was checked."], validation);
    report({ stage: "coverage", message: "Measuring coverage" });
    const coverage = coverageDelta(baseline, run.coverage);
    const mutation = await timed(
      "verification",
      () => runMutationTesting(tools, sandbox, {
        targetFile: input.file,
        qualname: baseline.qualname,
        testFile: chosenFile,
        passing: run.passing,
        maxMutants: settings.maxMutants,
        concurrency: settings.concurrency,
        // Mutants get four times the normal duration, with a floor for slow machines.
        timeoutMs: Math.min(settings.testTimeoutMs, Math.max(1e4, run.durationMs * 4)),
        memoryMb: settings.memoryMb,
        signal,
        onProgress: (completed, total) => report({ stage: "mutate", message: `Planted bugs tested: ${completed} of ${total}`, completed, total })
      })
    );
    const { verdict, reasons } = decide(coverage, mutation, settings.minimumMutationScore);
    if (dropped.length > 0) reasons.push(`Removed ${dropped.length} test(s) or check(s) that were wrong or checked nothing: ${dropped.slice(0, 5).map((d) => d.name).join("; ")}${dropped.length > 5 ? `; and ${dropped.length - 5} more (see the log)` : ""}.`);
    return result(verdict, reasons, validation, coverage, mutation);
  } finally {
    await sandbox.dispose();
  }
}
async function proposeTestFile(root, file, qualname) {
  const isDirectory = (name) => fs7.stat(path7.join(root, name)).then((s) => s.isDirectory(), () => false);
  const folder = !await isDirectory("tests") && await isDirectory("test") ? "test" : "tests";
  const slug = (text) => text.replace(/\W+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
  const stem = `test_${slug(path7.posix.basename(file, ".py"))}_${slug(qualname)}`;
  for (let n = 1; ; n++) {
    const candidate = `${folder}/${stem}${n === 1 ? "" : `_${n}`}.py`;
    if (!await exists(path7.join(root, candidate))) return candidate;
  }
}
function runProblem(run) {
  if (run.timedOut) return "The tests timed out.";
  if (!run.report) return "The test process crashed.";
  if (run.report.violations.length > 0) return `The sandbox blocked an unsafe action: ${run.report.violations[0]}.`;
  if (run.report.collectionErrors.length > 0) return "The test file could not be loaded.";
  if (failuresOf(run).length > 0) return `${failuresOf(run).length} test(s) failed.`;
  if (run.report.exitCode !== 0) return `pytest stopped with exit code ${run.report.exitCode}.`;
  if (!run.report.targetLoaded) return "The tests did not import the project copy of the code under test.";
  if (run.report.coverageError) return `Coverage could not be measured: ${run.report.coverageError}`;
  return null;
}
function failuresOf(run) {
  const failed = Object.entries(run.report?.tests ?? {}).filter(([, test]) => test.outcome === "failed" || test.outcome === "error");
  return failed.map(([id, test]) => ({
    test: id.replace(/\[.*$/s, "").split("::").slice(1).join("::"),
    line: test.line ?? null,
    case: test.case ?? null
  }));
}
function decide(coverage, mutation, minimumScore) {
  const reasons = [];
  let verdict = "verified";
  const weaken = (reason) => {
    verdict = "weak";
    reasons.push(reason);
  };
  reasons.push("All kept tests pass on the original code, twice.");
  if (coverage.newlyCovered.length > 0) reasons.push(`Coverage of this function rises from ${coverage.before}% to ${coverage.after}%.`);
  else if (coverage.before === null) reasons.push("Line coverage can't measure this function.");
  else if (coverage.before === 100) reasons.push("The function was already fully covered, so coverage can't rise.");
  else weaken("The tests do not cover any new lines.");
  if (mutation.score === null) weaken("No planted bug could be tested, so there is no evidence that these tests catch defects.");
  else if (mutation.score < minimumScore) weaken(`Only ${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%). The minimum is ${minimumScore}%.`);
  else reasons.push(`${mutation.killed} of ${mutation.valid} planted bugs were caught (${mutation.score}%).`);
  if (mutation.survived > 0) reasons.push(`${mutation.survived} survived. Some may behave the same as the original, so check them before adding tests.`);
  if (mutation.timedOut > 0) reasons.push(`${mutation.timedOut} timed out and don't count toward the score.`);
  if (mutation.notSelected > 0) reasons.push(`${mutation.notSelected} more mutants were not run because of the limit.`);
  return { verdict, reasons };
}

// src/commands/refreshCoverage.ts
var vscode4 = __toESM(require("vscode"));
async function refreshCoverage(session) {
  const folder = session.folder();
  if (!folder) throw new TestForgeError("Open a folder with a Python project first.", "coverage");
  await vscode4.workspace.saveAll(false);
  await session.run("Running your tests for coverage", (signal) => measure(session, folder, signal));
}
async function measure(session, folder, signal) {
  const tools = await session.pythonTools(folder);
  const { report, log, testsFailed } = await session.coverage.refresh(folder, tools, {
    timeoutMs: readSettings(folder.uri).coverageTimeoutMs,
    signal
  });
  session.logger.info(`Coverage run:
${log}`);
  for (const problem of report.problems) session.logger.info(`Skipped ${problem.file}: ${problem.message}`);
  session.coverageNote = testsFailed ? "Some of your own tests failed. Coverage still counts the lines they ran." : null;
}

// src/commands/generateTests.ts
async function resolveTarget(session, uri, qualname) {
  if (uri && qualname) return { uri: vscode5.Uri.parse(uri), qualname };
  const editor = vscode5.window.activeTextEditor;
  const folder = editor && vscode5.workspace.getWorkspaceFolder(editor.document.uri);
  if (!editor || !folder || editor.document.languageId !== "python") {
    throw new TestForgeError("Open a Python file from your project and put the cursor in a function.", "internal");
  }
  const functions = await outline(await session.pythonTools(folder), editor.document.getText());
  const line = editor.selection.active.line + 1;
  const current = functions.find((f) => f.startLine <= line && line <= f.endLine);
  if (current) return { uri: editor.document.uri, qualname: current.qualname };
  const picked = await vscode5.window.showQuickPick(functions.map((f) => f.qualname), { title: "Generate tests for which function?" });
  if (!picked) throw new TestForgeError("Cancelled.", "cancelled");
  return { uri: editor.document.uri, qualname: picked };
}
async function generateTests(session, target) {
  const status = await session.checkEnvironment();
  if (status.ollama === null) {
    throw new TestForgeError(
      status.ollamaProblem === "Not running" ? `Ollama is not running at ${readSettings().ollamaEndpoint}. Start it, or install it if you haven't.` : status.ollamaProblem ?? "Ollama is not available.",
      "ollama"
    );
  }
  if (!status.model) {
    throw new TestForgeError(`${status.ollamaProblem}. Try "ollama pull ${status.recommended}", or select another model.`, "model");
  }
  const settings = readSettings(target.uri);
  const generator = new OllamaTestGenerator(session.ollama(), status.model, {
    timeoutMs: settings.generationTimeoutMs,
    contextLength: settings.contextLength
  });
  await verify(session, target, generator);
}
async function verify(session, target, generator) {
  const folder = vscode5.workspace.getWorkspaceFolder(target.uri);
  if (!folder) throw new TestForgeError("This file is not part of the open project.", "internal");
  await saveIfNeeded(target.uri);
  const tools = await session.pythonTools(folder);
  requirePackages(tools.python);
  const file = relativePath(folder, target.uri);
  await session.run(target.qualname, async (signal, report) => {
    session.review = null;
    await vscode5.commands.executeCommand("testforge.openReview");
    let baseline = await findBaseline(session, target, folder, file);
    if (!baseline) {
      report({ stage: "context", message: "Running your tests to get a coverage baseline" });
      await measure(session, folder, signal);
      baseline = await findBaseline(session, target, folder, file);
    }
    if (!baseline) {
      throw new TestForgeError(`coverage.py reported nothing for ${file}. Check the "omit" and "source" options in your coverage settings.`, "coverage");
    }
    const result = await verifyFunction({
      tools,
      root: folder.uri.fsPath,
      file,
      baseline,
      generator,
      settings: readSettings(target.uri),
      signal,
      onProgress: report
    });
    session.logger.info(`${result.qualname}: ${result.verdict}. ${result.reasons.join(" ")}
${result.log}`);
    session.review = { folder, result, decision: "pending" };
  });
}
async function findBaseline(session, target, folder, file) {
  const recorded = session.coverage.report(folder)?.files.find((f) => f.path === file);
  if (!recorded) return null;
  const document = await vscode5.workspace.openTextDocument(target.uri);
  const current = await outline(await session.pythonTools(folder), document.getText());
  const wanted = current.find((f) => f.qualname === target.qualname);
  if (!wanted) throw new TestForgeError(`${target.qualname} is no longer in ${file}.`, "internal");
  const known = recorded.functions.find((f) => f.qualname === target.qualname);
  return known && known.hash === wanted.hash && known.line === wanted.line && known.endLine === wanted.endLine ? known : null;
}
async function saveIfNeeded(uri) {
  const document = await vscode5.workspace.openTextDocument(uri);
  if (!document.isDirty) return;
  const choice = await vscode5.window.showWarningMessage("TestForge tests the saved version of this file.", { modal: true }, "Save and Continue");
  if (choice !== "Save and Continue") throw new TestForgeError("Cancelled.", "cancelled");
  if (!await document.save()) throw new TestForgeError("The file could not be saved.", "internal");
}

// src/commands/reviewTests.ts
var fs8 = __toESM(require("node:fs/promises"));
var path8 = __toESM(require("node:path"));
var vscode6 = __toESM(require("vscode"));
var PREVIEW_SCHEME = "testforge-preview";
var PreviewProvider = class {
  constructor(session) {
    this.session = session;
  }
  session;
  provideTextDocumentContent(uri) {
    return uri.query === "empty" ? "" : this.session.review?.result.code ?? "";
  }
};
function pending(session) {
  const review = session.review;
  if (!review || review.decision !== "pending") throw new TestForgeError("There are no tests waiting for review.", "internal");
  if (!review.result.code || !review.result.testFile) throw new TestForgeError("These tests never ran, so there is nothing to add.", "internal");
  return review;
}
var previews = 0;
async function previewChanges(session) {
  const { result } = pending(session);
  const uri = (query) => vscode6.Uri.from({ scheme: PREVIEW_SCHEME, authority: String(++previews), path: `/${result.testFile}`, query });
  await vscode6.commands.executeCommand("vscode.diff", uri("empty"), uri("tests"), `${path8.posix.basename(result.testFile)} (new file)`);
}
async function acceptTest(session) {
  const review = pending(session);
  const { folder, result } = review;
  if (result.verdict === "failed") throw new TestForgeError("These tests failed verification and can't be added.", "internal");
  const sourceFile = path8.join(folder.uri.fsPath, result.file);
  const current = await outline(await session.pythonTools(folder), await fs8.readFile(sourceFile, "utf8"));
  if (current.find((f) => f.qualname === result.qualname)?.hash !== result.functionHash) {
    throw new TestForgeError(`${result.qualname} changed after these tests were verified. Verify them again first.`, "internal");
  }
  if (result.verdict === "weak") {
    const choice2 = await vscode6.window.showWarningMessage(
      "Add these tests even though the evidence is weak?",
      { modal: true, detail: result.reasons.join("\n") },
      "Add Tests"
    );
    if (choice2 !== "Add Tests") return;
  }
  const destination = path8.join(folder.uri.fsPath, result.testFile);
  await fs8.mkdir(path8.dirname(destination), { recursive: true });
  try {
    await fs8.writeFile(destination, result.code, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    throw new TestForgeError(`${result.testFile} already exists and was left alone. Verify again to get a new file name.`, "internal");
  }
  review.decision = "accepted";
  await session.saveRecord(folder, result.file, result.qualname, {
    hash: result.functionHash,
    killed: result.mutation?.killed ?? 0,
    valid: result.mutation?.valid ?? 0,
    score: result.mutation?.score ?? null,
    verdict: result.verdict,
    testFile: result.testFile
  });
  const choice = await vscode6.window.showInformationMessage(`TestForge added ${result.testFile}.`, "Refresh Coverage", "Open File");
  if (choice === "Refresh Coverage") await vscode6.commands.executeCommand("testforge.refreshCoverage");
  if (choice === "Open File") await vscode6.window.showTextDocument(vscode6.Uri.file(destination));
}
function rejectTest(session) {
  pending(session).decision = "rejected";
  session.notify();
}

// src/commands/runVerification.ts
var vscode7 = __toESM(require("vscode"));
async function runVerification(session) {
  const review = session.review;
  if (!review?.result.code) throw new TestForgeError("There are no generated tests to verify. Generate some first.", "internal");
  if (review.decision === "accepted") throw new TestForgeError("These tests are already in your project. Generate new ones to verify again.", "internal");
  const { code, file, qualname, source } = review.result;
  const label = source.endsWith("(checked again)") ? source : `${source} (checked again)`;
  try {
    await verify(
      session,
      { uri: vscode7.Uri.joinPath(review.folder.uri, file), qualname },
      new FixedTestGenerator(label, async () => code)
    );
  } catch (error) {
    session.review ??= review;
    session.notify();
    throw error;
  }
}

// src/commands/setup.ts
var vscode8 = __toESM(require("vscode"));
async function selectModel(session) {
  const status = await session.checkEnvironment();
  if (status.ollama === null) throw new TestForgeError(`Ollama: ${status.ollamaProblem}. Start it to see your models.`, "ollama");
  const items = status.models.map((model) => ({
    label: model.name,
    description: [model.parameterSize, `${(model.size / 1e9).toFixed(1)} GB`, model.name === status.model && "in use"].filter(Boolean).join(" \xB7 "),
    action: () => vscode8.workspace.getConfiguration("testforge").update("model", model.name, vscode8.ConfigurationTarget.Global)
  }));
  if (!status.models.some((model) => model.name === status.recommended)) {
    items.push({
      label: `$(cloud-download) Download ${status.recommended}`,
      description: "recommended for this computer",
      action: () => openTerminal(`ollama pull ${status.recommended}`)
    });
  }
  const picked = await vscode8.window.showQuickPick(items, { title: "Model for writing tests" });
  if (!picked) return;
  await picked.action();
  await session.checkEnvironment();
}
async function installPackages(session) {
  const folder = session.folder();
  if (!folder) throw new TestForgeError("Open a Python project first.", "python");
  const { python } = await session.pythonTools(folder);
  const call = process.platform === "win32" ? "& " : "";
  openTerminal(`${call}"${python.executable}" -m pip install pytest coverage`);
  const done = await vscode8.window.showInformationMessage("Installing pytest and coverage in the terminal.", "Check Again");
  if (done) await session.checkEnvironment();
}
function openTerminal(command) {
  const terminal = vscode8.window.createTerminal("TestForge setup");
  terminal.show();
  terminal.sendText(command);
}

// src/providers/codeLensProvider.ts
var vscode9 = __toESM(require("vscode"));
var CodeLensProvider = class {
  constructor(session) {
    this.session = session;
    this.onDidChangeCodeLenses = session.coverage.onDidChange;
  }
  session;
  /** Last good lenses per file, shown while the code has a syntax error. */
  previous = /* @__PURE__ */ new Map();
  onDidChangeCodeLenses;
  forget(document) {
    this.previous.delete(document.uri.toString());
  }
  async provideCodeLenses(document) {
    const folder = vscode9.workspace.getWorkspaceFolder(document.uri);
    if (!folder || !readSettings(document.uri).codeLens) return [];
    const file = relativePath(folder, document.uri);
    if (isTestFile(file)) return [];
    const key = document.uri.toString();
    try {
      const functions = await this.session.coverage.functions(document, folder, await this.session.pythonTools(folder));
      const lenses = functions.flatMap(({ outline: outline2, coverage }) => {
        const range = new vscode9.Range(outline2.startLine - 1, 0, outline2.startLine - 1, 0);
        const generate = { command: "testforge.generateTests", arguments: [key, outline2.qualname] };
        const record = this.session.record(folder, file, outline2.qualname);
        const status = record?.hash === outline2.hash ? [new vscode9.CodeLens(range, {
          title: `${record.verdict === "verified" ? "\u2713 Verified" : "\u25D0 Weak tests"} \xB7 ${record.killed}/${record.valid} mutants killed`,
          command: "testforge.openTestFile",
          arguments: [vscode9.Uri.joinPath(folder.uri, record.testFile).toString()],
          tooltip: `Open ${record.testFile}`
        })] : [];
        return [new vscode9.CodeLens(range, { title: lensTitle(coverage?.percent, coverage !== null), ...generate }), ...status];
      });
      this.previous.set(key, lenses);
      return lenses;
    } catch (error) {
      this.session.logger.info(`No function outline for ${file}: ${describeError(error)}`);
      return this.previous.get(key) ?? [];
    }
  }
};
function lensTitle(percent2, measured) {
  if (!measured) return "\u25CB Coverage unknown \u2014 Generate Tests";
  if (percent2 === null || percent2 === void 0) return "\u25CB Not measurable by line \u2014 Generate Tests";
  if (percent2 === 0) return "\u26A0 Untested \u2014 Generate Tests";
  if (percent2 < 100) return `\u25D0 ${percent2}% covered \u2014 Generate Tests`;
  return "\u25CF 100% covered \u2014 Generate Tests";
}

// src/providers/sidebarProvider.ts
var vscode11 = __toESM(require("vscode"));

// src/ui/webview.ts
var import_node_crypto2 = require("node:crypto");
var vscode10 = __toESM(require("vscode"));

// src/mutation/mutationOperators.ts
var OPERATOR_INFO = {
  comparison: { label: "Comparison", hint: "Add a test exactly at the limit." },
  boolean: { label: "Boolean", hint: "Add a test where only one of the conditions is true." },
  arithmetic: { label: "Arithmetic", hint: "Assert the exact result with values where + and -, or * and /, differ." },
  return: { label: "Return value", hint: "Assert the exact returned value on this path." },
  boundary: { label: "Boundary", hint: "Test the values on both sides of this number." }
};

// src/ui/webview.ts
var ALLOWED = /* @__PURE__ */ new Set([
  "refreshCoverage",
  "generateTests",
  "checkEnvironment",
  "selectModel",
  "installPackages",
  "openReview",
  "openFunction",
  "acceptTest",
  "rejectTest",
  "previewChanges",
  "runVerification",
  "showLog",
  "cancel"
]);
function connect(webview, session, view, state) {
  const media = vscode10.Uri.joinPath(session.context.extensionUri, "media");
  webview.options = { enableScripts: true, localResourceRoots: [media] };
  webview.html = page(webview, media, view);
  const send = () => void webview.postMessage(state());
  return vscode10.Disposable.from(
    session.onDidChange(send),
    webview.onDidReceiveMessage((message) => {
      if (message.command === "ready") send();
      else if (typeof message.command === "string" && ALLOWED.has(message.command)) {
        const args = Array.isArray(message.args) ? message.args.filter((a) => typeof a === "string" || typeof a === "number") : [];
        void vscode10.commands.executeCommand(`testforge.${message.command}`, ...args);
      }
    })
  );
}
function page(webview, media, view) {
  const nonce = (0, import_node_crypto2.randomBytes)(16).toString("base64");
  const asset = (name) => webview.asWebviewUri(vscode10.Uri.joinPath(media, name)).toString();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${asset("main.css")}">
<title>TestForge</title>
</head>
<body data-view="${view}">
<main id="app"></main>
<script nonce="${nonce}" src="${asset("main.js")}"></script>
</body>
</html>`;
}
var ReviewPanel = class {
  constructor(session) {
    this.session = session;
  }
  session;
  panel = null;
  open() {
    if (this.panel) {
      this.panel.reveal(void 0, true);
      return;
    }
    const panel = vscode10.window.createWebviewPanel("testforge.review", "TestForge Review", vscode10.ViewColumn.Active, { retainContextWhenHidden: true });
    panel.iconPath = vscode10.Uri.joinPath(this.session.context.extensionUri, "assets", "icon.png");
    const connection = connect(panel.webview, this.session, "review", () => this.state());
    panel.onDidDispose(() => {
      connection.dispose();
      this.panel = null;
    });
    this.panel = panel;
  }
  dispose() {
    this.panel?.dispose();
  }
  state() {
    const { activity, review } = this.session;
    return { activity, operators: OPERATOR_INFO, result: review?.result ?? null, decision: review?.decision ?? null };
  }
};

// src/providers/sidebarProvider.ts
var SidebarProvider = class {
  constructor(session) {
    this.session = session;
  }
  session;
  resolveWebviewView(view) {
    const connection = connect(view.webview, this.session, "sidebar", () => this.state());
    view.onDidDispose(() => connection.dispose());
  }
  state() {
    const { session } = this;
    const folder = session.folder();
    const report = folder && session.coverage.report(folder);
    const functions = (report?.files ?? []).flatMap(
      (file) => file.functions.map((f) => {
        const record = folder && session.record(folder, file.path, f.qualname);
        return {
          uri: vscode11.Uri.joinPath(folder.uri, file.path).toString(),
          file: file.path,
          qualname: f.qualname,
          line: f.line,
          percent: f.percent,
          verified: record && record.hash === f.hash ? { verdict: record.verdict, killed: record.killed, valid: record.valid } : null
        };
      })
    );
    const { review, environment } = session;
    return {
      project: folder?.name ?? null,
      environment,
      activity: session.activity,
      note: session.coverageNote,
      coverage: report && {
        percent: report.percent,
        coveredLines: report.coveredLines,
        totalLines: report.totalLines,
        timestamp: report.timestamp,
        stale: report.files.filter((f) => f.stale).length
      },
      functions,
      review: review && {
        qualname: review.result.qualname,
        verdict: review.result.verdict,
        decision: review.decision,
        killed: review.result.mutation?.killed ?? null,
        valid: review.result.mutation?.valid ?? null
      }
    };
  }
};

// src/session.ts
var os3 = __toESM(require("node:os"));
var vscode12 = __toESM(require("vscode"));

// src/ai/ollamaClient.ts
var http = __toESM(require("node:http"));
var https = __toESM(require("node:https"));
var os2 = __toESM(require("node:os"));
var PREFERRED = ["qwen3-coder", "qwen2.5-coder", "devstral", "codestral", "deepseek-coder-v2", "codegemma", "codellama", "starcoder2"];
var MAX_REPLY_TOKENS = 2048;
var LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
function recommendedModel(memoryBytes = os2.totalmem()) {
  return memoryBytes >= 15 * 1024 ** 3 ? "qwen2.5-coder:7b" : "qwen2.5-coder:3b";
}
function pickModel(models) {
  for (const family of PREFERRED) {
    const matches = models.filter((model) => model.name.startsWith(family));
    if (matches.length > 0) return matches.reduce((a, b) => b.size > a.size ? b : a);
  }
  return null;
}
var OllamaClient = class {
  base;
  constructor(endpoint, allowRemote = false) {
    try {
      this.base = new URL(endpoint.includes("://") ? endpoint : `http://${endpoint}`);
    } catch {
      throw new TestForgeError(`"${endpoint}" is not a valid Ollama address.`, "ollama");
    }
    if (!allowRemote && !LOOPBACK.has(this.base.hostname)) {
      throw new TestForgeError(
        `${this.base.host} is not this computer, so your code would leave it. Turn on "testforge.allowRemoteOllama" if that is intended.`,
        "ollama"
      );
    }
  }
  /** Ollama's version, or null when nothing is listening. */
  async version() {
    try {
      return (await this.request("GET", "/api/version", void 0, { timeoutMs: 3e3 })).version;
    } catch (error) {
      if (error instanceof TestForgeError && error.code === "ollama") return null;
      throw error;
    }
  }
  /** Installed local models. Entries that Ollama would forward to its cloud are left out. */
  async models() {
    const reply = await this.request("GET", "/api/tags", void 0, { timeoutMs: 1e4 });
    return (reply.models ?? []).filter((model) => !model.remote_host && !/[:-]cloud$/.test(model.name)).map((model) => ({ name: model.name, size: model.size ?? 0, parameterSize: model.details?.parameter_size ?? null }));
  }
  /** Stream a chat reply and return the full text. */
  async chat(options) {
    let text = "";
    let finished = false;
    let reason;
    const body = {
      model: options.model,
      messages: options.messages,
      format: options.format,
      stream: true,
      options: { temperature: 0.2, seed: 7, num_ctx: options.contextLength, num_predict: MAX_REPLY_TOKENS }
    };
    await this.request("POST", "/api/chat", body, {
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      onLine: (line) => {
        const part = JSON.parse(line);
        if (part.error) throw new TestForgeError(`Ollama: ${part.error}`, "model");
        text += part.message?.content ?? "";
        if (part.done) {
          finished = true;
          reason = part.done_reason;
        }
        options.onToken?.(text.length);
      }
    });
    if (!finished) throw new TestForgeError("Ollama closed the connection before the reply was complete.", "ollama");
    if (reason === "length") throw new TestForgeError(`The model was cut off after ${text.length} characters, probably because it was repeating itself. Try again or use a larger model.`, "model");
    return text;
  }
  request(method, route, body, options) {
    const { signal, onLine, timeoutMs } = options;
    const url = new URL(route, this.base);
    const transport = url.protocol === "https:" ? https : http;
    return new Promise((resolve3, reject) => {
      if (signal?.aborted) {
        reject(new TestForgeError("Cancelled.", "cancelled"));
        return;
      }
      const fail = (error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        request.destroy();
        reject(error);
      };
      const abort = () => fail(new TestForgeError("Cancelled.", "cancelled"));
      const request = transport.request(url, { method, headers: { "content-type": "application/json" } }, (response) => {
        response.setEncoding("utf8");
        const ok = response.statusCode === 200;
        let buffer = "";
        response.on("data", (chunk) => {
          buffer += chunk;
          if (!ok || !onLine) return;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          try {
            lines.filter((line) => line.trim()).forEach(onLine);
          } catch (error) {
            fail(error);
          }
        });
        response.on("error", (error) => fail(new TestForgeError(`Lost the connection to Ollama: ${error.message}`, "ollama")));
        response.on("end", () => {
          try {
            if (!ok) {
              const message = errorMessage(buffer) ?? `HTTP ${response.statusCode}`;
              throw new TestForgeError(`Ollama: ${message}`, response.statusCode === 404 ? "model" : "ollama");
            }
            if (onLine && buffer.trim()) onLine(buffer);
            const value = onLine ? void 0 : JSON.parse(buffer);
            clearTimeout(timer);
            signal?.removeEventListener("abort", abort);
            resolve3(value);
          } catch (error) {
            fail(error);
          }
        });
      });
      const timer = setTimeout(
        () => fail(new TestForgeError(`Ollama did not finish within ${timeoutMs / 1e3} seconds. Try a smaller model or raise "testforge.generationTimeoutSeconds".`, "ollama")),
        timeoutMs
      );
      signal?.addEventListener("abort", abort, { once: true });
      request.on("error", (error) => fail(new TestForgeError(`Can't reach Ollama at ${this.base.host}: ${error.message}`, "ollama")));
      request.end(body ? JSON.stringify(body) : void 0);
    });
  }
};
function errorMessage(body) {
  try {
    return JSON.parse(body).error ?? null;
  } catch {
    return null;
  }
}

// src/session.ts
var RECORDS = "testforge.verifications";
var Session = class {
  constructor(context, logger) {
    this.context = context;
    this.logger = logger;
    this.coverage = new CoverageProvider(context.globalStorageUri.fsPath);
    this.coverage.onDidChange(() => this.changed.fire());
  }
  context;
  logger;
  coverage;
  environment = null;
  activity = null;
  review = null;
  coverageNote = null;
  controller = null;
  tools = /* @__PURE__ */ new Map();
  changed = new vscode12.EventEmitter();
  onDidChange = this.changed.event;
  dispose() {
    this.controller?.abort();
    this.coverage.dispose();
    this.changed.dispose();
  }
  notify() {
    this.changed.fire();
  }
  /** The folder of the active file, or the first one. */
  folder(uri) {
    const wanted = uri ?? vscode12.window.activeTextEditor?.document.uri;
    return (wanted && vscode12.workspace.getWorkspaceFolder(wanted)) ?? vscode12.workspace.workspaceFolders?.[0];
  }
  pythonTools(folder) {
    const key = folder.uri.toString();
    let tools = this.tools.get(key);
    if (!tools) {
      tools = this.createTools(folder);
      this.tools.set(key, tools);
      tools.catch(() => this.tools.delete(key));
    }
    return tools;
  }
  async createTools(folder) {
    const python = await findPython(folder.uri.fsPath, {
      explicit: readSettings(folder.uri).pythonPath || void 0,
      suggested: await selectedInterpreter(folder.uri)
    });
    this.logger.info(`Using Python ${python.version} at ${python.executable} (pytest ${python.pytest ?? "missing"}, coverage ${python.coverage ?? "missing"})`);
    return new PythonTools(python, vscode12.Uri.joinPath(this.context.extensionUri, "python").fsPath);
  }
  ollama() {
    const settings = readSettings();
    return new OllamaClient(settings.ollamaEndpoint, settings.allowRemoteOllama);
  }
  /** Look at what is really installed right now. */
  async checkEnvironment() {
    this.tools.clear();
    const status = {
      python: null,
      pythonProblem: null,
      ollama: null,
      ollamaProblem: null,
      models: [],
      model: null,
      recommended: recommendedModel(os3.totalmem())
    };
    const folder = this.folder();
    if (folder) {
      try {
        status.python = (await this.pythonTools(folder)).python;
        const missing = [!status.python.pytest && "pytest", !status.python.coverage && "coverage"].filter(Boolean);
        if (missing.length) status.pythonProblem = `Missing ${missing.join(" and ")}`;
      } catch (error) {
        status.pythonProblem = describeError(error);
      }
    }
    try {
      const client = this.ollama();
      status.ollama = await client.version();
      if (status.ollama === null) status.ollamaProblem = "Not running";
      else {
        status.models = await client.models();
        const chosen = readSettings().model;
        status.model = chosen ? status.models.find((m) => m.name === chosen)?.name ?? null : pickModel(status.models)?.name ?? null;
        if (!status.model) status.ollamaProblem = chosen ? `${chosen} is not installed` : "No coding model installed";
      }
    } catch (error) {
      status.ollamaProblem = describeError(error);
    }
    this.environment = status;
    this.changed.fire();
    return status;
  }
  /** Run one job at a time, with progress and a working Cancel button. */
  async run(title, work) {
    if (this.controller) throw new TestForgeError(`TestForge is busy: ${this.activity?.title}. Wait for it or cancel it first.`, "internal");
    const controller = new AbortController();
    this.controller = controller;
    this.activity = { title, progress: null };
    this.changed.fire();
    let lastUpdate = 0;
    try {
      return await vscode12.window.withProgress(
        { location: vscode12.ProgressLocation.Window, title: `TestForge: ${title}` },
        () => work(controller.signal, (progress) => {
          const stageChanged = this.activity?.progress?.stage !== progress.stage;
          this.activity = { title, progress };
          if (stageChanged || performance.now() - lastUpdate > 100) {
            lastUpdate = performance.now();
            this.changed.fire();
          }
        })
      );
    } finally {
      this.controller = null;
      this.activity = null;
      this.changed.fire();
    }
  }
  cancel() {
    this.controller?.abort();
  }
  record(folder, file, qualname) {
    return this.records()[recordKey(folder, file, qualname)];
  }
  async saveRecord(folder, file, qualname, record) {
    await this.context.workspaceState.update(RECORDS, { ...this.records(), [recordKey(folder, file, qualname)]: record });
    this.changed.fire();
  }
  records() {
    return this.context.workspaceState.get(RECORDS, {});
  }
};
function recordKey(folder, file, qualname) {
  return `${folder.name}/${file}::${qualname}`;
}

// src/extension.ts
async function activate(context) {
  const output = vscode13.window.createOutputChannel("TestForge", { log: true });
  const logger = {
    info: (message) => output.info(message),
    error: (message, error) => output.error(`${message}: ${describeError(error)}`)
  };
  const session = new Session(context, logger);
  const panel = new ReviewPanel(session);
  const lenses = new CodeLensProvider(session);
  const command = (name, run) => vscode13.commands.registerCommand(`testforge.${name}`, async (...args) => {
    try {
      await run(...args);
    } catch (error) {
      await showError(session, error);
    }
  });
  context.subscriptions.push(
    output,
    session,
    panel,
    command("generateTests", async (uri, qualname) => generateTests(session, await resolveTarget(session, uri, qualname))),
    command("refreshCoverage", () => refreshCoverage(session)),
    command("runVerification", () => runVerification(session)),
    command("acceptTest", () => acceptTest(session)),
    command("rejectTest", () => rejectTest(session)),
    command("previewChanges", () => previewChanges(session)),
    command("selectModel", () => selectModel(session)),
    command("installPackages", () => installPackages(session)),
    command("checkEnvironment", () => session.checkEnvironment()),
    command("openReview", () => panel.open()),
    command("cancel", () => session.cancel()),
    command("showLog", () => output.show()),
    command("openTestFile", (uri) => vscode13.window.showTextDocument(vscode13.Uri.parse(uri))),
    command("openFunction", (uri, line) => vscode13.window.showTextDocument(vscode13.Uri.parse(uri), { selection: new vscode13.Range(line - 1, 0, line - 1, 0) })),
    vscode13.window.registerWebviewViewProvider("testforge.sidebar", new SidebarProvider(session)),
    vscode13.languages.registerCodeLensProvider({ language: "python", scheme: "file" }, lenses),
    vscode13.workspace.registerTextDocumentContentProvider(PREVIEW_SCHEME, new PreviewProvider(session)),
    vscode13.workspace.onDidCloseTextDocument((document) => {
      session.coverage.forget(document);
      lenses.forget(document);
    }),
    vscode13.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("testforge")) void session.checkEnvironment();
    })
  );
  await session.checkEnvironment();
  for (const folder of vscode13.workspace.workspaceFolders ?? []) {
    try {
      await session.coverage.load(folder, await session.pythonTools(folder), readSettings(folder.uri).coverageFile);
    } catch (error) {
      logger.error(`Could not load coverage for ${folder.name}`, error);
    }
  }
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  activate
});
//# sourceMappingURL=extension.js.map
