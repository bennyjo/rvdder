# Tickets app

A one-window app with a support-ticket form: a summary field that must not be empty, a priority select, and a checkbox for email updates.
Creating a ticket adds it to the list of open tickets with its number, priority, and email setting.
The benchmark in `bench/` uses it for a task that needs more than clicking and filling.
Electron comes from the repository root's `devDependencies`.

Run it with `npx electron fixtures/tickets-app` from the repository root.
