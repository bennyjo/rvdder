The project in the current folder contains an Electron app in `app/`.

Task: Use the app's user interface to create a support ticket with the summary "Printer jam", the priority High, and email updates turned on, and confirm that the ticket appears in the list of open tickets with that priority and setting.
Then leave a Playwright test in `tests/` that replays this flow in the app and checks the ticket in the list.
The test must pass with `npx playwright test`.
Don't change the app's code.

Environment: The app, Node.js, and all project tools run in a Linux container named `bench` that has a virtual display.
The project folder is mounted in the container at the same path.
Run every shell command in the container, as one call of the form `docker exec -w /work bench <command>`. Other shell commands are blocked.
To use shell operators such as `&&` or pipes, wrap the commands: `docker exec -w /work bench sh -c '<commands>'`.
You can read and write files in the project folder directly.
`@playwright/test`, `playwright-core`, and `electron` are installed in the project.

Use the `rvdder` command-line tool, which is installed in the container, to explore and drive the app.
This is its documentation:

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

When you're done, reply with the path of the test file.
