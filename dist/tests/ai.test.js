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

// tests/ai.test.ts
var import_strict = __toESM(require("node:assert/strict"));
var import_node_test = require("node:test");

// src/ai/ollamaClient.ts
var http = __toESM(require("node:http"));
var https = __toESM(require("node:https"));
var os = __toESM(require("node:os"));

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
var PREFERRED = ["qwen3-coder", "qwen2.5-coder", "devstral", "codestral", "deepseek-coder-v2", "codegemma", "codellama", "starcoder2"];
var MAX_REPLY_TOKENS = 2048;
var LOOPBACK = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
function recommendedModel(memoryBytes = os.totalmem()) {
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
    return new Promise((resolve, reject) => {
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
            resolve(value);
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
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    })
  };
}

// tests/ai.test.ts
var ask = { model: "m", messages: [], format: {}, contextLength: 2048 };
(0, import_node_test.test)("parser reads structured JSON, fences inside it, and plain fenced code", () => {
  import_strict.default.equal(parseTestCode('{"behaviours": [], "test_code": "x = 1"}'), "x = 1");
  import_strict.default.equal(parseTestCode(JSON.stringify({ test_code: '```python\nx = {"a": 1}\n```' })), 'x = {"a": 1}');
  import_strict.default.equal(parseTestCode('Here you go:\n```python\nx = {"a": 1}\n```\nEnjoy'), 'x = {"a": 1}');
  import_strict.default.equal(parseTestCode('<think>{hmm}</think>{"test_code": "y = 2"}'), "y = 2");
});
(0, import_node_test.test)("parser rejects malformed replies with a reason", () => {
  import_strict.default.throws(() => parseTestCode('{"test_code": "x'), /not valid JSON/);
  import_strict.default.throws(() => parseTestCode('{"code": "x"}'), /no "test_code"/);
  import_strict.default.throws(() => parseTestCode('{"test_code": "  "}'), /empty/);
});
(0, import_node_test.test)("client streams a reply, including multi-byte text split across chunks", async (t) => {
  const text = "\xE9\u2192\u2713 ".repeat(60);
  const server = await startFakeOllama([text]);
  t.after(() => server.close());
  let progress = 0;
  const reply = await new OllamaClient(server.url).chat({ ...ask, timeoutMs: 5e3, onToken: (n) => progress = n });
  import_strict.default.equal(reply, text);
  import_strict.default.equal(progress, text.length);
});
(0, import_node_test.test)("client detects the server, and its absence", async (t) => {
  const server = await startFakeOllama([]);
  t.after(() => server.close());
  import_strict.default.equal(await new OllamaClient(server.url).version(), "0.0.0-test");
  import_strict.default.equal(await new OllamaClient("http://127.0.0.1:9").version(), null);
});
(0, import_node_test.test)("models that Ollama would forward to its cloud are never offered", async (t) => {
  const server = await startFakeOllama([], [
    { name: "qwen3-coder:480b-cloud", size: 1 },
    { name: "some-model:latest", size: 1, remote_host: "https://ollama.com" },
    { name: "codellama:7b", size: 9 }
  ]);
  t.after(() => server.close());
  import_strict.default.deepEqual((await new OllamaClient(server.url).models()).map((m) => m.name), ["codellama:7b"]);
});
(0, import_node_test.test)("client reports server errors, timeouts and cancellation distinctly", async (t) => {
  const server = await startFakeOllama([{ status: 404, body: { error: 'model "m" not found' } }, "hang", "hang"]);
  t.after(() => server.close());
  const client = new OllamaClient(server.url);
  await import_strict.default.rejects(client.chat({ ...ask, timeoutMs: 5e3 }), { code: "model", message: /not found/ });
  await import_strict.default.rejects(client.chat({ ...ask, timeoutMs: 100 }), { code: "ollama", message: /did not finish/ });
  const controller = new AbortController();
  const pending = client.chat({ ...ask, timeoutMs: 5e3, signal: controller.signal });
  setTimeout(() => controller.abort(), 50);
  await import_strict.default.rejects(pending, { code: "cancelled" });
});
(0, import_node_test.test)("an address on another computer needs explicit permission", () => {
  import_strict.default.throws(() => new OllamaClient("http://example.com:11434"), /would leave it/);
  import_strict.default.throws(() => new OllamaClient("http://localhost.example.com"), /would leave it/);
  import_strict.default.doesNotThrow(() => new OllamaClient("http://192.168.1.5:11434", true));
  import_strict.default.doesNotThrow(() => new OllamaClient("localhost:11434"));
});
(0, import_node_test.test)("model choice prefers coding models and fits the recommendation to memory", () => {
  const model = (name, size) => ({ name, size, parameterSize: null });
  import_strict.default.equal(pickModel([model("llama3:8b", 5), model("qwen2.5-coder:3b", 2), model("qwen2.5-coder:7b", 5)])?.name, "qwen2.5-coder:7b");
  import_strict.default.equal(pickModel([model("llama3:8b", 5)]), null);
  import_strict.default.equal(recommendedModel(32 * 1024 ** 3), "qwen2.5-coder:7b");
  import_strict.default.equal(recommendedModel(8 * 1024 ** 3), "qwen2.5-coder:3b");
});
(0, import_node_test.test)("prompts carry the source, context and failure", () => {
  const context = {
    module: "pkg.mod",
    importStatement: "from pkg.mod import f",
    qualname: "f",
    functionName: "f",
    className: null,
    isAsync: true,
    decorators: ["cache"],
    targetSource: "async def f(): ...",
    classSource: null,
    imports: ["import math"],
    helpers: ["LIMIT = 3"],
    limits: ["`x > 3`: make `x` equal to each of 2, 3, 4"],
    hash: "h"
  };
  const user = buildPrompt(context, 4)[1].content;
  for (const part of ["from pkg.mod import f", "async def f()", "import math", "LIMIT = 3", "@cache", "asyncio.run", "each of 2, 3, 4", "4 of its lines"]) {
    import_strict.default.ok(user.includes(part), part);
  }
  const repair = buildRepairPrompt(context, "old code", "E assert 1 == 2").at(-1).content;
  import_strict.default.match(repair, /assert 1 == 2/);
  import_strict.default.match(repair, /must not change/);
});
//# sourceMappingURL=ai.test.js.map
