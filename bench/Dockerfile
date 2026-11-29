# The benchmark's container: Node.js, a virtual display, the libraries Electron needs,
# Rvdder built from this repository, and the dependencies of the project the agent works in.
FROM node:22.13.0-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends xvfb xauth libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libatk-bridge2.0-0 libdrm2 procps \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/rvdder
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci && npx install-electron --no
COPY src ./src
RUN npm run build && chmod +x dist/cli.js && ln -s /opt/rvdder/dist/cli.js /usr/local/bin/rvdder

WORKDIR /opt/project
COPY bench/project/package.json ./
RUN npm install --no-audit --no-fund && npx install-electron --no

# Playwright's CLI, as the command name that its agent skill uses. It's the CLI that comes with the project's Playwright.
RUN printf '#!/bin/sh\nexec /opt/project/node_modules/.bin/playwright cli "$@"\n' > /usr/local/bin/playwright-cli \
  && chmod +x /usr/local/bin/playwright-cli

# Electron's sandbox helper must be owned by root and setuid to run as the node user in a container.
RUN for f in /opt/rvdder/node_modules/electron/dist/chrome-sandbox /opt/project/node_modules/electron/dist/chrome-sandbox; do \
      chown root:root "$f" && chmod 4755 "$f"; \
    done

USER node
ENV DISPLAY=:99 NPM_CONFIG_UPDATE_NOTIFIER=false
CMD ["Xvfb", ":99", "-screen", "0", "1280x1024x24", "-nolisten", "tcp"]
