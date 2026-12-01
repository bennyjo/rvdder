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

Use Playwright to explore and drive the app, for example with the `_electron` API from `@playwright/test`.

When you're done, reply with the path of the test file.
