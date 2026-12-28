# Contributing

You need Node.js 20+ and Python 3.10+.

```
npm install
npm run setup:python
npm test
```

Press F5 in VS Code to try the extension on the sample project.

## Where things are

`src/ai`, `src/mutation`, `src/verification` and `src/coverage/functionMapper.ts` don't import `vscode`. The demo, the benchmark and the tests run the same code as the extension. Please keep it that way.

All Python analysis is in `python/` and uses only the standard library, because it runs in the user's own environment.

## Rules for changes

- A mutant is killed only when a test that passed on the original fails on it. Crashes, timeouts and import errors never count.
- Never write to the user's project outside `acceptTest`. The pipeline tests check this after every run.
- Never report a number that wasn't measured.
- To add a mutation operator, add a generator function in `python/mutation_runner.py`, a case in `tests/python/test_tools.py`, and a label in `src/mutation/mutationOperators.ts`.
