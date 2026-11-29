# Sample app

A one-window notes app that Rvdder's own tests drive.
It starts from [`electron/minimal-repro`](https://github.com/electron/minimal-repro), which is dedicated to the public domain under CC0-1.0 (see `LICENSE.md`).
It shows its window without taking focus and stays out of the macOS Dock, so a local test run doesn't interrupt your work.
Electron comes from the repository root's `devDependencies`.

Run it with `npx electron fixtures/sample-app` from the repository root.
