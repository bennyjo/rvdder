Use Playwright's CLI, `playwright-cli`, which is installed in the container, to explore and drive the app.
It's the CLI that comes with Playwright {{PLAYWRIGHT_VERSION}}.
It can't launch an Electron app, so first start the app in the background with a debugging port, without Chromium's sandbox, which can't start in this container:
`docker exec -d -w {{WORK}} bench npx electron --no-sandbox --remote-debugging-port=9222 app`.
Then attach to it with `playwright-cli attach --cdp=http://127.0.0.1:9222`. Each window of the app is a tab.
This is the CLI's agent skill, which comes with Playwright. Its `references/` files are in the container in `/opt/project/node_modules/playwright-core/lib/tools/skills/playwright-cli/references/`.

{{PLAYWRIGHT_CLI_DOCS}}
