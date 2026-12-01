# Contributing to Rvdder

Thanks for your interest in Rvdder.
This guide explains how to report problems, suggest changes, and open pull requests.

Rvdder is in early development, so its commands and file formats can still change.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
By taking part, you agree to follow it.

## Report a bug or request a feature

Search the [existing issues](https://github.com/bennyjo/rvdder/issues) first.
If no issue covers your problem, open one with the bug report or feature request template.

To report a security vulnerability, don't open an issue.
Follow the steps in [SECURITY.md](SECURITY.md) instead.

## Before you start on a change

For anything larger than a small fix, open an issue first and describe what you plan to change.
Agreeing on the approach before you write code saves you from reworking a pull request.

## Make a change

1. Fork the repository and create a branch from `main`.
1. Make your change, and add or update tests that cover it.
1. Update the README when your change affects how people use Rvdder.
1. Run the same checks that CI runs: build, typecheck, lint, and test.
   The Development section of the [README](README.md) lists the commands.
1. If your change affects what an agent sees or does with Rvdder, such as a command, its output, or the README's agent quick start, run the benchmark in [`bench/`](bench/README.md) and paste its `summary.md` tables into the pull request.
1. Open a pull request against `main` and fill in the template.

CI runs the typecheck, lint, and test jobs on every pull request and on every push to `main`.
The test job runs on Ubuntu, macOS, and Windows with Node.js 24, and on Ubuntu with Node.js 22.13, the lowest version that Rvdder supports.
On Windows, the tests for app recovery are skipped, because that behavior doesn't work there yet. The README lists these cases.
The maintainer reviews each pull request, and merges it once the checks pass.

## Commit messages

Use short, imperative subject lines with a type prefix, such as `fix: close the app when the daemon dies` or `docs: explain the lock file`.
Common types are `feat`, `fix`, `docs`, `test`, `ci`, and `chore`.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE), the same license that covers the project.
