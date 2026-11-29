# Benchmark: plain Playwright compared with Rvdder

This folder holds the benchmark behind the measured comparison in the main [README](../README.md), and its raw results.
A headless [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) agent does the same task on the sample app several times in two ways: with plain Playwright, and with Rvdder.
The script records what each run cost and checks the test that the run left behind.

## The task

The agent gets the prompt in [`prompts/task.md`](prompts/task.md).
It asks the agent to add a note titled "Groceries" through the app's user interface, confirm that the note appears, and leave a Playwright test in `tests/` that replays the flow and checks for the note.
The only difference between the two approaches is the tool paragraph that replaces `{{TOOL}}`:

- `playwright`: [`prompts/playwright.md`](prompts/playwright.md), one sentence that points the agent at Playwright's `_electron` API.
- `rvdder`: [`prompts/rvdder.md`](prompts/rvdder.md), with the README's "Agent quick start" and "Commands" sections pasted in, because the model doesn't know Rvdder from its training.

Each run's full prompt is saved next to its results.

## Setup

- The agent runs on the host with `claude -p`, the model that `--model` names, and only the `Bash`, `Read`, `Write`, `Edit`, `Glob`, and `Grep` tools. It runs without user settings, MCP servers, skills, or `CLAUDE.md` files.
- Everything the agent runs goes to a Linux container, built from the [`Dockerfile`](Dockerfile), with Node.js 22, a virtual display (Xvfb), Electron 45, Playwright 1.64, and Rvdder built from this repository. No app window opens on the host.
- The hook in [`guard.mjs`](guard.mjs) blocks any shell command that isn't a single `docker exec` into the container, and any file tool call outside the run's project folder. The summary counts blocked calls separately from failed ones.
- Each run starts with a new project folder that holds a copy of `fixtures/sample-app` in `app/`, a `package.json`, and a `playwright.config.ts`, and a new container. The runs alternate between the two approaches.

## Metrics

[`metrics.mjs`](metrics.mjs) reads each run's `stream-json` transcript:

- **Wall time**: from starting `claude -p` until it exits.
- **Tool calls** and **shell commands**: the tool calls in the transcript, and those that used `Bash`.
- **Failed tool calls**: tool results that Claude Code marked as errors, such as a command that exited with a non-zero code. Calls that the guard blocked are counted separately.
- **Test runs**: shell commands that ran `npx playwright test`, and whether the first of them passed. A run passed when the command succeeded and its output reports passed tests and no failed ones, because a pipe such as `| tail` hides the exit code.
- **Tokens and cost**: the model usage and the list-price cost that Claude Code reports at the end of the run. Input tokens include prompt-cache reads, which cost less than uncached input.
- **Helper scripts**: script files that the run left outside `tests/`, `app/`, and the Playwright config.

After the agent finishes, a new container runs `npx playwright test` in the project folder.
The script records whether the test passes, whether a test file calls `expect` and mentions "Groceries", and whether the app's files are unchanged.

## Run it

You need Docker and a signed-in Claude Code.
The committed results were run on macOS with Docker Desktop, which maps the ownership of bind-mounted folders.
On Linux, the container's `node` user (uid 1000) must be able to enter and write the project folder, which `run.mjs` creates with mode 0700 in the temporary folder.
From the repository root:

```sh
node bench/run.mjs --runs 5 --model claude-opus-5-5 --out bench/results/<date>
node bench/summarize.mjs bench/results/<date>
```

`summarize.mjs` reads the metrics from the saved transcripts again, so a change to [`metrics.mjs`](metrics.mjs) applies to earlier results too.
Each run writes these files to the results folder, with the project folder's path replaced by `/work`:

- `<approach>-<n>.json`: the metrics.
- `<approach>-<n>.transcript.jsonl`: the agent's full transcript.
- `<approach>-<n>.prompt.md`: the prompt.
- `<approach>-<n>.tests/`: the tests that the run left.

## Results

[`results/2026-11-29/`](results/2026-11-29/) holds the runs behind the main README's table. The full summary:

| Metric | playwright | rvdder |
|---|---|---|
| Wall time (seconds) | 24 (16-30) | 27 (24-38) |
| Tool calls | 6 (4-9) | 9 (8-10) |
| Shell commands | 4 (3-6) | 4 (4-7) |
| Failed tool calls | 0 (0-1) | 0 (0-0) |
| Calls blocked by the benchmark guard | 0 (0-1) | 0 (0-0) |
| Test runs | 1 (1-2) | 1 (1-1) |
| Input tokens, including cache reads | 63k (40k-78k) | 94k (82k-135k) |
| Input tokens, excluding cache reads | 7k (6k-8k) | 9k (8k-9k) |
| Output tokens | 2k (1k-2k) | 2k (2k-2k) |
| Cost (USD, list price) | $0.10 ($0.08-$0.13) | $0.13 ($0.12-$0.14) |
| Helper scripts left outside `tests/` | 0 (0-0) | 0 (0-0) |
| First test run passes | 3 of 5 | 5 of 5 |
| Final test passes in a fresh container | 5 of 5 | 5 of 5 |
| Test asserts that the note appears | 5 of 5 | 5 of 5 |
| App code unchanged | 5 of 5 | 5 of 5 |

Median (range) of 5 runs per approach. Model and agent: claude-opus-5-5, 2.1.332 (Claude Code).

## Limits

- The sample app has one window and a short form, and its source code is small enough for an agent to read in full. The results show what each approach costs on a small task like this one, not on a large app.
- One model and one agent, so the results can differ for other agents.
- Model output varies between runs, so the tables show the median and the range. Five runs per approach are too few to show that a difference such as 3 of 5 against 5 of 5 first test runs is reliable.
- The benchmark compares Rvdder with a plain Playwright script, not with Playwright's CLI, which also prints a codegen locator for each action but needs the app started with a debugging port.
