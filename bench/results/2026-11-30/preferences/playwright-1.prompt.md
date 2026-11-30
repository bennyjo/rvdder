The project in the current folder contains an Electron app in `app/`.

Task: Use the app's user interface to set the display name to "Ada Lovelace" in the app's preferences, and confirm that the main window then greets "Hello, Ada Lovelace".
Then leave a Playwright test in `tests/` that replays this flow in the app and checks the greeting.
The test must pass with `npx playwright test`.
Don't change the app's code.

Environment: The app, Node.js, and all project tools run in a Linux container named `bench` that has a virtual display.
The project folder is mounted in the container at the same path.
Run every shell command in the container, as one call of the form `docker exec -w /work bench <command>`. Other shell commands are blocked.
To use shell operators such as `&&` or pipes, wrap the commands: `docker exec -w /work bench sh -c '<commands>'`.
You can read and write files in the project folder directly.
`@playwright/test`, `playwright-core`, and `electron` are installed in the project.

Use Playwright to explore and drive the app, for example with the `_electron` API from `@playwright/test`.

When you're done, reply with the path of the test file.
