# Security

## What TestForge runs

TestForge runs three kinds of Python code on your computer:

1. **Your own test suite**, in place, when you refresh coverage.
2. **Generated tests and the code they import**, in a temporary copy.
3. **Its own analysis scripts**, which only read source code.

It stays off in untrusted workspaces.

## How generated tests are contained

- A static check rejects imports such as `os`, `subprocess` and `socket`, and calls such as `open` and `eval`, before anything runs.
- Tests run in a separate process on a temporary copy that is deleted afterwards. `.env` files and private keys are not copied.
- API keys and other environment variables are not passed on.
- A Python audit hook blocks writes outside the copy, new processes and connections to other computers.
- Every run has a time limit. On Linux it also has a memory limit.

**This protects against accidents, not against malicious code.** Python audit hooks are not a security boundary, and tests can still read files your account can read. If you need stronger isolation, use TestForge inside a container or virtual machine, for example with VS Code Dev Containers.

## Reporting a problem

Please don't open a public issue for a vulnerability. Use the repository's private vulnerability reporting (Security → Report a vulnerability).
