# rvdder

Agent-first driver for Electron desktop apps, built on Playwright.

When a coding agent already knows how your app behaves, a plain Playwright script is enough.
Rvdder is for when the agent has to find out.
The agent opens your Electron app once, explores it with short shell commands, sees what the app shows and prints, and keeps the flow as a Playwright test that you can review and commit.

In a benchmark of three tasks on small Electron apps, five runs each, the agent's first test run passed 15 of 15 times with Rvdder, 12 of 15 times with a plain Playwright script, and 8 of 15 times with Playwright's CLI.
Compared with Playwright's CLI, Rvdder also took about 22% less time and cost about 29% less.
See [Measured comparison](#measured-comparison).

The agent reads an aria snapshot of the window and acts on elements by their refs, such as `e5`.
Rvdder records each action with the locator that Playwright's codegen would write, and the exported spec imports only `@playwright/test` and runs with `npx playwright test`.

> [!NOTE]
> Rvdder is in early development and isn't published to npm yet.
> This version covers `open`, `attach`, `snapshot`, `click`, `fill`, `select`, `check`, `uncheck`, `hover`, `press`, `windows`, `window`, `export`, and `close`.

## Why not plain Playwright

Agents that test Electron apps with plain Playwright run into these problems, and Rvdder addresses each one:

- **The agent looks before it acts.** With a script, the agent usually writes the steps from the source code, runs the script, reads the failure, and tries again. With Rvdder, the agent reads a snapshot of the live window and acts on the elements that it sees there. Each action prints the path of a fresh snapshot, so the agent works from the app's current state.
- **The app stays open between steps.** A Playwright script that launches the app starts it again each time it runs, so what's on screen, such as an open dialog or a half-filled form, is gone. A script can connect to an app that's already running instead, but the refs from one script's snapshot don't work in the next script. `rvdder open <app>` launches the app once and keeps it open across separate shell commands, so each step is one short command, such as `rvdder click e9`. The app starts with a fresh, empty user-data folder, so the session doesn't read or change the app's real settings, storage, or sign-ins.
- **It launches Electron apps.** Playwright's MCP server and CLI can't. The maintainers of the Playwright MCP server [closed the pull request that added Electron](https://github.com/microsoft/playwright-mcp/pull/1291) and suggested a separate server for Electron. Playwright's CLI can attach to an Electron app since Playwright 1.60, but only to one that's already running with a debugging port. Rvdder launches an unpackaged app through Playwright's `_electron`, and it can also [attach to a running app](#attach-to-a-running-app), such as a packaged one.
- **The agent can read the main process's output.** A Playwright script doesn't show what the app's main process prints unless the script adds a listener for it. Rvdder writes that output to `.rvdder/default/daemon.log`, and if the app fails to start, the error includes what the app printed to stderr.
- **The exploration becomes a test.** Playwright's recorder, `npx playwright codegen`, can't launch an Electron app. `rvdder export` writes a runnable spec that launches the app with a fresh user-data folder, replays each action with the locator that codegen would write, and follows the session from window to window. The agent or you add the assertions that the test needs.
- **Window IDs stay the same, and fragile locators get a note.** Each window gets an ID, such as `w2`, that stays the same for the whole session. When a recorded locator depends on CSS or element position, the command prints a `Note:` line, so the agent can pick a better element before the spec depends on it.
- **Apps don't pile up.** When an agent starts an app itself to attach Playwright to it, it also has to stop it. With Rvdder, one session runs at a time in each working folder, and `rvdder close` closes the app. On macOS and Linux, Rvdder also stops the helper processes that the app leaves running, and if the session's background process dies, the next `open` or `close` stops the app that it left running.

An app that sets its own user-data path with `app.setPath('userData', ...)` overrides the fresh user-data folder.
An attached session uses the app's own data and can't see its main process.

### Measured comparison

A headless Claude Code agent, with the `claude-opus-5-5` model, did three tasks five times each in three ways: with a plain Playwright script, with Playwright's CLI attached to the app over its debugging port, and with Rvdder.
Each task was to do something through an app's user interface, confirm the result, and leave a Playwright test that replays the flow and checks the result.
The tasks were adding a note in a one-window app, saving a setting in a second window that then closes, and filling a form with a select and a checkbox.
The apps and every command that the agent ran were in a Linux container with a virtual display.
The [`bench/`](bench/) folder has the method, the script to run it again, and the raw transcripts.

| All three tasks, median (range) of 5 rounds | Plain Playwright script | Playwright CLI, attached | Rvdder |
|---|---|---|---|
| Wall time (seconds) | 69 (64-118) | 111 (109-115) | 87 (81-101) |
| Tool calls | 17 (13-21) | 27 (26-29) | 27 (26-29) |
| Input tokens, including cache reads | 160k (143k-202k) | 416k (412k-512k) | 291k (277k-369k) |
| Output tokens | 6k (5k-7k) | 7k (7k-8k) | 7k (6k-8k) |
| Cost (USD, list price) | $0.32 ($0.29-$0.38) | $0.59 ($0.58-$0.63) | $0.42 ($0.41-$0.48) |
| First test run passes | 12 of 15 | 8 of 15 | 15 of 15 |
| Final test passes in a fresh container | 14 of 15 | 15 of 15 | 15 of 15 |

Compared with Playwright's CLI, Rvdder's median round took about 21% less time, cost about 29% less, and read about 30% fewer input tokens.
Playwright's CLI can't launch the app, so its agent started the app with a debugging port, and stopped it again before running the test.
In all 7 of its failed first test runs, the test never ran: the agent stopped the app with `pkill -f` in the same shell command as `npx playwright test`, and the pattern also matched that command's own shell, which exited with code 143.
The prompt didn't say how to stop the app. In all 15 runs, the agent's `pkill -f` also killed its own shell; the 7 failed first runs are the ones that ran the test in the same command, and each test passed unchanged on the next run.
Part of its extra input comes from its agent skill, which its prompt includes, so its prompt was about three times as long as Rvdder's.

On these small apps, a plain Playwright script was still faster and cheaper: Rvdder's median round took about 27% longer, cost about 29% more, and read about 82% more input tokens.
With a plain script, the agent read the app's source code, wrote the test without opening the app first, and ran it, in 4 to 9 tool calls per task.
All 3 of its failed first test runs were in the notes task, with the locator `getByLabel('Note')`, which also matched the list labeled "Saved notes".
One of its final tests failed in the fresh container: it clicked Save in the Preferences window, which closes the window, and the click failed when the window closed first.
Every approach's test clicks the same Save button, so any of them can hit this race.
With Rvdder, the agent opened the app, acted on refs, and exported a spec with the locators that codegen picked, such as `getByRole('textbox', { name: 'Note' })`, then added assertions. In the preferences task, it also rewrote how the spec waits for the second window. The first test run passed every time.
Most of Rvdder's extra cost comes from extra turns: after opening the app and after each group of actions, the agent spent a separate tool call reading the new snapshot.
In every Rvdder run, the agent also read the app's source code, which it couldn't do in full on a large app. The benchmark doesn't cover a large app.
Five runs per approach are too few to show that the differences in first test runs are reliable.

### Other tools

These tools also let an agent drive an Electron app, as of November 2026:

- **Playwright's CLI** ([`playwright-cli`](https://github.com/microsoft/playwright-cli), also bundled in `playwright-core`) attaches to an Electron app that's already running with a debugging port, with `playwright-cli attach --cdp=<url>`, available since Playwright 1.60. It keeps the app open across shell commands, its refs stay valid, and it prints the Playwright code for each action with a codegen locator. It reports renderer console errors for each step, and it has many more actions than Rvdder. It can't launch an Electron app, can't see the main process, and prints a snippet per action instead of a complete spec. A window switch prints no code, so the agent assembles the test itself. For an agent that only needs to try something in an app that's already running, Playwright's CLI is a good fit.
- Microsoft's [Playwright MCP server](https://github.com/microsoft/playwright-mcp) doesn't launch Electron apps. Its maintainers [declined to add it](https://github.com/microsoft/playwright-mcp/pull/1291).
- Community MCP servers for Electron, such as [Electron Stagewright](https://github.com/electron-stagewright/electron-stagewright) and [Circuit](https://github.com/snowfort-ai/circuit-mcp), launch or attach to an Electron app and keep the session open inside the MCP server. Electron Stagewright covers much more of Electron, such as menus, the tray, and packaged apps, and can export a `@playwright/test` spec. They need an agent that supports MCP. Electron Stagewright also has a command-line mode, but it closes a launched app when each call ends, unless the steps run together from one script file.

## Requirements

- Node.js 22.13 or later.
- `playwright-core` 1.x, from 1.64, which drives the app.
- `@playwright/test` 1.x, from 1.64, which runs exported specs. It includes `playwright-core`.
- `electron`, installed in your project, to replay exported specs.

Rvdder is tested on Linux, macOS, and Windows, but Windows support is partial.
The `open`, `snapshot`, `click`, `fill`, `export`, and `close` flow works on Windows, but the recovery behavior doesn't work there yet:

- If an app doesn't quit, `close` can say that it force-closed the app while the app keeps running.
- Rvdder doesn't stop an app that a dead background process left running. The next `open` can fail with an `EPERM` error about the session folder.
- Rvdder doesn't stop the helper processes that an app leaves running when it closes or quits.

In these cases, end the app's processes yourself, for example in Task Manager. The behavior that later sections describe for these cases applies to macOS and Linux.

## Try it from a clone

Rvdder isn't on npm yet, so build it from a clone of this repository and run `dist/cli.js` with Node:

```sh
npm ci
npx install-electron --no
npm run build
```

Then drive the sample app from the clone's root folder:

```sh
node dist/cli.js open fixtures/sample-app      # Launch the app and take a first snapshot
node dist/cli.js fill e6 "Groceries"           # Fill the "Title" text box
node dist/cli.js click e9                      # Click the "Add note" button
node dist/cli.js export                        # Write tests/rvdder-default.spec.ts
node dist/cli.js close                         # Close the app and end the session
```

To replay the exported test, run `npx playwright test tests/rvdder-default.spec.ts`.
Delete that file when you're done, so it doesn't run with the project's own tests.

On Linux without a display, put `xvfb-run --auto-servernum` before the `open` and `playwright` commands.

### Use it on your own app

From your project's folder, run the clone's `dist/cli.js` with the path to your app:

```sh
node <clone>/dist/cli.js open .
```

- The session works with nothing installed in your project.
- The session runs the Electron version that the clone installs, not the one your project uses.
- To replay the exported spec, your project needs `@playwright/test` and `electron`.

The rest of this README writes `rvdder` for short. In a clone, run it as `node dist/cli.js`, and name the spec file when you run `npx playwright test`, because a bare run also starts the project's own tests.

Each command that acts on the app prints the path of a fresh snapshot:

```text
Clicked e9 in w1: getByRole('button', { name: 'Add note' })
Snapshot: .rvdder/default/snapshots/003-w1.yml
```

The exported test replays the session:

```ts
import { test, _electron as electron } from '@playwright/test';

test('rvdder session default', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, 'fixtures/sample-app'] });
  const window = await app.firstWindow();

  await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
  await window.getByRole('button', { name: 'Add note' }).click();

  await app.close();
});
```

The app path in the test is relative to the folder where you ran `rvdder open`, so run `npx playwright test` from that folder too.

### Apps with more than one window

A session starts on the app's first window, which is `w1`.
Rvdder gives each window that the app opens later the next ID, such as `w2`, and keeps it for the whole session.
Many apps open a splash window first, then replace it with their main window.
A DevTools window and child windows, such as a sign-in dialog, count as windows too.

Run `rvdder windows` to list the open windows, one per line, with the ID, title, and URL:

```text
w1 "Starting" file:///home/me/project/app/splash.html (current)
w2 "Main" file:///home/me/project/app/main.html
```

Run `rvdder window w2` to act on that window from now on.
The command prints a snapshot of the window, and later commands take their refs from it.
The exported spec waits until a window with the recorded URL is open, so it works whether the window is open yet or still loading.
For a `file:` URL, it matches only the end of the path, such as `/main.html`, because the folder differs between machines:

```ts
  let window = await app.firstWindow();

  await expect.poll(() => app.windows().some(page => page.url().endsWith('/main.html')), { timeout: 0 }).toBe(true);
  window = app.windows().find(page => page.url().endsWith('/main.html'))!;
  await window.getByRole('button', { name: 'Count' }).click();
```

If two windows have the same URL, the spec uses the first matching window that is open at that step.

Both the session and the exported test start the app with a fresh, empty user-data folder (Electron's `--user-data-dir`).
The session never reads or changes the app's real settings, storage, or sign-ins, and each replay starts from the same state as the session did.
An app that sets its own user-data path with `app.setPath('userData', ...)` overrides this.

### Attach to a running app

`rvdder open` runs your app with the Electron version that the clone installs, so it can't run a packaged app, which brings its own Electron.
It also skips any steps that your own tooling takes when it starts the app, such as restoring saved settings.
For these cases, start the app yourself with a debugging port on the loopback address, then attach to it:

```sh
<app executable> --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1
rvdder attach --cdp http://127.0.0.1:9222
```

Rvdder connects with Playwright's `chromium.connectOverCDP`. An attached session works like a launched one, with these differences:

- Rvdder accepts only an `http` or `ws` address on the loopback interface, such as `127.0.0.1`, `localhost`, or `[::1]`, because the debugging port gives full control of the app. The exported spec applies the same rule.
- The session starts on the app's first open window, `w1`. Use `rvdder windows` and `rvdder window <id>` to act on another window.
- `rvdder close` disconnects from the app and leaves it running. If the app quits, the session ends.
- The session uses the app's own user data, so the actions change the app's real settings and storage.

The exported spec doesn't launch or close the app.
It connects to the address in the `RVDDER_CDP_URL` environment variable, finds the window that the session started on by its URL, replays the actions, and disconnects:

```sh
RVDDER_CDP_URL=http://127.0.0.1:9222 npx playwright test tests/rvdder-default.spec.ts
```

```ts
import { expect, test, chromium } from '@playwright/test';

test('rvdder session default', async () => {
  // Connects to an app that's already running, at the debugging address in RVDDER_CDP_URL.
  // The test doesn't launch the app or close it, and acts on the app's current state.
  const cdpUrl = process.env.RVDDER_CDP_URL;
  if (!cdpUrl)
    throw new Error('Set RVDDER_CDP_URL to the debugging address of the running app, such as http://127.0.0.1:9222.');
  // The debugging port gives full control of the app, so the test connects only to a loopback address.
  const { protocol, hostname } = new URL(cdpUrl);
  if (!['http:', 'ws:'].includes(protocol) || !/^(localhost|\[::1\]|127\.\d+\.\d+\.\d+)$/.test(hostname))
    throw new Error('RVDDER_CDP_URL must be a loopback http or ws address, such as http://127.0.0.1:9222, because the debugging port gives full control of the app.');
  const browser = await chromium.connectOverCDP(cdpUrl);
  const windows = () => browser.contexts().flatMap(context => context.pages());
  await expect.poll(() => windows().some(page => page.url().endsWith('/index.html')), { timeout: 0 }).toBe(true);
  const window = windows().find(page => page.url().endsWith('/index.html'))!;

  await window.getByRole('button', { name: 'Count' }).click();

  await browser.close();
});
```

The replay acts on the app in whatever state the app is in, so bring the app to the state that the session started from before each run.

## Agent quick start

A coding agent drives Rvdder through this loop:

1. Run `rvdder open <app>`, or `rvdder attach --cdp <url>` for an app that's already running, then read the snapshot file that the `Snapshot:` line names.
1. Pick an element by its ref, such as `e9`, and act on it with a command such as `rvdder click e9`, `rvdder fill e6 "text"`, or `rvdder press e6 Enter`.
1. Read the new snapshot that the command names. Refs come from the latest snapshot, so don't reuse refs from an older one.
1. If the app opens another window, run `rvdder windows` to find its ID, then `rvdder window <id>` to act on it.
1. Repeat until the flow is done, then run `rvdder export` and `rvdder close`.
1. Run `npx playwright test` to replay the exported spec.

Output is plain text on stdout, one fact per line:

- `Opened <app>`, `Attached to <url>`, `Switched to <window>`, or an action line says what happened.
  An action line names the ref, the window, and the recorded locator, such as `Clicked e9 in w1: <locator>` or `Pressed Enter on e6 in w1: <locator>`.
  A key press without a ref prints `Pressed Enter in w1`.
- `Snapshot: <path>` names the snapshot file to read next.
- A line that starts with `Note:` warns that the recorded locator depends on CSS or element position.

Errors go to stderr. The exit code tells the agent what happened:

| Exit code | Meaning |
|---|---|
| `0` | The command succeeded |
| `1` | The command failed, for example because no session is open, a ref isn't in the latest snapshot, or the app didn't start |
| `2` | Usage error: an unknown command, or missing or extra arguments |

If an action runs but the snapshot after it fails, the command exits with `1` and stderr starts with its action line, such as `Clicked`. The action is recorded, so don't repeat it. To get a snapshot, run `rvdder snapshot`.
If the action closes the window or quits the app, the command exits with `0` and says so on stdout instead of naming a snapshot.

If the current window has closed, `rvdder snapshot` and the commands that act on the app, such as `rvdder click`, exit with `1`.
When the app has other windows open, stderr lists them in the same format as `rvdder windows`, so you can switch to one with `rvdder window <id>`:

```text
Window w1 closed, so there's no snapshot. These windows are open:
w2 "Main" file:///home/me/project/app/main.html
Run "rvdder window <id>" to act on one of them, or "rvdder close" to end the session.
```

If `rvdder open` starts the app but its first snapshot fails, the command exits with `1`, and stderr includes the `Opened` line and says what happened to the session. If the app may still be running, the message names the command to run next. A session that stays open keeps the app running until you run `rvdder close`.

There's no JSON output mode yet, so read the lines above.

## Commands

| Command | What it does |
|---|---|
| `open <app>` | Launches the app (a folder or main script) with Playwright's `_electron` and starts a session |
| `attach --cdp <url>` | Starts a session on an app that's already running, through its debugging address, such as `http://127.0.0.1:9222`. Accepts only a loopback address |
| `snapshot` | Writes an aria snapshot of the current window, with refs |
| `click <ref>` | Clicks the element with this ref |
| `fill <ref> <text>` | Fills the input with this ref. Text can start with a dash, as in `fill e6 -5` |
| `select <ref> <option>` | Selects the option whose value or label is `<option>` in the `<select>` element with this ref. In a multi-select, it selects only this option and clears the others. The spec calls `selectOption` |
| `check <ref>` | Checks the checkbox or radio button with this ref. Does nothing if it's already checked |
| `uncheck <ref>` | Unchecks the checkbox with this ref. Does nothing if it's already unchecked |
| `hover <ref>` | Moves the mouse over the element with this ref, for example to show a tooltip or a menu |
| `press [<ref>] <key>` | Presses a key or key combination, such as `Enter`, `Escape`, or `Control+A`, using [Playwright's key names](https://playwright.dev/docs/api/class-keyboard#keyboard-press). With a ref, it focuses that element first. Without one, it sends the key to the focused element of the current window, and the spec calls `window.keyboard.press` |
| `windows` | Lists the app's open windows with their IDs, titles, and URLs, and marks the current one |
| `window <id>` | Makes this window, such as `w2`, the target of later commands, and writes a snapshot of it |
| `export` | Writes the session as a spec, `tests/rvdder-default.spec.ts`. The spec of an attached session connects to the app at the address in `RVDDER_CDP_URL` |
| `close` | Closes the app and ends the session. If the app doesn't quit within 5 seconds, Rvdder force-closes it and says so. Rvdder also stops any helper processes the app leaves running, so they can't write to the next session's user-data folder. A helper process that starts its own process group isn't stopped. If the session's background process died, `close` stops the app it left running. For an attached app, `close` disconnects and leaves the app running |

## How it works

`rvdder open` and `rvdder attach` start a small background process for the session.
It holds Playwright's connection to the app, and later commands talk to it over a local socket (a named pipe on Windows).
It exits on `close` or when the app quits.

One session runs at a time in each working folder.
The background process holds the lock file `.rvdder/default.lock`, which also records the app's process ID.
If the background process dies without closing the app, the next `open` or `close` stops that app and says so.
When the app closes or quits, Rvdder stops the helper processes it left running, before the next session can start.
When Rvdder force-closes or stops an app, or stops its helper processes, it waits up to 10 seconds for them to exit.
If any are still running after that, it keeps the lock and tells you how to find and stop them.
Rvdder never stops an app that it attached to.
A lock whose process is no longer Rvdder counts as left over, so the next `open` or `close` removes it.
If Rvdder can't read the command line of a running holder or app, for example because `ps` isn't installed, it doesn't stop the process, keeps the lock, and says how to clear the lock.

On macOS and Linux, the socket is in a folder that only you can access: `rvdder-<uid>` inside `$XDG_RUNTIME_DIR` or the temporary folder, or inside `/tmp` when that path would be too long for a socket.
Rvdder refuses a socket folder that it doesn't own.

Session files live in `.rvdder/default/`:

- `actions.jsonl`: one line per action, with the window, the ref, and the locator from `locator.normalize()`. A key press in the window has no ref or locator. An action that ends the app before it can return also has `quitsApp: true`, and its step in the exported spec waits for the app to close. A switch to another window is a `window` action with the window's ID and URL.
- `snapshots/`: the aria snapshots, numbered in order and named after their window, such as `002-w2.yml`.
- `daemon.log`: the background process's log, including what the app prints to stdout and stderr.
- `user-data/`: the app's user-data folder for this session. `open` replaces it with an empty one. An attached session doesn't use it.

Add `.rvdder/` to your `.gitignore`.

> [!WARNING]
> Rvdder stores `fill` values, including passwords, as plain text in `actions.jsonl` and in the exported spec, because replay needs them.
> Don't type real secrets, and review the spec before you commit it.

## Development

```sh
npm ci
npx install-electron --no
npm run build
npm run typecheck
npm run lint
npm test            # builds, then runs the tests with @playwright/test
npm run test:bench  # unit-tests the benchmark harness, without starting an app
```

On Linux without a display, run the tests under `xvfb-run`.
The test apps that open windows show them without taking focus and stay out of the macOS Dock, so you can keep working while the tests run.
A new test app does the same: in `tests/cli.spec.ts`, start its main process with `quietApp` and open its windows with `openWindow()`.
To measure how a change affects agents that use Rvdder, run the benchmark in [`bench/`](bench/README.md).
The `fixtures/splash-app` app shows a splash window, then replaces it with its main window after 5 seconds.
The sample app in `fixtures/sample-app` starts from [`electron/minimal-repro`](https://github.com/electron/minimal-repro), which is dedicated to the public domain under CC0-1.0.

## License

Apache-2.0. See [LICENSE](LICENSE).

Rvdder is an independent project.
It isn't affiliated with or endorsed by Microsoft or the OpenJS Foundation.
Playwright is a trademark of Microsoft.
Electron is a registered trademark of the OpenJS Foundation.
