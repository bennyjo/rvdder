# Splash app

An app that starts the way many Electron apps do: it shows a splash window, opens its main window after 5 seconds, loads the main page into it a second later, then destroys the splash.
Rvdder's tests use it to check that a session can move from the first window to the main window, and that the exported spec replays the switch.
It shows its windows without taking focus and stays out of the macOS Dock, so a local test run doesn't interrupt your work.
Electron comes from the repository root's `devDependencies`.

Run it with `npx electron fixtures/splash-app` from the repository root.
