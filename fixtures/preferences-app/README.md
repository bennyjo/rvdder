# Preferences app

An app with two windows.
The main window greets the user by the display name that the app stores in its user-data folder.
Its Preferences button asks the main process to open a Preferences window.
Saving there stores the name, updates the greeting in the main window, and closes the Preferences window.
The benchmark in `bench/` uses it for a task that moves from window to window.
Electron comes from the repository root's `devDependencies`.

Run it with `npx electron fixtures/preferences-app` from the repository root.
