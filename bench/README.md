# Benchmark: plain Playwright, Playwright's CLI, and Rvdder

This folder holds the benchmark behind the measured comparison in the main [README](../README.md), and its raw results.
A headless [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) agent does the same tasks on small Electron apps several times in each of three ways.
The script records what each run cost, checks the test that the run left behind, and writes a summary table.
Pull requests that change what an agent sees or does with Rvdder report this table.

## Run it

You need Docker and a signed-in Claude Code.
The committed results were run on macOS with Docker Desktop, which maps the ownership of bind-mounted folders.
On Linux, the container's `node` user (uid 1000) must be able to enter and write the project folder, which `run.mjs` creates with mode 0700 in the temporary folder.
From the repository root:

```sh
npm ci
npm run bench -- --out bench/results/<date>
```

This runs every task with every approach 5 times, which is 45 agent runs and takes about an hour and a half.
At the end, it writes `summary.md`, the tables, and `summary.json`, the same numbers as data, into the results folder, and prints the tables.
If a run stops partway, run the same command again: it skips the runs whose results exist.

To try a change quickly, run a subset first, such as `npm run bench -- --runs 1 --tasks notes --approaches rvdder --out /tmp/bench-smoke`.
The options are:

| Option | Default | What it sets |
|---|---|---|
| `--runs <n>` | `5` | Runs of each task with each approach |
| `--tasks <names>` | `notes,preferences,tickets` | The tasks, separated by commas |
| `--approaches <names>` | `playwright,playwright-cli,rvdder` | The approaches, separated by commas |
| `--model <id>` | `claude-opus-5-5` | The model that Claude Code uses |
| `--out <folder>` | `bench/results/<today>` | Where the results go |
| `--timeout-minutes <n>` | `30` | When to stop an agent run that hasn't finished |

To print and write the summary of a results folder again, for example after a change to [`metrics.mjs`](metrics.mjs), run `node bench/summarize.mjs bench/results/<date>`.
It reads the metrics from the saved transcripts again, so the change applies to earlier results too.

`npm run test:bench` unit-tests the harness without Docker, Claude Code, or Electron. CI runs it on every pull request.

## The tasks

Each task asks the agent to do something through the app's user interface, confirm the result, and leave a Playwright test in `tests/` that replays the flow, checks the result, and passes with `npx playwright test`.
[`tasks.mjs`](tasks.mjs) lists them, and `tasks/<name>.md` holds each one's wording:

| Task | App | What the agent does |
|---|---|---|
| `notes` | [`fixtures/sample-app`](../fixtures/sample-app) | Add a note titled "Groceries" and confirm that it appears in the list |
| `preferences` | [`fixtures/preferences-app`](../fixtures/preferences-app) | Open the Preferences window from the main window, save the display name "Ada Lovelace", and confirm the greeting in the main window. Saving closes the Preferences window |
| `tickets` | [`fixtures/tickets-app`](../fixtures/tickets-app) | Create a ticket with a summary, the priority High from a select, and a checkbox turned on, and confirm the ticket in the list |

The apps are small, generic, and written for this benchmark. The `preferences` app stores the name in its user-data folder, as many apps store settings.

## The approaches

The prompt is [`prompts/task.md`](prompts/task.md) with the task in place of `{{TASK}}`.
The only difference between the approaches is the tool paragraph that replaces `{{TOOL}}`:

- `playwright`: [`prompts/playwright.md`](prompts/playwright.md), one sentence that points the agent at Playwright's `_electron` API.
- `playwright-cli`: [`prompts/playwright-cli.md`](prompts/playwright-cli.md), Playwright's CLI attached to the app over the Chrome DevTools Protocol. It's the CLI that comes with the project's Playwright, as `playwright-cli` in the container. Playwright's CLI can't launch an Electron app, so the paragraph gives the command that starts the app with a debugging port, then says to run `playwright-cli attach --cdp=http://127.0.0.1:9222`. It includes the CLI's agent skill, `SKILL.md` from `playwright-core`, which `playwright-cli install --skills` would give an agent.
- `rvdder`: [`prompts/rvdder.md`](prompts/rvdder.md), with the README's "Agent quick start" and "Commands" sections pasted in, because the model doesn't know Rvdder from its training.

Each run's full prompt is saved next to its results.

## Setup

- The agent runs on the host with `claude -p`, the model that `--model` names, and only the `Bash`, `Read`, `Write`, `Edit`, `Glob`, and `Grep` tools. It runs without user settings, MCP servers, skills, or `CLAUDE.md` files.
- Everything the agent runs goes to a Linux container, built from the [`Dockerfile`](Dockerfile), with Node.js 22, a virtual display (Xvfb), Electron 45, Playwright 1.64, and Rvdder built from this repository. No app window opens on the host.
- The hook in [`guard.mjs`](guard.mjs) blocks any shell command that isn't a single `docker exec` into the container, and any file tool call outside the run's project folder. It allows `docker exec -d`, which the `playwright-cli` approach uses to start the app in the background. The summary counts blocked calls separately from failed ones.
- Each run starts with a new project folder that holds a copy of the task's app in `app/`, a `package.json`, and a `playwright.config.ts`, and a new container. The runs interleave the tasks and approaches, so a slow period affects all of them.

## Metrics

[`metrics.mjs`](metrics.mjs) reads each run's `stream-json` transcript:

- **Wall time**: from starting `claude -p` until it exits.
- **Tool calls** and **shell commands**: the tool calls in the transcript, and those that used `Bash`.
- **Rvdder or Playwright CLI commands**: shell commands that ran `rvdder` or `playwright-cli`.
- **Failed tool calls**: tool results that Claude Code marked as errors, such as a command that exited with a non-zero code. Calls that the guard blocked are counted separately.
- **Test runs**: shell commands that ran `npx playwright test`, and whether the first of them passed. A run passed when the command succeeded and its output reports passed tests and no failed or flaky ones, because a pipe such as `| tail` hides the exit code. A first run that passes is the benchmark's first-try success.
- **Tokens and cost**: the model usage and the list-price cost that Claude Code reports at the end of the run. Input tokens include prompt-cache reads, which cost less than uncached input.
- **Characters of tool output**: the length of all tool results as the transcript stores them, in JSON. Snapshots and command output that the agent reads count here.
- **Helper scripts**: script files that the run left outside `tests/`, `app/`, and the Playwright config.

After the agent finishes, a new container runs `npx playwright test` in the project folder.
The script records whether the test passes, whether a test file calls `expect` and names the task's expected values, and whether the app's files are unchanged.

The summary has a table for each task with the median and range of each metric, per approach.
Its "All tasks" table adds up one run of each task per round, such as the second run of each task, then takes the median and range of the rounds.

Each run writes these files to `<results folder>/<task>/`, with the project folder's path replaced by `/work`:

- `<approach>-<n>.json`: the metrics.
- `<approach>-<n>.transcript.jsonl`: the agent's full transcript.
- `<approach>-<n>.prompt.md`: the prompt.
- `<approach>-<n>.tests/`: the tests that the run left.

## Results

[`results/2026-11-29/`](results/2026-11-29/) holds the first comparison, of the `notes` task with the `playwright` and `rvdder` approaches only, from before the results had a folder per task. Its full summary:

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

- The apps are small, and their source code is small enough for an agent to read in full. The results show what each approach costs on small tasks like these, not on a large app.
- One model and one agent, so the results can differ for other agents.
- Model output varies between runs, so the tables show the median and the range. Five runs per approach are too few to show that a difference such as 3 of 5 against 5 of 5 first test runs is reliable.
- The check that a test asserts the outcome only looks for `expect(` and the task's expected values in the test files. It doesn't prove that the assertion is meaningful.
