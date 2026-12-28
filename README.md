# TestForge

TestForge writes pytest tests for your untested Python functions, then checks whether those tests are any good.

A local AI model writes the tests. TestForge runs them on a copy of your project, measures the coverage they add, and **plants small bugs in the function to see if the tests notice**. You see the evidence and decide. Nothing is written to your project until you accept.

Everything runs on your computer with [Ollama](https://ollama.com). There are no accounts, API keys or fees.

> **[SCREENSHOT PLACEHOLDER 1: CodeLens above untested functions, with the TestForge sidebar open]**

> **[SCREENSHOT PLACEHOLDER 2: Review tab with the generated tests, coverage and planted bugs]**

## Why planted bugs?

A test can run every line of a function and still check nothing. This one reaches 100% coverage of `apply_tax`, and would pass if the rate were wrong:

```python
def test_apply_tax():
    assert apply_tax(100) > 0
```

TestForge changes `<` to `<=`, `+` to `-`, `and` to `or`, and so on, one change at a time. If no test fails, that bug survived, and you can see exactly which one.

**Mutation score = killed mutants ÷ valid executed mutants × 100**

A mutant is killed only when a test that passed on your original code fails on the changed code. Mutants that crash on import, trip the sandbox or time out are listed but never counted.

## Getting started

You need:

- VS Code 1.90 or newer
- Python 3.10 or newer, with `pytest` and `coverage` in your project's environment
- Ollama, with a coding model such as `ollama pull qwen2.5-coder:7b` (about 5 GB; use `qwen2.5-coder:3b` with less than 16 GB of memory)

Then:

1. Open a Python project and click the TestForge icon in the activity bar. The Setup section shows what is missing.
2. Click **Measure Coverage**. This runs your existing tests once.
3. Click **⚠ Untested — Generate Tests** above a function.
4. Review the result, then choose **Accept Test**, **Reject Test** or **Preview Changes**.

## What happens when you click Generate Tests

1. The function, its class, imports and the helpers it uses are collected with Python's AST. So are its limits: for `quantity >= 50`, the model is told to test 49, 50 and 51.
2. The model writes tests as structured JSON.
3. A static check rejects unsafe code, copies of your function, mocks of it, and tests without a real assertion.
4. The tests run twice on a temporary copy, with different hash seeds, to catch unreliable ones.
5. If something fails, the model gets the traceback and one chance to fix it. The new version starts again at step 3. Whatever still fails is removed and listed: a single wrong case or check if possible, otherwise the whole test.
6. Coverage is compared with your existing tests.
7. Each planted bug runs in its own copy.

**Verified** means the tests pass, add coverage (or the function was already covered) and reach the minimum mutation score. **Weak evidence** means they pass but miss one of those goals. **Failed** tests can't be accepted.

## Mutations

| Type | Examples |
| --- | --- |
| Comparison | `<` ↔ `<=`, `>` ↔ `>=`, `==` ↔ `!=` |
| Boolean | `and` ↔ `or` |
| Arithmetic | `+` ↔ `-`, `*` ↔ `/`, `//` → `*`, also `+=` and friends |
| Return value | `True` → `False`, `5` → `6`, any expression → `None` |
| Boundary | `10` → `11` in comparisons, `range()` and slices |

## Settings

The most useful ones (search for `testforge` in Settings to see all):

| Setting | Default | |
| --- | --- | --- |
| `testforge.model` | automatic | Ollama model to use |
| `testforge.pythonPath` | automatic | Interpreter to use |
| `testforge.minimumMutationScore` | 70 | Below this, evidence is weak |
| `testforge.maxMutants` | 40 | Most planted bugs per function |
| `testforge.testTimeoutSeconds` | 30 | Time limit for generated tests |
| `testforge.sandboxExclude` | none | Data folders to leave out of the copy |

## Privacy

Your code goes only to the Ollama address in your settings, which must be this computer unless you turn on `testforge.allowRemoteOllama`. Models that Ollama would run in its cloud are left out of the list. TestForge collects no telemetry.

## Known limitations

- **A mutation score is evidence, not proof.** 100% means the planted bugs were caught, not that the tests are complete or the function is right.
- **Some survivors can't be killed.** In `clamp` in the sample project, `<` and `<=` behave the same. Such equivalent mutants lower the score, and telling them apart is up to you.
- **Tests describe what the code does now.** If the function has a bug, the tests may lock it in.
- **Small models make mistakes.** Expect some functions to fail, especially ones that need a database, network or complex setup.
- Tests that write outside the project copy, start processes or use the network are blocked, so such functions can't be verified.
- The sandbox prevents accidents. It is not a security boundary. See `SECURITY.md` in the repository.
- Files over 5 MB, links and `.env` files are not copied into the sandbox. Functions that need them will fail there.
- A function whose body is on the same line as `def` can't be measured by line coverage.

## Architecture

```
VS Code                      TypeScript core (no VS Code imports)       Python (standard library, in your environment)
CodeLens, sidebar, review →  pipeline ─ generate ─→ Ollama
                                      ├ inspect ──────────────────────→ context_extractor.py, coverage_analyzer.py
demo and benchmark ───────→           ├ validate ─────────────────────→ test_validator.py
                                      ├ run in sandbox ───────────────→ sandbox_runner.py (pytest, coverage, audit hook)
                                      └ mutate ───────────────────────→ mutation_runner.py
```

Mutants are made by changing the AST. The edit is then applied to the source text and parsed again. If the result isn't exactly the intended tree, the whole file is regenerated from the AST instead.

## Development

```
npm install
npm run setup:python   # environment for the sample project
npm run setup:ollama   # checks Ollama, downloads a model if there is none
npm test
npm run demo           # uses hand-written tests, clearly labelled, if Ollama isn't running
npm run package        # creates testforge.vsix
```

Press F5 to open the sample project with the extension running.

### Benchmark

```
npm run benchmark                                  # sample project, needs Ollama
npm run benchmark -- --model qwen2.5-coder:3b
npm run benchmark -- --project ../my-project --limit 20
```

It measures pass rate, coverage, mutation score and timing, and saves them with your machine and model to `benchmark-results/`. No results are published here, because they depend on both.

## Publishing

First replace `testforge-dev` in `package.json` with your own publisher ID, and add your repository:

```json
"repository": { "type": "git", "url": "https://github.com/YOU/testforge.git" }
```

Extension names must be unique on the Marketplace. If `testforge` is taken, change `name` and `displayName`.

**Visual Studio Marketplace.** Create a publisher at <https://marketplace.visualstudio.com/manage>. The simplest way to publish is to run `npm run package` and upload `testforge.vsix` on that page. With a personal access token (scope: Marketplace → Manage):

```
npx vsce login YOUR_PUBLISHER_ID
npx vsce publish --no-dependencies
```

Azure DevOps is retiring the global tokens this needs on January 27, 2027. After that, upload by hand or use [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension) from GitHub Actions.

**Open VSX** (used by VSCodium, Cursor and others). Create an account and a token at <https://open-vsx.org>, sign the publisher agreement, then:

```
npx ovsx create-namespace YOUR_PUBLISHER_ID -p YOUR_TOKEN
npx ovsx publish testforge.vsix -p YOUR_TOKEN
```

TestForge uses only standard VS Code APIs. Microsoft's Python extension is optional, and without it TestForge looks for `.venv` and then the system Python.

## License

MIT. See `LICENSE`.
