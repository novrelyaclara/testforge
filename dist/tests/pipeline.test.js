"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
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

// tests/pipeline.test.ts
var import_strict = __toESM(require("node:assert/strict"));
var import_node_crypto = require("node:crypto");
var fs7 = __toESM(require("node:fs/promises"));
var os2 = __toESM(require("node:os"));
var path7 = __toESM(require("node:path"));
var import_node_test = require("node:test");

// src/ai/ollamaClient.ts
var http = __toESM(require("node:http"));
var https = __toESM(require("node:https"));

// src/types.ts
var TestForgeError = class extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = "TestForgeError";
  }
  code;
};

// src/ai/ollamaClient.ts
var MAX_REPLY_TOKENS = 2048;
var LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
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
function pythonCandidates(root2, suggested) {
  const bin = process.platform === "win32" ? path.join("Scripts", "python.exe") : path.join("bin", "python");
  const environments = [".venv", "venv", "env"].map((name) => path.join(root2, name, bin)).filter((p) => fs.existsSync(p));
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
async function findPython(root2, options = {}) {
  if (options.explicit) {
    const environment = await probePython(options.explicit);
    if (environment) return environment;
    throw new TestForgeError(`"testforge.pythonPath" (${options.explicit}) is not a working Python 3.10 or newer.`, "python");
  }
  const candidates = pythonCandidates(root2, options.suggested);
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
function readCoverage(tools2, root2, reportFile) {
  return tools2.json("coverage_analyzer.py", ["report", "--root", root2, "--coverage", reportFile]);
}
async function outline(tools2, source) {
  return (await tools2.json("coverage_analyzer.py", ["outline"], { input: source })).functions;
}
async function runCoverage(tools2, root2, outDir, options) {
  requirePackages(tools2.python);
  await fs2.mkdir(outDir, { recursive: true });
  const dataFile = path2.join(outDir, "coverage.data");
  const reportFile = path2.join(outDir, "coverage.json");
  await Promise.all([dataFile, reportFile].map((file) => fs2.rm(file, { force: true })));
  const python = tools2.python.executable;
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: "1", PYTHONUTF8: "1" };
  const tests = await runProcess(
    python,
    ["-m", "coverage", "run", `--data-file=${dataFile}`, "--source=.", "-m", "pytest", "-q", "-p", "no:cacheprovider"],
    { cwd: root2, env, ...options }
  );
  const log = [tests.stdout, tests.stderr].filter(Boolean).join("\n").trim();
  if (tests.timedOut) {
    throw new TestForgeError(`Your test suite did not finish in ${options.timeoutMs / 1e3} seconds. Raise "testforge.coverageTimeoutSeconds".`, "coverage");
  }
  if (![0, 1, 5].includes(tests.code ?? -1)) {
    throw new TestForgeError(`pytest could not run your tests (exit code ${tests.code}).
${log.slice(-2e3)}`, "coverage");
  }
  const report2 = await runProcess(
    python,
    ["-m", "coverage", "json", "--ignore-errors", `--data-file=${dataFile}`, "-o", reportFile],
    { cwd: root2, env, timeoutMs: 12e4, signal: options.signal }
  );
  if (report2.code !== 0 && !await exists(reportFile)) {
    throw new TestForgeError(`coverage.py could not write a report: ${(report2.stdout + report2.stderr).trim()}`, "coverage");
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

// src/verification/pipeline.ts
var fs6 = __toESM(require("node:fs/promises"));
var path6 = __toESM(require("node:path"));

// src/utils/logger.ts
function describeError(error) {
  return error instanceof Error ? error.message : String(error);
}

// src/mutation/mutationEngine.ts
var fs4 = __toESM(require("node:fs/promises"));
var path4 = __toESM(require("node:path"));

// src/verification/testRunner.ts
var fs3 = __toESM(require("node:fs/promises"));
var path3 = __toESM(require("node:path"));
var PASSED_VARIABLES = ["PATH", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "LANG", "LC_ALL", "TZ", "LD_LIBRARY_PATH"];
function sandboxEnvironment(sandbox, tools2, targetFile, hashSeed) {
  const temporary = path3.join(sandbox.root, ".testforge-tmp");
  const env = {};
  for (const name of PASSED_VARIABLES) if (process.env[name] !== void 0) env[name] = process.env[name];
  const paths = [sandbox.root, path3.join(sandbox.root, "src"), path3.dirname(path3.join(sandbox.root, targetFile))];
  return {
    ...env,
    HOME: temporary,
    USERPROFILE: temporary,
    TMPDIR: temporary,
    TEMP: temporary,
    TMP: temporary,
    PYTHONPATH: paths.join(path3.delimiter),
    PYTHONHASHSEED: String(hashSeed),
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONUTF8: "1",
    ...tools2.python.userBase ? { PYTHONUSERBASE: tools2.python.userBase } : {}
  };
}
async function runTests(tools2, sandbox, options) {
  await fs3.mkdir(path3.join(sandbox.root, ".testforge-tmp"), { recursive: true });
  const reportFile = path3.join(sandbox.root, ".testforge-tmp", "report.json");
  await fs3.rm(reportFile, { force: true });
  const args = [
    path3.join(tools2.scripts, "sandbox_runner.py"),
    "--root",
    sandbox.root,
    "--test",
    path3.join(sandbox.root, options.testFile),
    "--target",
    path3.join(sandbox.root, options.targetFile),
    "--report",
    reportFile,
    "--memory-mb",
    String(options.memoryMb),
    ...options.coverage ? ["--coverage"] : [],
    ...options.failFast ? ["--fail-fast"] : []
  ];
  const result = await runProcess(tools2.python.executable, args, {
    cwd: sandbox.root,
    env: sandboxEnvironment(sandbox, tools2, options.targetFile, options.hashSeed),
    timeoutMs: options.timeoutMs,
    signal: options.signal,
    maxOutput: 512 * 1024
  });
  let report2 = null;
  if (!result.timedOut) {
    try {
      report2 = JSON.parse(await fs3.readFile(reportFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw new TestForgeError(`The test runner wrote an unreadable report: ${error.message}`, "internal");
      }
    }
  }
  const output = [result.stdout, result.stderr].join("\n").replaceAll(sandbox.root + path3.sep, "").trim();
  return { report: report2, timedOut: result.timedOut, output, durationMs: result.durationMs };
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
  const report2 = run.report;
  if (!report2) return invalid(`The test process crashed. ${run.output.slice(-300)}`.trim());
  if (report2.violations.length > 0) return invalid(`Blocked by the sandbox: ${report2.violations[0]}`);
  if (report2.collectionErrors.length > 0) return invalid(`The module no longer imports: ${report2.collectionErrors[0].slice(-300)}`);
  if (!report2.targetLoaded) return invalid("The mutated file was not the one that got imported.");
  for (const [id, test2] of Object.entries(report2.tests)) {
    if (test2.outcome === "failed" && passing.has(id)) {
      return { status: "killed", killedBy: id.split("::").slice(1).join("::"), detail: test2.message };
    }
  }
  const complete = [...passing].every((id) => report2.tests[id]?.outcome === "passed");
  return complete ? { status: "survived", killedBy: null, detail: null } : invalid("Some tests could not run against this mutant.");
}
async function runMutationTesting(tools2, base, options) {
  const generated = await tools2.json(
    "mutation_runner.py",
    [
      "--file",
      path4.join(base.root, options.targetFile),
      "--qualname",
      options.qualname,
      "--out",
      path4.join(base.home, "mutants"),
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
        await sandbox.write(options.targetFile, await fs4.readFile(file, "utf8"));
        const run = await runTests(tools2, sandbox, { ...options, hashSeed: 0, failFast: true });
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
var fs5 = __toESM(require("node:fs/promises"));
var os = __toESM(require("node:os"));
var path5 = __toESM(require("node:path"));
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
  constructor(home, root2) {
    this.home = home;
    this.root = root2;
  }
  home;
  root;
  static async create(projectRoot, exclude = []) {
    const home = await fs5.realpath(await fs5.mkdtemp(path5.join(os.tmpdir(), "testforge-")));
    const sandbox = new _Sandbox(home, path5.join(home, "project"));
    try {
      let total = 0;
      const skipped = /* @__PURE__ */ new Set([...SKIPPED_FOLDERS, ...exclude]);
      const copy = async (from, to) => {
        await fs5.mkdir(to, { recursive: true });
        for (const entry of await fs5.readdir(from, { withFileTypes: true })) {
          const source = path5.join(from, entry.name);
          if (skipped.has(entry.name) || SECRET_FILE.test(entry.name)) continue;
          if (entry.isDirectory()) {
            const isVirtualEnvironment = await fs5.access(path5.join(source, "pyvenv.cfg")).then(() => true, () => false);
            if (!isVirtualEnvironment) await copy(source, path5.join(to, entry.name));
          } else if (entry.isFile()) {
            const { size } = await fs5.stat(source);
            if (size > MAX_FILE_BYTES) continue;
            total += size;
            if (total > MAX_TOTAL_BYTES) {
              throw new TestForgeError('This project is too large to copy. List data folders in "testforge.sandboxExclude".', "sandbox");
            }
            await fs5.copyFile(source, path5.join(to, entry.name), fs5.constants.COPYFILE_FICLONE);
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
    const home = path5.join(this.home, name);
    await fs5.cp(this.root, path5.join(home, "project"), { recursive: true, mode: fs5.constants.COPYFILE_FICLONE });
    return new _Sandbox(home, path5.join(home, "project"));
  }
  async write(relative, content) {
    const file = path5.resolve(this.root, relative);
    if (!file.startsWith(this.root + path5.sep)) throw new TestForgeError(`${relative} is outside the sandbox.`, "sandbox");
    await fs5.mkdir(path5.dirname(file), { recursive: true });
    await fs5.writeFile(file, content, "utf8");
    return file;
  }
  async dispose() {
    await fs5.rm(this.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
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
  const failures = Object.entries(run.report.tests).filter(([, test2]) => test2.outcome === "failed" || test2.outcome === "error").map(([id, test2]) => `${id}
${test2.traceback ?? test2.message ?? ""}`);
  return failures.length > 0 ? `${failures.length} test(s) failed on the original code:

${failures.join("\n\n")}` : run.output;
}

// src/verification/pipeline.ts
var MAX_TRIM_ROUNDS = 15;
async function verifyFunction(input) {
  const { tools: tools2, generator, settings: settings2, signal, baseline } = input;
  requirePackages(tools2.python);
  const report2 = (progress) => input.onProgress?.(progress);
  const log = [];
  let generationMs = 0;
  let verificationMs = 0;
  let repaired = false;
  let firstRun = null;
  let testFile = null;
  const dropped = [];
  report2({ stage: "context", message: "Reading the function and its context" });
  const context = await tools2.json(
    "context_extractor.py",
    ["--root", input.root, "--file", path6.join(input.root, input.file), "--qualname", baseline.qualname],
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
    report2({ stage: "done", message: reasons[0] });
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
    report2({ stage: "validate", message: "Checking the test code before running it" });
    const { functionName, className, module: module2 } = context;
    const validation2 = await tools2.json("test_validator.py", [], {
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
    report2({ stage: "repair", message: "Asking for one correction" });
    const hooks = { signal, onToken: (n) => report2({ stage: "repair", message: `Writing a correction \xB7 ${n} characters` }) };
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
  report2({ stage: "generate", message: `Waiting for ${generator.label}` });
  const draft = await timed(
    "generation",
    () => generator.generate(context, baseline.missingLines.length, {
      signal,
      onToken: (n) => report2({ stage: "generate", message: `Writing tests \xB7 ${n} characters` })
    })
  );
  let validation = await timed("verification", () => validate(draft));
  if (!validation.ok) validation = await tryRepair(draft, describeValidation(validation)) ?? validation;
  if (!validation.ok) {
    return result("failed", ["The generated test file was rejected before it ran.", ...validation.errors], validation);
  }
  const chosenFile = await proposeTestFile(input.root, input.file, baseline.qualname);
  testFile = chosenFile;
  const sandbox = await timed("verification", () => Sandbox.create(input.root, settings2.sandboxExclude));
  try {
    const runOriginal = (code) => timed("verification", async () => {
      report2({ stage: "execute", message: "Running the tests on the original code" });
      await sandbox.write(chosenFile, code);
      const options = { testFile: chosenFile, targetFile: input.file, timeoutMs: settings2.testTimeoutMs, memoryMb: settings2.memoryMb, signal };
      const first = await runTests(tools2, sandbox, { ...options, hashSeed: 0, coverage: true });
      log.push(`Original code, run 1:
${first.output}`);
      if (!repaired) {
        const outcomes = Object.values(first.report?.tests ?? {});
        firstRun ??= { passed: outcomes.filter((t) => t.outcome === "passed").length, total: outcomes.length };
      }
      const problem = runProblem(first);
      if (problem) return { passing: /* @__PURE__ */ new Set(), failing: failuresOf(first), problem: `${problem}
${describeRun(first, options.timeoutMs)}`, coverage: [], durationMs: first.durationMs };
      const second = await runTests(tools2, sandbox, { ...options, hashSeed: 1 });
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
    report2({ stage: "coverage", message: "Measuring coverage" });
    const coverage = coverageDelta(baseline, run.coverage);
    const mutation = await timed(
      "verification",
      () => runMutationTesting(tools2, sandbox, {
        targetFile: input.file,
        qualname: baseline.qualname,
        testFile: chosenFile,
        passing: run.passing,
        maxMutants: settings2.maxMutants,
        concurrency: settings2.concurrency,
        // Mutants get four times the normal duration, with a floor for slow machines.
        timeoutMs: Math.min(settings2.testTimeoutMs, Math.max(1e4, run.durationMs * 4)),
        memoryMb: settings2.memoryMb,
        signal,
        onProgress: (completed, total) => report2({ stage: "mutate", message: `Planted bugs tested: ${completed} of ${total}`, completed, total })
      })
    );
    const { verdict, reasons } = decide(coverage, mutation, settings2.minimumMutationScore);
    if (dropped.length > 0) reasons.push(`Removed ${dropped.length} test(s) or check(s) that were wrong or checked nothing: ${dropped.slice(0, 5).map((d) => d.name).join("; ")}${dropped.length > 5 ? `; and ${dropped.length - 5} more (see the log)` : ""}.`);
    return result(verdict, reasons, validation, coverage, mutation);
  } finally {
    await sandbox.dispose();
  }
}
async function proposeTestFile(root2, file, qualname) {
  const isDirectory = (name) => fs6.stat(path6.join(root2, name)).then((s) => s.isDirectory(), () => false);
  const folder = !await isDirectory("tests") && await isDirectory("test") ? "test" : "tests";
  const slug = (text) => text.replace(/\W+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
  const stem = `test_${slug(path6.posix.basename(file, ".py"))}_${slug(qualname)}`;
  for (let n = 1; ; n++) {
    const candidate = `${folder}/${stem}${n === 1 ? "" : `_${n}`}.py`;
    if (!await exists(path6.join(root2, candidate))) return candidate;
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
  const failed = Object.entries(run.report?.tests ?? {}).filter(([, test2]) => test2.outcome === "failed" || test2.outcome === "error");
  return failed.map(([id, test2]) => ({
    test: id.replace(/\[.*$/s, "").split("::").slice(1).join("::"),
    line: test2.line ?? null,
    case: test2.case ?? null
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

// tests/support/fakeOllama.ts
var http2 = __toESM(require("node:http"));
async function startFakeOllama(replies, models = [{ name: "qwen2.5-coder:7b", size: 47e8 }]) {
  const requests = [];
  const server = http2.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => body += chunk);
    request.on("end", () => {
      if (request.url === "/api/version") return response.end(JSON.stringify({ version: "0.0.0-test" }));
      if (request.url === "/api/tags") return response.end(JSON.stringify({ models }));
      requests.push(JSON.parse(body));
      const reply = replies.shift();
      if (reply === "hang") return response.write(`${JSON.stringify({ message: { content: "x" }, done: false })}
`);
      if (reply === "endless") return response.end(`${JSON.stringify({ message: { content: "again ".repeat(50) }, done: true, done_reason: "length" })}
`);
      if (reply === void 0) return response.writeHead(500).end(JSON.stringify({ error: "no scripted reply left" }));
      if (typeof reply !== "string") return response.writeHead(reply.status).end(JSON.stringify(reply.body));
      const lines = [...reply.match(/[\s\S]{1,40}/g) ?? []].map((content) => JSON.stringify({ message: { content }, done: false }));
      const data = Buffer.from([...lines, JSON.stringify({ done: true, done_reason: "stop" })].join("\n") + "\n");
      for (let i = 0; i < data.length; i += 97) response.write(data.subarray(i, i + 97));
      return response.end();
    });
  });
  await new Promise((resolve3) => server.listen(0, "127.0.0.1", resolve3));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve3) => {
      server.closeAllConnections();
      server.close(() => resolve3());
    })
  };
}
var asReply = (code) => JSON.stringify({ behaviours: ["scripted"], test_code: code });

// tests/pipeline.test.ts
var REPO = path7.resolve(__dirname, "..", "..");
var settings = { testTimeoutMs: 2e4, maxMutants: 40, concurrency: 2, memoryMb: 4096, minimumMutationScore: 70, sandboxExclude: [] };
var root;
var scratch;
var tools;
var report;
var reference = (name) => fs7.readFile(path7.join(REPO, "examples", "reference_tests", `${name}.py`), "utf8");
async function fingerprint(folder) {
  const hash = (0, import_node_crypto.createHash)("sha256");
  const names = (await fs7.readdir(folder, { recursive: true })).sort();
  for (const name of names) {
    const file = path7.join(folder, name);
    hash.update(name);
    if ((await fs7.stat(file)).isFile()) hash.update(await fs7.readFile(file));
  }
  return hash.digest("hex");
}
async function leftovers() {
  return (await fs7.readdir(os2.tmpdir())).filter((name) => /^testforge-(?!test-)/.test(name)).sort();
}
async function verify(qualname, replies, options = {}) {
  const server = await startFakeOllama(replies);
  const stages = [];
  const beforeRun = await fingerprint(root);
  const temporary = await leftovers();
  try {
    const file = report.files.find((f) => f.functions.some((fn) => fn.qualname === qualname));
    const result = await verifyFunction({
      tools,
      root,
      file: file.path,
      baseline: file.functions.find((f) => f.qualname === qualname),
      generator: new OllamaTestGenerator(new OllamaClient(server.url), "scripted", { timeoutMs: 1e4, contextLength: 2048 }),
      settings: { ...settings, ...options },
      onProgress: (p) => stages.at(-1) !== p.stage && stages.push(p.stage)
    });
    return { result, stages, requests: server.requests.length, prompts: server.requests.map((r) => r.messages.at(-1).content) };
  } finally {
    await server.close();
    import_strict.default.equal(await fingerprint(root), beforeRun, "the project must never change");
    import_strict.default.deepEqual(await leftovers(), temporary, "temporary folders must be removed");
  }
}
(0, import_node_test.before)(async () => {
  scratch = await fs7.mkdtemp(path7.join(os2.tmpdir(), "testforge-test-"));
  root = path7.join(scratch, "project");
  const sample = path7.join(REPO, "examples", "sample_project");
  await fs7.cp(sample, root, { recursive: true, filter: (source) => !/\.venv|__pycache__/.test(source) });
  tools = new PythonTools(await findPython(sample), path7.join(REPO, "python"));
  const { reportFile } = await runCoverage(tools, root, path7.join(scratch, "coverage"), { timeoutMs: 6e4 });
  report = await readCoverage(tools, root, reportFile);
});
(0, import_node_test.after)(() => fs7.rm(scratch, { recursive: true, force: true }));
(0, import_node_test.test)("coverage run finds uncovered functions and leaves the project clean", async () => {
  const functions = Object.fromEntries(report.files.flatMap((f) => f.functions).map((f) => [f.qualname, f.percent]));
  import_strict.default.equal(functions.subtotal, 100);
  import_strict.default.equal(functions.bulk_discount, 0);
  import_strict.default.equal(functions["Inventory.remove"], 0);
  import_strict.default.equal(functions.clamp, 0, "files that no test imports are reported too");
  import_strict.default.deepEqual((await fs7.readdir(root)).sort(), ["README.md", "pyproject.toml", "shopkit", "tests"]);
});
(0, import_node_test.test)("good tests are verified end to end", async () => {
  const { result, stages, requests } = await verify("bulk_discount", [asReply(await reference("bulk_discount"))]);
  import_strict.default.equal(result.verdict, "verified");
  import_strict.default.deepEqual([result.coverage?.before, result.coverage?.after], [0, 100]);
  import_strict.default.equal(result.mutation?.score, 100);
  import_strict.default.ok(result.mutation.valid >= 10);
  import_strict.default.ok(result.mutation.mutants.every((m) => m.status !== "killed" || m.killedBy && m.detail));
  import_strict.default.equal(result.testFile, "tests/test_pricing_bulk_discount.py");
  import_strict.default.equal(result.repaired, false);
  import_strict.default.equal(requests, 1);
  import_strict.default.deepEqual(stages, ["context", "generate", "validate", "execute", "coverage", "mutate", "done"]);
});
(0, import_node_test.test)("equivalent mutants survive and lower the score", async () => {
  const { result } = await verify("clamp", [asReply(await reference("clamp"))]);
  const survivors = result.mutation.mutants.filter((m) => m.status === "survived").map((m) => m.description).sort();
  import_strict.default.deepEqual(survivors, ["< \u2192 <=", "> \u2192 >="]);
  import_strict.default.equal(result.verdict, "weak");
});
(0, import_node_test.test)("tests that only run the code are exposed by surviving mutants", async () => {
  const code = "from shopkit.pricing import bulk_discount\n\ndef test_runs():\n    for q in (1, 10, 50):\n        assert bulk_discount(q, 2.0) > 0\n";
  const { result } = await verify("bulk_discount", [asReply(code)]);
  import_strict.default.equal(result.verdict, "weak");
  import_strict.default.ok(result.coverage.after > 80, "coverage alone looks good");
  import_strict.default.ok(result.mutation.score < 70);
});
(0, import_node_test.test)("a wrong expectation gets one repair, validated from scratch", async () => {
  const good = await reference("clamp");
  const wrong = good.replace("clamp(5, 0, 10) == 5", "clamp(5, 0, 10) == 6");
  const { result, requests, prompts, stages } = await verify("clamp", [asReply(wrong), asReply(good)]);
  import_strict.default.equal(requests, 2);
  import_strict.default.match(prompts[1], /assert 5 == 6/, "the model sees the traceback");
  import_strict.default.equal(result.repaired, true);
  import_strict.default.deepEqual(result.firstRun, { passed: 3, total: 4 });
  import_strict.default.equal(result.tests.length, 4);
  import_strict.default.ok(stages.includes("repair"));
});
(0, import_node_test.test)("if the repair is still wrong, only failing tests are removed, and that is reported", async () => {
  const wrong = (await reference("clamp")).replace("clamp(5, 0, 10) == 5", "clamp(5, 0, 10) == 6");
  const { result, requests } = await verify("clamp", [asReply(wrong), asReply(wrong)]);
  import_strict.default.equal(requests, 2, "never a second repair");
  import_strict.default.deepEqual(result.dropped, [{ name: "test_inside_range", reason: "failed on the original code" }]);
  import_strict.default.ok(!result.code.includes("test_inside_range"));
  import_strict.default.match(result.reasons.join(" "), /Removed 1 test\(s\) or check\(s\)/);
});
(0, import_node_test.test)("correct parts of real, partly wrong model output are kept", async () => {
  const recorded = (name) => fs7.readFile(path7.join(REPO, "tests", "fixtures", "model_output", `${name}.py`), "utf8");
  for (const name of ["Inventory.needs_reorder", "shipping_cost", "is_valid_sku"]) {
    const reply = asReply(await recorded(name));
    const { result } = await verify(name, [reply, reply]);
    import_strict.default.notEqual(result.verdict, "failed", `${name}: ${result.reasons.join(" ")}`);
    import_strict.default.ok(result.mutation.killed > 0, name);
    import_strict.default.ok(result.dropped.length > 0, name);
  }
  const hopeless = asReply(await recorded("Inventory.remove"));
  import_strict.default.equal((await verify("Inventory.remove", [hopeless, hopeless])).result.verdict, "failed", "nothing in it is right");
});
(0, import_node_test.test)("a stuck correction keeps the tests that already work", async () => {
  const wrong = (await reference("clamp")).replace("clamp(5, 0, 10) == 5", "clamp(5, 0, 10) == 6");
  const { result } = await verify("clamp", [asReply(wrong), "endless"]);
  import_strict.default.equal(result.tests.length, 3);
  import_strict.default.equal(result.repaired, false);
  import_strict.default.match(result.log, /No correction was received/);
});
(0, import_node_test.test)("one stuck reply does not stop the benchmark or lose results", async (t) => {
  const server = await startFakeOllama(["endless", "endless", asReply(await reference("Inventory.needs_reorder"))]);
  t.after(() => server.close());
  const output = path7.join(scratch, "results");
  const { code, stdout, stderr } = await runProcess(
    process.execPath,
    [path7.join(REPO, "dist", "cli.js"), "benchmark", "--project", root, "--endpoint", server.url, "--limit", "2", "--output", output],
    // The copied project has no .venv, so put the test environment first on PATH.
    { timeoutMs: 6e4, env: { ...process.env, PATH: [path7.dirname(tools.python.executable), process.env.PATH].join(path7.delimiter) } }
  );
  import_strict.default.equal(code, 0, stderr);
  import_strict.default.match(stdout, /NO REPLY {2}Inventory\.remove/);
  import_strict.default.match(stdout, /VERIFIED {2}Inventory\.needs_reorder/);
  const saved = (await fs7.readdir(output)).find((name) => name.endsWith(".json"));
  const { summary } = JSON.parse(await fs7.readFile(path7.join(output, saved), "utf8"));
  import_strict.default.deepEqual([summary.functions, summary.unanswered, summary.verified], [2, 1, 1]);
});
(0, import_node_test.test)("unsafe code is rejected before it runs", async () => {
  const unsafe = asReply('import subprocess\nfrom shopkit.validation import clamp\n\ndef test_x():\n    subprocess.run(["true"])\n    assert clamp(1, 0, 2) == 1\n');
  const { result, stages } = await verify("clamp", [unsafe, unsafe]);
  import_strict.default.equal(result.verdict, "failed");
  import_strict.default.match(result.reasons.join(" "), /subprocess/);
  import_strict.default.equal(result.testFile, null);
  import_strict.default.ok(!stages.includes("execute"));
});
(0, import_node_test.test)("the sandbox blocks writes that static checks can't see", async () => {
  const target = path7.join(scratch, "escaped.txt");
  const sneaky = asReply(`import pathlib
from shopkit.validation import clamp

def test_x():
    pathlib.Path(${JSON.stringify(target)}).write_text("x")
    assert clamp(1, 0, 2) == 1
`);
  const { result } = await verify("clamp", [sneaky, sneaky]);
  import_strict.default.equal(result.verdict, "failed");
  import_strict.default.match(result.log, /outside the sandbox/);
  await import_strict.default.rejects(fs7.access(target));
});
(0, import_node_test.test)("endless tests are stopped", async () => {
  const endless = asReply("from shopkit.validation import clamp\n\ndef test_x():\n    while clamp(1, 0, 2) == 1:\n        pass\n    assert clamp(1, 0, 2) == 2\n");
  const { result } = await verify("clamp", [endless, endless], { testTimeoutMs: 3e3 });
  import_strict.default.equal(result.verdict, "failed");
  import_strict.default.match(result.reasons.join(" "), /timed out/);
});
(0, import_node_test.test)("a garbled reply is asked for again, without using up the repair", async () => {
  const { result, requests } = await verify("clamp", ['{"test_code": "x', asReply(await reference("clamp"))]);
  import_strict.default.equal(requests, 2);
  import_strict.default.equal(result.repaired, false);
  import_strict.default.equal(result.coverage?.after, 100);
});
(0, import_node_test.test)("a runaway reply gets one shorter retry", async () => {
  const { result, prompts } = await verify("bulk_discount", ["endless", asReply(await reference("bulk_discount"))]);
  import_strict.default.equal(result.verdict, "verified");
  import_strict.default.match(prompts[1], /at most 6 short tests/);
});
(0, import_node_test.test)("the prompt names the exact limits of the function", async () => {
  const { prompts } = await verify("bulk_discount", [asReply(await reference("bulk_discount"))]);
  for (const points of ["-1, 0, 1", "9, 10, 11", "49, 50, 51"]) import_strict.default.ok(prompts[0].includes(points), points);
});
(0, import_node_test.test)("the mutant limit is respected and disclosed", async () => {
  const { result } = await verify("bulk_discount", [asReply(await reference("bulk_discount"))], { maxMutants: 4 });
  import_strict.default.equal(result.mutation.mutants.length, 4);
  import_strict.default.equal(result.mutation.notSelected, result.mutation.generated - 4);
  import_strict.default.match(result.reasons.join(" "), /were not run because of the limit/);
});
(0, import_node_test.test)("outline ignores comments and movement but notices real edits", async () => {
  const hash = async (source) => (await outline(tools, source))[0].hash;
  const original = await hash("def f(x):\n    return x + 1\n");
  import_strict.default.equal(await hash("\n\n# note\ndef f(x):\n    # why\n    return x + 1\n"), original);
  import_strict.default.notEqual(await hash("def f(x):\n    return x + 2\n"), original);
});
//# sourceMappingURL=pipeline.test.js.map
