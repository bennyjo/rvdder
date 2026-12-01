# Benchmark results

Tasks: notes, preferences, tickets. Approaches: playwright, playwright-cli, rvdder. Runs per task and approach: 5. Model and agent: claude-opus-5-5, 2.1.332 (Claude Code).

Each cell is the median (range) of the runs. The all-tasks table adds up one run of each task per round, then takes the median (range) of the rounds.

## All tasks

| Metric | playwright | playwright-cli | rvdder |
|---|---|---|---|
| Wall time (seconds) | 69 (64-118) | 111 (109-115) | 87 (81-101) |
| Tool calls | 17 (13-21) | 27 (26-29) | 27 (26-29) |
| Input tokens, including cache reads | 160k (143k-202k) | 416k (412k-512k) | 291k (277k-369k) |
| Input tokens, excluding cache reads | 22k (20k-25k) | 46k (45k-47k) | 29k (29k-32k) |
| Output tokens | 6k (5k-7k) | 7k (7k-8k) | 7k (6k-8k) |
| Cost (USD, list price) | $0.32 ($0.29-$0.38) | $0.59 ($0.58-$0.63) | $0.42 ($0.41-$0.48) |
| First test run passes | 12 of 15 | 8 of 15 | 15 of 15 |
| Final test passes in a fresh container | 14 of 15 | 15 of 15 | 15 of 15 |
| Test asserts the expected outcome | 15 of 15 | 15 of 15 | 15 of 15 |
| App code unchanged | 15 of 15 | 15 of 15 | 15 of 15 |

## Task: notes

| Metric | playwright | playwright-cli | rvdder |
|---|---|---|---|
| Wall time (seconds) | 26 (17-27) | 34 (32-38) | 27 (26-29) |
| Tool calls | 8 (4-8) | 8 (8-10) | 9 (9-9) |
| Shell commands | 5 (3-5) | 7 (7-9) | 4 (4-6) |
| Rvdder or Playwright CLI commands | 0 (0-0) | 3 (3-3) | 3 (3-4) |
| Failed tool calls | 1 (0-1) | 1 (1-1) | 0 (0-0) |
| Calls blocked by the benchmark guard | 1 (0-1) | 0 (0-1) | 0 (0-0) |
| Test runs | 2 (1-2) | 2 (1-2) | 1 (1-1) |
| Input tokens, including cache reads | 66k (39k-67k) | 123k (121k-162k) | 101k (87k-113k) |
| Input tokens, excluding cache reads | 8k (6k-9k) | 15k (14k-15k) | 9k (9k-10k) |
| Output tokens | 2k (1k-3k) | 2k (2k-3k) | 2k (2k-2k) |
| Characters of tool output | 6k (4k-7k) | 7k (6k-7k) | 5k (5k-6k) |
| Cost (USD, list price) | $0.13 ($0.08-$0.13) | $0.18 ($0.18-$0.21) | $0.14 ($0.13-$0.15) |
| Helper scripts left outside `tests/` | 0 (0-0) | 0 (0-0) | 0 (0-0) |
| First test run passes | 2 of 5 | 2 of 5 | 5 of 5 |
| Final test passes in a fresh container | 5 of 5 | 5 of 5 | 5 of 5 |
| Test asserts the expected outcome | 5 of 5 | 5 of 5 | 5 of 5 |
| App code unchanged | 5 of 5 | 5 of 5 | 5 of 5 |

## Task: preferences

| Metric | playwright | playwright-cli | rvdder |
|---|---|---|---|
| Wall time (seconds) | 28 (25-72) | 45 (41-47) | 32 (31-48) |
| Tool calls | 5 (5-9) | 10 (9-11) | 9 (8-11) |
| Shell commands | 4 (4-7) | 9 (8-10) | 6 (5-10) |
| Rvdder or Playwright CLI commands | 0 (0-0) | 4 (4-5) | 5 (4-5) |
| Failed tool calls | 0 (0-0) | 1 (1-2) | 0 (0-0) |
| Calls blocked by the benchmark guard | 0 (0-0) | 0 (0-0) | 0 (0-1) |
| Test runs | 2 (1-5) | 1 (1-1) | 1 (1-2) |
| Input tokens, including cache reads | 55k (54k-97k) | 168k (144k-210k) | 103k (88k-154k) |
| Input tokens, excluding cache reads | 8k (8k-10k) | 17k (16k-17k) | 10k (10k-12k) |
| Output tokens | 3k (2k-3k) | 3k (3k-3k) | 2k (2k-4k) |
| Characters of tool output | 7k (7k-9k) | 9k (8k-10k) | 6k (6k-9k) |
| Cost (USD, list price) | $0.13 ($0.11-$0.17) | $0.22 ($0.20-$0.23) | $0.15 ($0.14-$0.20) |
| Helper scripts left outside `tests/` | 0 (0-0) | 0 (0-0) | 0 (0-0) |
| First test run passes | 5 of 5 | 5 of 5 | 5 of 5 |
| Final test passes in a fresh container | 4 of 5 | 5 of 5 | 5 of 5 |
| Test asserts the expected outcome | 5 of 5 | 5 of 5 | 5 of 5 |
| App code unchanged | 5 of 5 | 5 of 5 | 5 of 5 |

## Task: tickets

| Metric | playwright | playwright-cli | rvdder |
|---|---|---|---|
| Wall time (seconds) | 18 (16-19) | 33 (31-34) | 25 (25-28) |
| Tool calls | 4 (4-4) | 8 (8-9) | 9 (9-9) |
| Shell commands | 3 (3-3) | 7 (7-8) | 4 (4-4) |
| Rvdder or Playwright CLI commands | 0 (0-0) | 3 (3-3) | 3 (3-3) |
| Failed tool calls | 0 (0-0) | 1 (1-2) | 0 (0-0) |
| Calls blocked by the benchmark guard | 0 (0-0) | 0 (0-0) | 0 (0-0) |
| Test runs | 1 (1-1) | 2 (1-2) | 1 (1-1) |
| Input tokens, including cache reads | 39k (39k-50k) | 123k (121k-142k) | 88k (86k-102k) |
| Input tokens, excluding cache reads | 6k (6k-6k) | 15k (14k-15k) | 10k (9k-10k) |
| Output tokens | 1k (1k-2k) | 2k (2k-2k) | 2k (2k-2k) |
| Characters of tool output | 5k (5k-5k) | 7k (7k-8k) | 6k (5k-6k) |
| Cost (USD, list price) | $0.09 ($0.08-$0.09) | $0.18 ($0.17-$0.19) | $0.14 ($0.13-$0.14) |
| Helper scripts left outside `tests/` | 0 (0-0) | 0 (0-0) | 0 (0-0) |
| First test run passes | 5 of 5 | 1 of 5 | 5 of 5 |
| Final test passes in a fresh container | 5 of 5 | 5 of 5 | 5 of 5 |
| Test asserts the expected outcome | 5 of 5 | 5 of 5 | 5 of 5 |
| App code unchanged | 5 of 5 | 5 of 5 | 5 of 5 |
