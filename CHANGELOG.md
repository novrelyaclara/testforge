# Changelog

## 0.3.0

- Removes only the wrong part of a failing test: one parametrize case or one check, not the whole test. The rest runs again from scratch.
- Names every removed part in the review and the log.

## 0.2.0

- Finds every limit a function compares against (such as `quantity >= 50`) and asks the model to test just below, at and just above it.
- A reply that runs away gets one retry with a request for fewer tests.

## 0.1.1

- A model that repeats itself is cut off instead of running until the time limit.
- A failed correction no longer discards tests that already work.
- The benchmark carries on after a stuck reply and saves results after every function.

## 0.1.0

First version.

- Finds untested functions from coverage.py data and marks them in the editor.
- Writes pytest tests with a local Ollama model.
- Runs them on a temporary copy, twice, with time, memory and access limits.
- Plants bugs one at a time and reports which ones the tests catch.
- Allows one repair attempt, then removes tests that still fail.
- Shows the evidence for review and writes nothing until you accept.
