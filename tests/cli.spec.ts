import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from '@playwright/test';

const repo = path.resolve(import.meta.dirname, '..');
const cli = path.join(repo, 'dist', 'cli.js');

function rvdder(cwd: string, ...args: string[]): SpawnSyncReturns<string> {
  return rvdderWithEnv(cwd, process.env, ...args);
}

function rvdderWithEnv(cwd: string, env: NodeJS.ProcessEnv, ...args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: 'utf8', timeout: 60_000 });
}

/** Runs a command without blocking, and resolves with its exit code and output. */
function rvdderAsync(cwd: string, ...args: string[]): { child: ReturnType<typeof spawn>; done: Promise<{ status: number | null; stdout: string; stderr: string }> } {
  const child = spawn(process.execPath, [cli, ...args], { cwd });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => stdout += chunk);
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => stderr += chunk);
  const done = new Promise<{ status: number | null; stdout: string; stderr: string }>(resolve =>
    child.once('close', status => resolve({ status, stdout, stderr })));
  return { child, done };
}

// A session has no idle timeout, and its socket path comes from the test's stable output folder,
// so a session that a failed test leaves open would make every later run of that test fail.
test.afterEach(({}, testInfo) => {
  const workspace = testInfo.outputPath();
  if (fs.existsSync(path.join(workspace, '.rvdder')))
    rvdder(workspace, 'close');
});

function readLockFile(workspace: string): { pid: number; appPid?: number } | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(workspace, '.rvdder', 'default.lock'), 'utf8')) as { pid: number; appPid?: number };
  } catch {
    return undefined;
  }
}

/**
 * Main-process code that starts each test app. It keeps the app out of the macOS Dock, replaces
 * Electron's error dialog for an uncaught error with a stderr message, and defines openWindow(),
 * which shows a window without taking focus, so a local test run doesn't interrupt the person
 * working at the computer.
 */
const quietApp = `
  require('electron').app.dock?.hide();
  process.on('uncaughtException', error => console.error(error.stack));
  function openWindow(options) {
    const window = new (require('electron').BrowserWindow)({ ...options, show: false });
    window.showInactive();
    return window;
  }
`;

/** Writes an Electron app that records its pid, then opens a window with this body. */
function writeApp(app: string, body: string, { windowDelayMs = 0 } = {}): void {
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "scratch", "main": "main.js" }\n');
  fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Scratch</title>${body}\n`);
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    const path = require('node:path');
    require('node:fs').writeFileSync(path.join(__dirname, 'pid'), String(process.pid));
    app.whenReady().then(() => setTimeout(() => openWindow({ webPreferences: { nodeIntegration: true, contextIsolation: false } })
        .loadFile(path.join(__dirname, 'index.html')), ${windowDelayMs}));
  `);
}

function appPid(app: string): number {
  return Number(fs.readFileSync(path.join(app, 'pid'), 'utf8'));
}

/** Runs a command and returns its stdout, failing the test with its stderr when it fails. */
function ok(result: SpawnSyncReturns<string>): string {
  expect(result.stderr, `exit code ${String(result.status)}`).toBe('');
  expect(result.status).toBe(0);
  return result.stdout;
}

function latestSnapshot(cwd: string, output: string): string {
  const file = /^Snapshot: (.+)$/m.exec(output)?.[1];
  expect(file, output).toBeTruthy();
  return fs.readFileSync(path.join(cwd, file!), 'utf8');
}

function refFor(snapshot: string, role: string, name: string): string {
  const line = snapshot.split('\n').find(line => line.trimStart().startsWith(`- ${role} "${name}"`));
  const ref = line && /\[ref=(e\d+)\]/.exec(line)?.[1];
  expect(ref, `no ${role} "${name}" in:\n${snapshot}`).toBeTruthy();
  return ref!;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs `npx playwright test` in a folder, as a user would run an exported spec. */
function playwrightTest(cwd: string, ...args: string[]): SpawnSyncReturns<string> {
  return playwrightTestWithEnv(cwd, {}, ...args);
}

function playwrightTestWithEnv(cwd: string, extraEnv: NodeJS.ProcessEnv, ...args: string[]): SpawnSyncReturns<string> {
  // Drop the outer test run's worker settings so the inner run starts fresh.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(TEST_|PW_|PLAYWRIGHT_)/.test(key)));
  return spawnSync('npx', ['playwright', 'test', '--reporter=line', ...args], {
    cwd,
    env: { ...env, ...extraEnv },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
}

test('drives the sample app, exports a spec, and replays it with npx playwright test', ({}, testInfo) => {
  test.setTimeout(240_000);
  // A small project of its own: its package.json keeps the replay's output folder inside it.
  const workspace = testInfo.outputPath('workspace');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });

  try {
    const opened = ok(rvdder(workspace, 'open', 'app'));
    expect(opened).toContain('Opened app');

    const snapshot = latestSnapshot(workspace, opened);
    ok(rvdder(workspace, 'fill', refFor(snapshot, 'textbox', 'Title'), 'Groceries'));
    ok(rvdder(workspace, 'fill', refFor(snapshot, 'textbox', 'Note'), `- milk, eggs, and 'tea'`));
    const addNote = refFor(snapshot, 'button', 'Add note');
    const clicked = ok(rvdder(workspace, 'click', addNote));
    expect(clicked).toContain(`Clicked ${addNote} in w1: getByRole('button', { name: 'Add note' })`);
    expect(latestSnapshot(workspace, clicked)).toMatch(/- listitem .*\n\s+- strong .*: Groceries/);

    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
    expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type))
        .toEqual(['launch', 'fill', 'fill', 'click']);

    expect(ok(rvdder(workspace, 'export'))).toContain('Exported 3 actions');
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
  } finally {
    rvdder(workspace, 'close');
  }

  const spec = fs.readFileSync(path.join(workspace, 'tests', 'rvdder-default.spec.ts'), 'utf8');
  expect(spec).toContain("electron.launch({ args: [`--user-data-dir=${userDataDir}`, 'app'] })");
  // Every element in the sample app has an accessible name, so every step gets a role-based locator.
  const steps = spec.split('\n').filter(line => line.startsWith('  await window.'));
  expect(steps).toEqual([
    `  await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');`,
    `  await window.getByRole('textbox', { name: 'Note' }).fill('- milk, eggs, and \\'tea\\'');`,
    `  await window.getByRole('button', { name: 'Add note' }).click();`,
  ]);
  expect(spec).not.toMatch(/\.locator\(|css=|xpath=|\$\(/);

  const replay = playwrightTest(workspace);
  expect(replay.status, replay.stdout + replay.stderr).toBe(0);
  expect(replay.stdout).toContain('1 passed');

  // The replay really drives the app: renaming the button the spec clicks makes it fail.
  const page = path.join(workspace, 'app', 'index.html');
  fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('Add note', 'Save note'));
  const broken = playwrightTest(workspace, '--timeout=10000');
  expect(broken.status, broken.stdout + broken.stderr).not.toBe(0);
  expect(broken.stdout).toContain('1 failed');
});

test('selects, checks, unchecks, hovers, and presses keys, and replays them with the same effect', ({}, testInfo) => {
  test.setTimeout(240_000);
  const workspace = testInfo.outputPath('workspace');
  const app = path.join(workspace, 'app');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
  // The app logs each event it gets to a file, so the test can compare the session's effect with the replay's.
  writeApp(app, `
    <label for="size">Size</label><select id="size"><option value="s">Small</option><option value="l">Large</option></select>
    <input id="remember" type="checkbox"><label for="remember">Remember me</label>
    <input id="email" type="checkbox" checked><label for="email">Send email</label>
    <button id="help">Help</button>
    <label for="search">Search</label><input id="search">
    <script>
      const log = text => require('fs').appendFileSync(require('url').fileURLToPath(new URL('events', location.href)), text + '\\n');
      document.getElementById('size').addEventListener('change', event => log('size ' + event.target.value));
      for (const id of ['remember', 'email'])
        document.getElementById(id).addEventListener('change', event => log(id + ' ' + event.target.checked));
      document.getElementById('help').addEventListener('mouseenter', () => log('hover help'));
      document.addEventListener('keydown', event => log('key ' + event.key + ' on ' + (document.activeElement.id || 'body')));
    </script>`);
  const events = path.join(app, 'events');
  const expected = ['size l', 'remember true', 'email false', 'hover help', 'key x on search', 'key Escape on search', ''].join('\n');

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const size = refFor(snapshot, 'combobox', 'Size');
    // Matches the option by its label, Large, as well as by its value, l.
    const selected = ok(rvdder(workspace, 'select', size, 'Large'));
    expect(selected).toContain(`Selected ${size} in w1: getByLabel('Size')`);
    expect(latestSnapshot(workspace, selected)).toMatch(/- option "Large" \[selected\]/);
    // An option that isn't there fails with that reason after the action timeout, and isn't recorded.
    const missing = rvdder(workspace, 'select', size, 'Medium');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`${size} has no enabled option with the value or label "Medium" after 10 seconds.`);

    const remember = refFor(snapshot, 'checkbox', 'Remember me');
    const checked = ok(rvdder(workspace, 'check', remember));
    expect(checked).toContain(`Checked ${remember} in w1: getByRole('checkbox', { name: 'Remember me' })`);
    expect(latestSnapshot(workspace, checked)).toMatch(/- checkbox "Remember me" \[checked\]/);

    const email = refFor(snapshot, 'checkbox', 'Send email');
    expect(ok(rvdder(workspace, 'uncheck', email))).toContain(`Unchecked ${email} in w1: getByRole('checkbox', { name: 'Send email' })`);
    const help = refFor(snapshot, 'button', 'Help');
    expect(ok(rvdder(workspace, 'hover', help))).toContain(`Hovered over ${help} in w1: getByRole('button', { name: 'Help' })`);
    const search = refFor(snapshot, 'textbox', 'Search');
    expect(ok(rvdder(workspace, 'press', search, 'x'))).toContain(`Pressed x on ${search} in w1: getByRole('textbox', { name: 'Search' })`);
    const pressed = ok(rvdder(workspace, 'press', 'Escape'));
    expect(pressed).toMatch(/^Pressed Escape in w1\nSnapshot: /);
    expect(pressed).not.toContain('Note:');

    // A ref without a key is a mistake, not a key to press, so it fails and isn't recorded.
    const refOnly = rvdder(workspace, 'press', search);
    expect(refOnly.status).toBe(1);
    expect(refOnly.stderr).toContain(`"${search}" is a ref, not a key. To press a key on it, name the key too, as in "rvdder press ${search} Enter".`);

    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
    expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type))
        .toEqual(['launch', 'select', 'check', 'uncheck', 'hover', 'press', 'press']);
    expect(fs.readFileSync(events, 'utf8')).toBe(expected);

    expect(ok(rvdder(workspace, 'export'))).toContain('Exported 6 actions');
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
  } finally {
    rvdder(workspace, 'close');
  }

  const spec = fs.readFileSync(path.join(workspace, 'tests', 'rvdder-default.spec.ts'), 'utf8');
  expect(spec.split('\n').filter(line => line.startsWith('  await window.'))).toEqual([
    `  await window.getByLabel('Size').selectOption('Large');`,
    `  await window.getByRole('checkbox', { name: 'Remember me' }).check();`,
    `  await window.getByRole('checkbox', { name: 'Send email' }).uncheck();`,
    `  await window.getByRole('button', { name: 'Help' }).hover();`,
    `  await window.getByRole('textbox', { name: 'Search' }).press('x');`,
    `  await window.keyboard.press('Escape');`,
  ]);

  fs.rmSync(events);
  const replay = playwrightTest(workspace);
  expect(replay.status, replay.stdout + replay.stderr).toBe(0);
  expect(fs.readFileSync(events, 'utf8')).toBe(expected);
});

test('follows the app from its splash window to its main window, and replays the switch', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const workspace = testInfo.outputPath('workspace');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
  fs.cpSync(path.join(repo, 'fixtures', 'splash-app'), path.join(workspace, 'app'), { recursive: true });
  const mainWindow = /^w2 "Main" file:\/\/\/.*\/app\/main\.html$/m;

  try {
    // The session starts on the splash window, the app's first.
    const opened = ok(rvdder(workspace, 'open', 'app'));
    expect(latestSnapshot(workspace, opened)).toContain('Starting...');
    expect(ok(rvdder(workspace, 'windows'))).toMatch(/^w1 "Starting" file:\/\/\/.*\/app\/splash\.html \(current\)$/m);

    // The app opens its main window after 5 seconds, then destroys the splash.
    await expect.poll(() => ok(rvdder(workspace, 'windows')), { timeout: 30_000 }).toMatch(mainWindow);
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr, { timeout: 30_000 }).toContain('Window w1 closed');
    const closed = rvdder(workspace, 'snapshot');
    expect(closed.status).toBe(1);
    expect(closed.stderr).toMatch(/^Window w1 closed, so there's no snapshot\. These windows are open:\n/);
    expect(closed.stderr).toMatch(mainWindow);
    expect(closed.stderr).toContain('Run "rvdder window <id>" to act on one of them, or "rvdder close" to end the session.');
    expect(ok(rvdder(workspace, 'windows'))).toBe(`${mainWindow.exec(closed.stderr)![0]}\n`);

    // An action on the closed window gives the same guidance as a snapshot, and isn't recorded.
    for (const action of [['click', 'e1'], ['fill', 'e1', 'text'], ['press', 'Enter']]) {
      const failed = rvdder(workspace, ...action);
      expect(failed.status).toBe(1);
      expect(failed.stderr).toContain(closed.stderr.trim());
    }

    const missing = rvdder(workspace, 'window', 'w9');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain(`There's no open window w9. Run "rvdder windows" to list the open windows.`);
    expect(rvdder(workspace, 'window', 'e3').stderr).toContain(`"e3" isn't a window ID.`);

    const switched = ok(rvdder(workspace, 'window', 'w2'));
    expect(switched).toMatch(/^Switched to w2 "Main" file:\/\/\/.*\/app\/main\.html$/m);
    expect(switched).toMatch(/^Snapshot: .*-w2\.yml$/m);
    const count = refFor(latestSnapshot(workspace, switched), 'button', 'Count');
    expect(ok(rvdder(workspace, 'windows'))).toMatch(/^w2 "Main" .* \(current\)\n$/);

    const clicked = ok(rvdder(workspace, 'click', count));
    expect(clicked).toContain(`Clicked ${count} in w2: getByRole('button', { name: 'Count' })`);
    expect(latestSnapshot(workspace, clicked)).toContain('Clicked 1 time');

    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8')
        .trim().split('\n').map(line => JSON.parse(line) as { type: string; window?: string; url?: string });
    expect(actions.map(action => [action.type, action.window])).toEqual([['launch', undefined], ['window', 'w2'], ['click', 'w2']]);
    expect(actions[1]!.url).toMatch(/^file:\/\/\/.*\/app\/main\.html$/);

    expect(ok(rvdder(workspace, 'export'))).toContain('Exported 2 actions');
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
  } finally {
    rvdder(workspace, 'close');
  }

  const spec = fs.readFileSync(path.join(workspace, 'tests', 'rvdder-default.spec.ts'), 'utf8');
  expect(spec).toContain(`  let window = await app.firstWindow();

  await expect.poll(() => app.windows().some(page => page.url().endsWith('/main.html')), { timeout: 0 }).toBe(true);
  window = app.windows().find(page => page.url().endsWith('/main.html'))!;
  await window.getByRole('button', { name: 'Count' }).click();
`);
  const replay = playwrightTest(workspace);
  expect(replay.status, replay.stdout + replay.stderr).toBe(0);
  expect(replay.stdout).toContain('1 passed');
});

test('explains what to do when no session is open', ({}, testInfo) => {
  const cwd = testInfo.outputPath();
  fs.mkdirSync(cwd, { recursive: true });
  const result = rvdder(cwd, 'snapshot');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('No open session. Run "rvdder open <app>" first.');
});

test('rejects unknown commands and bad arguments with usage errors', ({}, testInfo) => {
  const cwd = testInfo.outputPath();
  fs.mkdirSync(cwd, { recursive: true });
  expect(rvdder(cwd, 'tap', 'e1').status).toBe(2);
  expect(rvdder(cwd, 'click').stderr).toContain('Usage: rvdder click <ref>');
  expect(rvdder(cwd, 'window').status).toBe(2);
  expect(rvdder(cwd, 'window').stderr).toContain('Usage: rvdder window <id>');
  expect(rvdder(cwd, 'windows', 'w2').stderr).toContain('Usage: rvdder windows');
  expect(rvdder(cwd, 'select', 'e1').stderr).toContain('Usage: rvdder select <ref> <option>');
  for (const command of ['check', 'uncheck', 'hover']) {
    const result = rvdder(cwd, command, 'e1', 'e2');
    expect(result.status).toBe(2);
    expect(result.stderr).toContain(`Usage: rvdder ${command} <ref>`);
  }
  for (const args of [[], ['e1', 'Enter', 'Tab']]) {
    const result = rvdder(cwd, 'press', ...args);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage: rvdder press [<ref>] <key>');
  }
  expect(rvdder(cwd, 'open', 'missing-app').stderr).toContain('No app at "missing-app".');
  expect(ok(rvdder(cwd, '--help'))).toContain('Usage: rvdder <command>');
});

test('takes fill text that starts with a dash as the text', ({}, testInfo) => {
  const cwd = testInfo.outputPath();
  fs.mkdirSync(cwd, { recursive: true });
  for (const text of ['-5', '- milk', '-h', '--help']) {
    const result = rvdder(cwd, 'fill', 'e6', text);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('No open session.');
    expect(result.status).toBe(1);
  }
});

test('opens the app when its dependencies print to stdout first', ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });
  // Electron prints a line like this when it downloads its binary on first use.
  const noise = path.join(workspace, 'noise.cjs');
  fs.writeFileSync(noise, `console.log('Downloading Electron binary...');\n`);
  const env = { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(noise)}` };

  try {
    const opened = spawnSync(process.execPath, [cli, 'open', 'app'], { cwd: workspace, env, encoding: 'utf8', timeout: 60_000 });
    expect(opened.stderr).toBe('');
    expect(opened.stdout).toContain('Opened app');
  } finally {
    rvdder(workspace, 'close');
  }
});

test('replies to a command still in flight when close arrives, then closes cleanly', async ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  // The click handler signals that it started, then blocks the renderer, so the click is still running when close arrives.
  const started = JSON.stringify(path.join(app, 'started')).replaceAll('"', '&quot;');
  writeApp(app, `<button onclick="require('fs').writeFileSync(${started}, ''); const end = Date.now() + 2000; while (Date.now() < end) {}">Slow</button>`);

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const inFlight = rvdderAsync(workspace, 'click', refFor(snapshot, 'button', 'Slow'));
    await expect.poll(() => fs.existsSync(path.join(app, 'started'))).toBe(true);
    const close = rvdderAsync(workspace, 'close');

    const clicked = await inFlight.done;
    expect(clicked.stderr).toBe('');
    expect(clicked.status).toBe(0);
    expect(clicked.stdout).toContain(`getByRole('button', { name: 'Slow' })`);
    const closed = await close.done;
    expect(closed.stderr).toBe('');
    expect(closed.stdout).toBe('Closed the session.\n');
  } finally {
    rvdder(workspace, 'close');
  }
});

test('force-closes an app that refuses to quit, and its helper processes', async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "stubborn", "main": "main.js" }\n');
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    const path = require('node:path');
    require('node:fs').writeFileSync(path.join(__dirname, 'pid'), String(process.pid));
    app.on('before-quit', event => event.preventDefault());
    app.whenReady().then(() => openWindow().loadURL('data:text/html,<title>Stubborn</title>'));
  `);
  const helperPid = addHelper(app);

  ok(rvdder(workspace, 'open', 'app'));
  const pid = Number(fs.readFileSync(path.join(app, 'pid'), 'utf8'));
  await expect.poll(() => fs.existsSync(helperPid)).toBe(true);
  const helper = Number(fs.readFileSync(helperPid, 'utf8'));
  try {
    expect(ok(rvdder(workspace, 'close'))).toContain('force-closed');
    expect(rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    await expect.poll(() => isRunning(pid)).toBe(false);
    await expect.poll(() => isRunning(helper)).toBe(false);
    // Killed, rather than exited on its own after the app was gone, so it can't write to the next session's user data.
    expect(fs.existsSync(path.join(app, 'helper-exited'))).toBe(false);
  } finally {
    for (const leftover of [pid, helper]) {
      if (isRunning(leftover))
        process.kill(leftover, 'SIGKILL');
    }
  }
});

test('fills text that contains line separators, and records it', ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });
  const text = 'before\u2028middle\u2029after';

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    ok(rvdder(workspace, 'fill', refFor(snapshot, 'textbox', 'Title'), text));
    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
    const last = JSON.parse(actions.trim().split('\n').at(-1)!) as { type: string; value: string };
    expect(last).toMatchObject({ type: 'fill', value: text });
  } finally {
    rvdder(workspace, 'close');
  }
});

test('reports a click that quits the app as a success, and ends the session', async ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "quitter", "main": "main.js" }\n');
  fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Quitter</title><button onclick="window.close()">Quit</button>\n`);
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    app.on('window-all-closed', () => app.quit());
    app.whenReady().then(() => openWindow().loadFile(require('node:path').join(__dirname, 'index.html')));
  `);

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const quit = refFor(snapshot, 'button', 'Quit');
    const clicked = ok(rvdder(workspace, 'click', quit));
    expect(clicked).toContain(`Clicked ${quit} in w1: getByRole('button', { name: 'Quit' })`);
    expect(clicked).toContain('The app quit');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    expect(ok(rvdder(workspace, 'export'))).toContain('Exported 1 action');
  } finally {
    rvdder(workspace, 'close');
  }
});

for (const [name, exit] of [['app.quit()', 'app.quit()'], ['app.exit()', 'app.exit()'], ['process.exit()', 'process.exit()']] as const) {
  test(`records a click that ends the app before the click returns, through ${name}`, async ({}, testInfo) => {
    const workspace = testInfo.outputPath();
    const app = path.join(workspace, 'app');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
    fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "sync-quitter", "main": "main.js" }\n');
    // The renderer blocks on a synchronous call that never gets its reply, so the click can't complete.
    fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Quitter</title><button onclick="require('electron').ipcRenderer.sendSync('quit')">Quit</button>\n`);
    fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
      const { app, ipcMain } = require('electron');
      ipcMain.on('quit', () => ${exit});
      app.whenReady().then(() => openWindow({ webPreferences: { nodeIntegration: true, contextIsolation: false } })
          .loadFile(require('node:path').join(__dirname, 'index.html')));
    `);

    try {
      const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
      const quit = refFor(snapshot, 'button', 'Quit');
      const clicked = ok(rvdder(workspace, 'click', quit));
      expect(clicked).toContain(`Clicked ${quit} in w1: getByRole('button', { name: 'Quit' })`);
      expect(clicked).toContain('The app quit');
      // The session ends once the app's helper processes exit too, which can take seconds after process.exit().
      await expect.poll(() => rvdder(workspace, 'snapshot').stderr, { timeout: 30_000 }).toContain('No open session.');
      expect(ok(rvdder(workspace, 'export'))).toContain('Exported 1 action');
    } finally {
      rvdder(workspace, 'close');
    }

    const replay = playwrightTest(workspace);
    expect(replay.status, replay.stdout + replay.stderr).toBe(0);

    // The replay still needs the click to end the app: without it, the step times out.
    fs.writeFileSync(path.join(app, 'main.js'), fs.readFileSync(path.join(app, 'main.js'), 'utf8').replace(exit, ''));
    const broken = playwrightTest(workspace, '--timeout=10000');
    expect(broken.status, broken.stdout + broken.stderr).not.toBe(0);
  });
}

for (const [name, html, role, exit, args] of [
  ['click', '<button disabled>Off</button>', 'button', 'app.exit()', (ref: string) => ['click', ref]],
  // A real crash, such as process.crash(), makes macOS block later Electron launches with a reopen-windows prompt.
  ['click, through a kill signal,', '<button disabled>Off</button>', 'button', `process.kill(process.pid, 'SIGKILL')`, (ref: string) => ['click', ref]],
  ['fill', '<label>Off <input disabled></label>', 'textbox', 'app.exit()', (ref: string) => ['fill', ref, 'text']],
  // The select is ready, but it has no option named Missing, so the select waits for one.
  ['select', '<label for="s">Off</label><select id="s"><option>On</option></select>', 'combobox', 'app.exit()', (ref: string) => ['select', ref, 'Missing']],
] as const) {
  test(`doesn't report or record a ${name} that was still waiting when the app exited on its own`, async ({}, testInfo) => {
    const workspace = testInfo.outputPath();
    const app = path.join(workspace, 'app');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "exits-alone", "main": "main.js" }\n');
    fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Exits alone</title>${html}\n`);
    // The app exits shortly after the "exit-soon" file appears, so a slow `open` can't use up the delay.
    fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
      const { app } = require('electron');
      const fs = require('node:fs');
      const path = require('node:path');
      app.whenReady().then(() => openWindow().loadFile(path.join(__dirname, 'index.html')));
      const watch = setInterval(() => {
        if (!fs.existsSync(path.join(__dirname, 'exit-soon')))
          return;
        clearInterval(watch);
        setTimeout(() => ${exit}, 2000);
      }, 50);
    `);

    try {
      const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
      fs.writeFileSync(path.join(app, 'exit-soon'), '');
      const result = rvdder(workspace, ...args(refFor(snapshot, role, 'Off')));
      expect(result.stdout).toBe('');
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('The app exited before');
      const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
      expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type)).toEqual(['launch']);
      await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    } finally {
      rvdder(workspace, 'close');
    }
  });
}

test(`reports a click that timed out as a failure, and doesn't record it when the app exits afterward`, async ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "hangs", "main": "main.js" }\n');
  // The button is ready, so the click starts, but its handler blocks the renderer until the click times out.
  fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Hangs</title><button onclick="while (true) {}">Hang</button>\n`);
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    const fs = require('node:fs');
    const path = require('node:path');
    app.whenReady().then(() => openWindow().loadFile(path.join(__dirname, 'index.html')));
    setInterval(() => fs.existsSync(path.join(__dirname, 'exit-now')) && app.exit(), 50);
  `);

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const result = rvdder(workspace, 'click', refFor(snapshot, 'button', 'Hang'));
    expect(result.stdout).toBe('');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Timeout 10000ms exceeded');
    // Playwright's call log colors its lines, which an agent would read as literal noise.
    expect(result.stderr).not.toContain('\u001b');

    fs.writeFileSync(path.join(app, 'exit-now'), '');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
    expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type)).toEqual(['launch']);
  } finally {
    rvdder(workspace, 'close');
  }
});

for (const [name, main, cause] of [
  ['the app throws at startup', `throw new Error('boom at startup');`, 'boom at startup'],
  ['the app never opens a window', `console.error('\\u001b[31mno window today\\u001b[0m');`, 'no window today'],
] as const) {
  test(`reports the cause when ${name}, and leaves nothing running`, async ({}, testInfo) => {
    test.setTimeout(90_000);
    const workspace = testInfo.outputPath();
    const app = path.join(workspace, 'app');
    fs.mkdirSync(app, { recursive: true });
    fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "broken", "main": "main.js" }\n');
    fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
      require('node:fs').writeFileSync(require('node:path').join(__dirname, 'pid'), String(process.pid));
      ${main}
    `);

    const opened = rvdder(workspace, 'open', 'app');
    const pid = Number(fs.readFileSync(path.join(app, 'pid'), 'utf8'));
    try {
      expect(opened.status).toBe(1);
      expect(opened.stderr).toContain(cause);
      expect(opened.stderr).not.toContain('\u001b');
      // Electron's own debugger banners never explain a failure, so they're left out.
      expect(opened.stderr).not.toMatch(/Debugger listening|DevTools listening|Debugger attached/);
      await expect.poll(() => isRunning(pid)).toBe(false);
    } finally {
      if (isRunning(pid))
        process.kill(pid, 'SIGKILL');
    }
  });
}

test('lets only one of two concurrent opens start a session', async ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });

  try {
    const results = await Promise.all([rvdderAsync(workspace, 'open', 'app').done, rvdderAsync(workspace, 'open', 'app').done]);
    const [winner, loser] = results[0].status === 0 ? results : [results[1], results[0]];
    expect(winner.status, winner.stderr).toBe(0);
    expect(winner.stdout).toContain('Opened app');
    expect(loser.status).toBe(1);
    expect(loser.stderr).toContain('A session is already open or opening.');

    const actions = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'actions.jsonl'), 'utf8');
    expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type)).toEqual(['launch']);
    const { pid, appPid } = readLockFile(workspace)!;
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
    await expect.poll(() => isRunning(pid) || isRunning(appPid!)).toBe(false);
    expect(readLockFile(workspace)).toBeUndefined();
  } finally {
    rvdder(workspace, 'close');
  }
});

test('stops the app a killed daemon left running, from close and from the next open', async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');

  try {
    for (const command of ['close', 'open'] as const) {
      ok(rvdder(workspace, 'open', 'app'));
      const orphan = appPid(app);
      process.kill(readLockFile(workspace)!.pid, 'SIGKILL');
      await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
      expect(isRunning(orphan)).toBe(true);

      const result = ok(rvdder(workspace, ...(command === 'open' ? ['open', 'app'] : ['close'])));
      expect(result).toContain('Stopped an app that an earlier session left running');
      await expect.poll(() => isRunning(orphan)).toBe(false);
    }
    // The open above started a fresh session, which closes normally.
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
  } finally {
    rvdder(workspace, 'close');
  }
});

/**
 * Adds a helper process to an app, which, like the app's own helper processes, keeps writing to the app's user data after the app is gone.
 * It exits 5 seconds after the app, much later than retrying the removal would wait for. Returns the file that gets its pid.
 */
function addHelper(app: string): string {
  fs.writeFileSync(path.join(app, 'helper.js'), `
    const fs = require('node:fs');
    const path = require('node:path');
    fs.writeFileSync(path.join(__dirname, 'helper-pid'), String(process.pid));
    const parent = process.ppid;
    setInterval(() => {
      try {
        fs.writeFileSync(path.join(process.argv[2], 'helper-' + Date.now() + '-' + Math.random()), '');
      } catch {}
    }, 1);
    const watch = setInterval(() => {
      if (process.ppid !== parent) {
        clearInterval(watch);
        setTimeout(() => {
          fs.writeFileSync(path.join(__dirname, 'helper-exited'), '');
          process.exit();
        }, 5_000);
      }
    }, 50);
  `);
  fs.appendFileSync(path.join(app, 'main.js'), `
    require('node:child_process').spawn(process.execPath, [path.join(__dirname, 'helper.js'), app.getPath('userData')],
        { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: 'ignore' });
  `);
  return path.join(app, 'helper-pid');
}

test(`stops an orphaned app's helper processes before it clears the session folder`, async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');
  const helperPid = addHelper(app);

  try {
    ok(rvdder(workspace, 'open', 'app'));
    await expect.poll(() => fs.existsSync(helperPid)).toBe(true);
    const helper = Number(fs.readFileSync(helperPid, 'utf8'));
    process.kill(readLockFile(workspace)!.pid, 'SIGKILL');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    expect(isRunning(helper)).toBe(true);

    const opened = ok(rvdder(workspace, 'open', 'app'));
    expect(opened).toContain('Stopped an app that an earlier session left running');
    expect(opened).toContain('Opened app');
    await expect.poll(() => isRunning(helper)).toBe(false);
    // Killed, rather than exited on its own after the app was gone.
    expect(fs.existsSync(path.join(app, 'helper-exited'))).toBe(false);
  } finally {
    rvdder(workspace, 'close');
  }
});

test(`waits for the helper processes of an orphaned app that has exited before it clears the session folder`, async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');
  const helperPid = addHelper(app);

  try {
    ok(rvdder(workspace, 'open', 'app'));
    await expect.poll(() => fs.existsSync(helperPid)).toBe(true);
    const helper = Number(fs.readFileSync(helperPid, 'utf8'));
    const orphan = appPid(app);
    process.kill(readLockFile(workspace)!.pid, 'SIGKILL');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    process.kill(orphan, 'SIGKILL');
    await expect.poll(() => isRunning(orphan)).toBe(false);
    expect(isRunning(helper)).toBe(true);

    const opened = ok(rvdder(workspace, 'open', 'app'));
    expect(opened).not.toContain('Stopped an app');
    expect(opened).toContain('Opened app');
    expect(fs.existsSync(path.join(app, 'helper-exited'))).toBe(true);
  } finally {
    rvdder(workspace, 'close');
  }
});

for (const [name, end] of [
  ['closes', (workspace: string) => expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n')],
  ['quits on its own', async (workspace: string, snapshot: string) => {
    expect(ok(rvdder(workspace, 'click', refFor(snapshot, 'button', 'Quit')))).toContain('The app quit');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
  }],
] as const) {
  test(`stops the helper processes that an app leaves running when it ${name}`, async ({}, testInfo) => {
    test.fixme(process.platform === 'win32', 'Stopping helper processes doesn\'t work on Windows yet.');
    const workspace = testInfo.outputPath();
    const app = path.join(workspace, 'app');
    writeApp(app, '<button onclick="window.close()">Quit</button>');
    fs.appendFileSync(path.join(app, 'main.js'), `app.on('window-all-closed', () => app.quit());\n`);
    const helperPid = addHelper(app);

    let helper: number | undefined;
    try {
      const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
      await expect.poll(() => fs.existsSync(helperPid)).toBe(true);
      helper = Number(fs.readFileSync(helperPid, 'utf8'));
      await end(workspace, snapshot);
      await expect.poll(() => isRunning(helper!)).toBe(false);
      // Killed, rather than exited on its own after the app was gone, so it can't write to the next session's user data.
      expect(fs.existsSync(path.join(app, 'helper-exited'))).toBe(false);
    } finally {
      rvdder(workspace, 'close');
      if (helper && isRunning(helper))
        process.kill(helper, 'SIGKILL');
    }
  });
}

/** Starts a live Node process that runs a script at this path, so its command line shows that path. */
function startProcess(script: string): ReturnType<typeof spawn> {
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, 'setInterval(() => {}, 1000);\n');
  return spawn(process.execPath, [script], { stdio: 'ignore' });
}

function writeLockFile(workspace: string, pid: number): void {
  fs.mkdirSync(path.join(workspace, '.rvdder'), { recursive: true });
  fs.writeFileSync(path.join(workspace, '.rvdder', 'default.lock'), JSON.stringify({ pid }));
}

test('replaces a lock whose process ID now belongs to an unrelated process', ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button>Hello</button>');
  const unrelated = startProcess(path.join(workspace, 'unrelated', 'server.js'));

  try {
    writeLockFile(workspace, unrelated.pid!);
    const closed = rvdder(workspace, 'close');
    expect(closed.stderr).toContain('No open session.');
    expect(readLockFile(workspace)).toBeUndefined();

    writeLockFile(workspace, unrelated.pid!);
    expect(ok(rvdder(workspace, 'open', 'app'))).toContain('Opened app');
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
    expect(isRunning(unrelated.pid!)).toBe(true);
  } finally {
    unrelated.kill('SIGKILL');
    rvdder(workspace, 'close');
  }
});

for (const script of [path.join('dist', 'cli.js'), path.join('dist', 'daemon.js'), path.join('.bin', 'rvdder')]) {
  test(`keeps a lock held by ${script}, and doesn't suggest deleting it`, ({}, testInfo) => {
    const workspace = testInfo.outputPath();
    writeApp(path.join(workspace, 'app'), '<button>Hello</button>');
    const holder = startProcess(path.join(workspace, script));

    try {
      writeLockFile(workspace, holder.pid!);
      const opened = rvdder(workspace, 'open', 'app');
      expect(opened.status).toBe(1);
      expect(opened.stderr).toContain('A session is already open or opening.');
      expect(opened.stderr).not.toContain('delete');
      const closed = rvdder(workspace, 'close');
      expect(closed.status).toBe(1);
      expect(closed.stderr).toContain('The session is still opening.');
      expect(closed.stderr).not.toContain('delete');
      expect(readLockFile(workspace)?.pid).toBe(holder.pid);
    } finally {
      holder.kill('SIGKILL');
    }
  });
}

test(`keeps a lock whose holder can't be identified, and says how to recover`, ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button>Hello</button>');
  const holder = startProcess(path.join(workspace, 'dist', 'cli.js'));
  // An empty PATH makes the ps or PowerShell lookup fail, as on a system without them.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path')), PATH: path.join(workspace, 'app') };

  try {
    writeLockFile(workspace, holder.pid!);
    const hint = `If no Rvdder command is running, delete ${path.join('.rvdder', 'default.lock')}`;
    const opened = rvdderWithEnv(workspace, env, 'open', 'app');
    expect(opened.status).toBe(1);
    expect(opened.stderr).toContain('A session is already open or opening.');
    expect(opened.stderr).toContain(hint);
    const closed = rvdderWithEnv(workspace, env, 'close');
    expect(closed.status).toBe(1);
    expect(closed.stderr).toContain('The session is still opening.');
    expect(closed.stderr).toContain(hint);
    expect(readLockFile(workspace)?.pid).toBe(holder.pid);
  } finally {
    holder.kill('SIGKILL');
  }
});

test(`keeps the record of an orphaned app it can't identify, and says how to recover`, async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');
  // An empty PATH makes the ps or PowerShell lookup fail, as on a system without them.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path')), PATH: app };

  try {
    ok(rvdder(workspace, 'open', 'app'));
    const orphan = appPid(app);
    const lock = readLockFile(workspace)!;
    expect(lock.appPid).toBe(orphan);
    process.kill(lock.pid, 'SIGKILL');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');

    const hint = `Rvdder can't confirm that process ${orphan} is the app an earlier session left running. Stop that process if it's the app, then delete ${path.join('.rvdder', 'default.lock')}`;
    for (const command of [['close'], ['open', 'app']]) {
      const refused = rvdderWithEnv(workspace, env, ...command);
      expect(refused.status).toBe(1);
      expect(refused.stderr).toContain(hint);
      expect(readLockFile(workspace)?.appPid).toBe(orphan);
      expect(isRunning(orphan)).toBe(true);
    }

    // The record survived, so the cleanup works once the lookup does.
    expect(ok(rvdder(workspace, 'close'))).toContain('Stopped an app that an earlier session left running');
    await expect.poll(() => isRunning(orphan)).toBe(false);
  } finally {
    rvdder(workspace, 'close');
  }
});

test(`refuses a second open of a healthy session without suggesting deleting the lock, even once the lock is gone`, async ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');

  try {
    ok(rvdder(workspace, 'open', 'app'));
    const running = appPid(app);
    const second = rvdder(workspace, 'open', 'app');
    expect(second.status).toBe(1);
    expect(second.stderr).toContain('A session is already open or opening.');
    expect(second.stderr).not.toContain('delete');

    fs.rmSync(path.join(workspace, '.rvdder', 'default.lock'));
    const third = rvdder(workspace, 'open', 'app');
    expect(third.status).toBe(1);
    expect(third.stderr).toContain('A session is already open or opening.');

    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
    await expect.poll(() => isRunning(running)).toBe(false);
  } finally {
    rvdder(workspace, 'close');
  }
});

test('finishes closing the app and releases the lock before a failed open returns', ({}, testInfo) => {
  test.setTimeout(90_000);
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "no-window", "main": "main.js" }\n');
  // The app never opens a window, and takes a second to quit.
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    const fs = require('node:fs');
    const path = require('node:path');
    fs.writeFileSync(path.join(__dirname, 'pid'), String(process.pid));
    app.on('before-quit', event => {
      event.preventDefault();
      setTimeout(() => {
        fs.writeFileSync(path.join(__dirname, 'finished-quitting'), '');
        app.exit();
      }, 1000);
    });
  `);

  try {
    const opened = rvdder(workspace, 'open', 'app');
    expect(opened.status).toBe(1);
    expect(opened.stderr).toContain(`Couldn't launch the app`);
    expect(fs.existsSync(path.join(app, 'finished-quitting'))).toBe(true);
    expect(readLockFile(workspace)).toBeUndefined();
  } finally {
    if (fs.existsSync(path.join(app, 'pid')) && isRunning(appPid(app)))
      process.kill(appPid(app), 'SIGKILL');
  }
});

for (const [name, exit, cause] of [
  ['never finishes', '', 'Timeout 10000ms exceeded'],
  ['ends with the app exiting on its own', 'setTimeout(() => app.exit(), 2000);', `Couldn't launch the app`],
] as const) {
  test(`reports a failed open, and leaves nothing running, when the first load ${name}`, async ({}, testInfo) => {
    const workspace = testInfo.outputPath();
    const dir = path.join(workspace, 'app');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "name": "slow-load", "main": "main.js" }\n');
    // The window's script comes from a server that never answers, so the window exists but its load never ends.
    fs.writeFileSync(path.join(dir, 'main.js'), `${quietApp}
      const { app } = require('electron');
      const fs = require('node:fs');
      const path = require('node:path');
      fs.writeFileSync(path.join(__dirname, 'pid'), String(process.pid));
      const server = require('node:http').createServer(() => {}).listen(0, '127.0.0.1', async () => {
        await app.whenReady();
        const script = 'http://127.0.0.1:' + server.address().port + '/';
        openWindow().loadURL('data:text/html,<title>Slow</title><script src="' + script + '"></script>');
        ${exit}
      });
    `);

    const opened = rvdder(workspace, 'open', 'app');
    const pid = appPid(dir);
    try {
      expect(opened.status).toBe(1);
      expect(opened.stderr).toContain(cause);
      expect(opened.stderr).not.toContain('\u001b');
      expect(opened.stderr).not.toContain('exited with code');
      expect(readLockFile(workspace)).toBeUndefined();
      await expect.poll(() => isRunning(pid)).toBe(false);
      if (!exit)
        expect(fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'daemon.log'), 'utf8')).not.toContain('The app exited on its own.');
    } finally {
      if (isRunning(pid))
        process.kill(pid, 'SIGKILL');
    }
  });
}

test('closes the app and exits cleanly when open is interrupted before the app starts', async ({}, testInfo) => {
  test.skip(process.platform === 'win32', 'Windows has no SIGINT to send to another process.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>', { windowDelayMs: 3000 });

  const opening = rvdderAsync(workspace, 'open', 'app');
  // Wait until the daemon has taken the lock over from open, then interrupt open as Ctrl+C would.
  await expect.poll(() => readLockFile(workspace)?.pid ?? opening.child.pid, { timeout: 30_000 }).not.toBe(opening.child.pid);
  opening.child.kill('SIGINT');
  await opening.done;

  try {
    await expect.poll(() => readLockFile(workspace), { timeout: 20_000 }).toBeUndefined();
    await expect.poll(() => fs.existsSync(path.join(app, 'pid')) && isRunning(appPid(app))).toBe(false);
    const log = fs.readFileSync(path.join(workspace, '.rvdder', 'default', 'daemon.log'), 'utf8');
    expect(log).toContain('"rvdder open" exited before the session started');
    expect(log).not.toContain('Unhandled');
    expect(rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
  } finally {
    if (fs.existsSync(path.join(app, 'pid')) && isRunning(appPid(app)))
      process.kill(appPid(app), 'SIGKILL');
  }
});

test('opens a session when the temporary folder path is too long for a socket', ({}, testInfo) => {
  test.skip(process.platform === 'win32', 'Windows uses named pipes, which have no such limit.');
  const workspace = testInfo.outputPath();
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });
  const tmp = path.join(workspace, 'a'.repeat(120));
  fs.mkdirSync(tmp, { recursive: true });
  const env = { ...process.env, TMPDIR: tmp, XDG_RUNTIME_DIR: '' };

  try {
    expect(ok(rvdderWithEnv(workspace, env, 'open', 'app'))).toContain('Opened app');
    expect(ok(rvdderWithEnv(workspace, env, 'snapshot'))).toContain('Snapshot:');
  } finally {
    rvdderWithEnv(workspace, env, 'close');
  }
});

test('keeps the socket folder private, and refuses one it does not own', ({}, testInfo) => {
  test.skip(process.platform === 'win32', 'Windows uses named pipes.');
  const cwd = testInfo.outputPath();
  fs.mkdirSync(cwd, { recursive: true });
  // A short folder, so the socket path stays under the length limit.
  const runtime = fs.mkdtempSync(path.join('/tmp', 'rvdder-test-'));
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime };
  const folder = path.join(runtime, `rvdder-${process.getuid!()}`);

  try {
    fs.mkdirSync(folder);
    fs.chmodSync(folder, 0o777);
    expect(rvdderWithEnv(cwd, env, 'snapshot').stderr).toContain('No open session.');
    expect(fs.statSync(folder).mode & 0o777).toBe(0o700);

    // Another user's folder looks the same as a folder reached through a link: Rvdder doesn't own what's behind it.
    fs.rmSync(folder, { recursive: true });
    fs.symlinkSync(fs.mkdtempSync(path.join(runtime, 'elsewhere-')), folder);
    const refused = rvdderWithEnv(cwd, env, 'snapshot');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(`${folder} isn't a folder you own`);
  } finally {
    fs.rmSync(runtime, { recursive: true, force: true });
  }
});

test('keeps the session folder private, because it holds fill values', ({}, testInfo) => {
  test.skip(process.platform === 'win32', 'Windows has no Unix folder modes.');
  const workspace = testInfo.outputPath();
  fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(workspace, 'app'), { recursive: true });
  // A folder left by an earlier version, readable by other users.
  fs.mkdirSync(path.join(workspace, '.rvdder'), { mode: 0o755 });
  fs.chmodSync(path.join(workspace, '.rvdder'), 0o755);

  try {
    expect(ok(rvdder(workspace, 'open', 'app'))).toContain('Opened app');
    expect(fs.statSync(path.join(workspace, '.rvdder')).mode & 0o777).toBe(0o700);
  } finally {
    rvdder(workspace, 'close');
  }
});

test('escapes a bidirectional character from an accessible name in the exported spec, and still replays', ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button aria-label="Save&#x202E;evil">Go</button>');
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const ref = /- button .*\[ref=(e\d+)\]/.exec(snapshot)?.[1];
    expect(ref, snapshot).toBeTruthy();
    ok(rvdder(workspace, 'click', ref!));
    ok(rvdder(workspace, 'export'));
  } finally {
    rvdder(workspace, 'close');
  }

  const spec = fs.readFileSync(path.join(workspace, 'tests', 'rvdder-default.spec.ts'), 'utf8');
  expect(spec).not.toContain('\u202e');
  expect(spec).toContain(`getByRole('button', { name: 'Save\\u202eevil' })`);
  const replay = playwrightTest(workspace);
  expect(replay.status, replay.stdout + replay.stderr).toBe(0);
});

test('warns when an exported locator depends on CSS or position', ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button aria-label="Named">N</button><button></button><button></button>');

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    const named = ok(rvdder(workspace, 'click', refFor(snapshot, 'button', 'Named')));
    expect(named).not.toContain('Note: this locator uses CSS or element position');

    const unnamed = /- button \[ref=(e\d+)\]/.exec(snapshot)?.[1];
    expect(unnamed, snapshot).toBeTruthy();
    const clicked = ok(rvdder(workspace, 'click', unnamed!));
    expect(clicked).toMatch(/Clicked e\d+ in w1: getByRole\('button'\)\.(first\(\)|nth\(\d+\))/);
    expect(clicked).toContain('Note: this locator uses CSS or element position');
  } finally {
    rvdder(workspace, 'close');
  }
});

test(`reports an action that ran and is recorded when the snapshot after it fails, so the agent doesn't repeat it`, ({}, testInfo) => {
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button>Go</button>');
  const sessionDir = path.join(workspace, '.rvdder', 'default');
  const snapshots = path.join(sessionDir, 'snapshots');

  try {
    const go = refFor(latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app'))), 'button', 'Go');
    // A file where the snapshots folder belongs makes the snapshot fail while the window stays open.
    fs.rmSync(snapshots, { recursive: true });
    fs.writeFileSync(snapshots, '');

    const result = rvdder(workspace, 'click', go);
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`Clicked ${go} in w1: getByRole('button', { name: 'Go' })`);
    expect(result.stderr).toContain(`The action ran and is recorded, so don't repeat it`);
    const actions = fs.readFileSync(path.join(sessionDir, 'actions.jsonl'), 'utf8');
    expect(actions.trim().split('\n').map(line => (JSON.parse(line) as { type: string }).type)).toEqual(['launch', 'click']);

    fs.rmSync(snapshots);
    expect(ok(rvdder(workspace, 'snapshot'))).toContain('Snapshot:');
  } finally {
    rvdder(workspace, 'close');
  }
});

/** Writes an app whose renderer blocks right after load until the "unblock" file appears, so a snapshot times out. */
function writeBlockingApp(app: string): void {
  writeApp(app, `<button>Go</button><script>
    addEventListener('load', () => setTimeout(() => {
      const unblock = require('node:path').join(__dirname, 'unblock');
      while (!require('node:fs').existsSync(unblock)) {}
    }));
  </script>`);
}

test('says the session is open when the first snapshot fails, also after stopping an orphaned app', async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  test.setTimeout(120_000);
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  const unblock = path.join(app, 'unblock');
  writeBlockingApp(app);

  try {
    const first = rvdder(workspace, 'open', 'app');
    expect(first.status).toBe(1);
    expect(first.stdout).toBe('');
    expect(first.stderr).toContain('Opened app');
    expect(first.stderr).toContain('The session is open, but the snapshot failed');
    expect(first.stderr).toContain('Timeout 10000ms exceeded');
    expect(first.stderr).not.toContain('Stopped an app');

    fs.writeFileSync(unblock, '');
    expect(ok(rvdder(workspace, 'snapshot'))).toContain('Snapshot:');

    process.kill(readLockFile(workspace)!.pid, 'SIGKILL');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    fs.rmSync(unblock);

    const second = rvdder(workspace, 'open', 'app');
    expect(second.status).toBe(1);
    expect(second.stderr).toContain('Stopped an app that an earlier session left running');
    expect(second.stderr).toContain('Opened app');
    expect(second.stderr).toContain('The session is open, but the snapshot failed');

    fs.writeFileSync(unblock, '');
    expect(ok(rvdder(workspace, 'close'))).toBe('Closed the session.\n');
  } finally {
    fs.writeFileSync(unblock, '');
    rvdder(workspace, 'close');
  }
});

test(`doesn't say the session is open when it ends during the first snapshot`, async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeBlockingApp(app);
  const log = path.join(workspace, '.rvdder', 'default', 'daemon.log');

  try {
    const open = rvdderAsync(workspace, 'open', 'app');
    await expect.poll(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('Listening on'), { timeout: 30_000 }).toBe(true);
    // Gives `open` time to read the handshake and send its snapshot request, which the blocked renderer can't answer.
    await delay(1_000);
    process.kill(readLockFile(workspace)!.pid, 'SIGKILL');

    const result = await open.done;
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Opened app');
    expect(result.stderr).toContain(`The session daemon exited without a reply. Run "rvdder close" to stop the app if it's still running.`);
    expect(result.stderr).not.toContain('The session is open');
    expect(ok(rvdder(workspace, 'close'))).toContain('Stopped an app that an earlier session left running');
  } finally {
    fs.writeFileSync(path.join(app, 'unblock'), '');
    rvdder(workspace, 'close');
  }
});

for (const [name, afterDestroy, state] of [
  ['the app quits', 'setTimeout(() => app.quit(), 300);', 'The app quit, so the session ended.'],
  ['the window closes and the app stays alive', '', `The window closed, so there's no snapshot. Run "rvdder close" to end the session.`],
] as const) {
  test(`says what happened, without saying a retry can work, when ${name} during the first snapshot`, async ({}, testInfo) => {
    const workspace = testInfo.outputPath();
    const app = path.join(workspace, 'app');
    writeBlockingApp(app);
    fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
      const { app } = require('electron');
      const fs = require('node:fs');
      const path = require('node:path');
      app.on('window-all-closed', () => {});
      app.whenReady().then(() => {
        const window = openWindow({ webPreferences: { nodeIntegration: true, contextIsolation: false } });
        window.loadFile(path.join(__dirname, 'index.html'));
        const watch = setInterval(() => {
          if (!fs.existsSync(path.join(__dirname, 'close-now')))
            return;
          clearInterval(watch);
          window.destroy();
          ${afterDestroy}
        }, 50);
      });
    `);
    const log = path.join(workspace, '.rvdder', 'default', 'daemon.log');

    try {
      const open = rvdderAsync(workspace, 'open', 'app');
      await expect.poll(() => fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('Listening on'), { timeout: 30_000 }).toBe(true);
      // Gives `open` time to send its snapshot request, which the blocked renderer can't answer.
      await delay(1_000);
      fs.writeFileSync(path.join(app, 'close-now'), '');

      const result = await open.done;
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Opened app');
      expect(result.stderr).toContain(state);
      expect(result.stderr).not.toContain('to try again');
    } finally {
      fs.writeFileSync(path.join(app, 'unblock'), '');
      rvdder(workspace, 'close');
    }
  });
}

test('says it stopped an orphaned app when the next open fails to start', async ({}, testInfo) => {
  test.fixme(process.platform === 'win32', 'Recovery after a killed daemon or a stuck app doesn\'t work on Windows yet.');
  test.setTimeout(90_000);
  const workspace = testInfo.outputPath();
  const app = path.join(workspace, 'app');
  writeApp(app, '<button>Hello</button>');

  try {
    ok(rvdder(workspace, 'open', 'app'));
    const orphan = appPid(app);
    process.kill(readLockFile(workspace)!.pid, 'SIGKILL');
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    fs.writeFileSync(path.join(app, 'main.js'), `${quietApp} throw new Error('boom at startup');`);

    const result = rvdder(workspace, 'open', 'app');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Stopped an app that an earlier session left running');
    expect(result.stderr).toContain(`Couldn't launch the app`);
    expect(result.stderr).toContain('boom at startup');
    await expect.poll(() => isRunning(orphan)).toBe(false);
  } finally {
    rvdder(workspace, 'close');
  }
});

test(`explains a session folder it can't clear, and releases the lock`, ({}, testInfo) => {
  test.skip(process.platform === 'win32', 'Folder modes do not block deletion on Windows.');
  const workspace = testInfo.outputPath();
  writeApp(path.join(workspace, 'app'), '<button>Go</button>');
  const locked = path.join(workspace, '.rvdder', 'default', 'user-data');
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, 'held'), '');
  fs.chmodSync(locked, 0o500);

  try {
    const refused = rvdder(workspace, 'open', 'app');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(`Couldn't clear the session folder ${path.join('.rvdder', 'default')}`);
    expect(readLockFile(workspace)).toBeUndefined();

    fs.chmodSync(locked, 0o700);
    expect(ok(rvdder(workspace, 'open', 'app'))).toContain('Opened app');
  } finally {
    if (fs.existsSync(locked))
      fs.chmodSync(locked, 0o700);
    rvdder(workspace, 'close');
  }
});

test('keeps the session and the replay away from the app\'s real user data', ({}, testInfo) => {
  test.setTimeout(120_000);
  const workspace = testInfo.outputPath('workspace');
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "rvdder-onboarding-check", "main": "main.js" }\n');
  // The app records where it keeps its data, and shows "Got it" until localStorage remembers the click.
  fs.writeFileSync(path.join(app, 'main.js'), `${quietApp}
    const { app } = require('electron');
    const path = require('node:path');
    app.whenReady().then(() => {
      require('node:fs').appendFileSync(path.join(__dirname, 'user-data-paths'), app.getPath('userData') + '\\n');
      openWindow().loadFile(path.join(__dirname, 'index.html'));
    });
  `);
  fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Onboarding</title>
    <button id="seen" hidden>Got it</button>
    <script>
      const button = document.getElementById('seen');
      button.hidden = localStorage.getItem('seen') === 'yes';
      button.onclick = () => { localStorage.setItem('seen', 'yes'); button.hidden = true; };
    </script>\n`);
  const userDataPaths = () => fs.readFileSync(path.join(app, 'user-data-paths'), 'utf8').trim().split('\n').map(line => fs.realpathSync(line));

  try {
    const snapshot = latestSnapshot(workspace, ok(rvdder(workspace, 'open', 'app')));
    ok(rvdder(workspace, 'click', refFor(snapshot, 'button', 'Got it')));
    ok(rvdder(workspace, 'export'));
    ok(rvdder(workspace, 'close'));
  } finally {
    rvdder(workspace, 'close');
  }
  expect(userDataPaths()[0]).toBe(fs.realpathSync(path.join(workspace, '.rvdder', 'default', 'user-data')));

  // Each replay starts from a fresh folder, so "Got it" is there to click again, every time.
  for (let run = 1; run <= 2; run++) {
    const replay = playwrightTest(workspace);
    expect(replay.status, replay.stdout + replay.stderr).toBe(0);
    expect(userDataPaths()[run]!.startsWith(fs.realpathSync(path.join(workspace, 'test-results')) + path.sep)).toBe(true);
  }
});

/**
 * Starts an app with a debugging port on 127.0.0.1, the way a test runner starts a packaged app itself,
 * and resolves with its debugging address once the app listens. Port 0 lets the system pick a free port.
 */
async function startWithDebuggingPort(app: string, userDataDir: string): Promise<{ child: ChildProcess; cdpUrl: string }> {
  const electron = createRequire(import.meta.url)('electron') as string;
  // Like Playwright's own Electron launch, turn off the Chromium sandbox on Linux, where CI runners can't set up its helper.
  const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
  const child = spawn(electron, [...sandbox, '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${userDataDir}`, app], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const cdpUrl = await new Promise<string>((resolve, reject) => {
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
      const port = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(stderr)?.[1];
      if (port)
        resolve(`http://127.0.0.1:${port}`);
    });
    child.once('exit', code => reject(new Error(`The app exited with code ${String(code)} before it listened:\n${stderr}`)));
  });
  return { child, cdpUrl };
}

test('attaches to a running app, leaves it running on close, and replays the session against it', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const workspace = testInfo.outputPath('workspace');
  const app = path.join(workspace, 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'package.json'), '{ "private": true }\n');
  fs.writeFileSync(path.join(app, 'package.json'), '{ "name": "counter", "main": "main.js" }\n');
  // The window stays hidden, and the app stays out of the macOS Dock, so the test doesn't take over the screen.
  fs.writeFileSync(path.join(app, 'main.js'), `
    const { app, BrowserWindow } = require('electron');
    app.dock?.hide();
    app.whenReady().then(() => new BrowserWindow({ show: false }).loadFile(require('node:path').join(__dirname, 'index.html')));
  `);
  fs.writeFileSync(path.join(app, 'index.html'), `<!doctype html><title>Counter</title>
    <button onclick="document.getElementById('count').textContent = Number(document.getElementById('count').textContent) + 1">Count</button>
    <p>Count: <span id="count">0</span></p>\n`);

  const { child, cdpUrl } = await startWithDebuggingPort(app, path.join(workspace, 'app-data'));
  try {
    const attached = ok(rvdder(workspace, 'attach', '--cdp', cdpUrl));
    expect(attached).toContain(`Attached to ${cdpUrl}/`);
    expect(ok(rvdder(workspace, 'windows'))).toMatch(/^w1 "Counter" file:\/\/\/.*\/app\/index\.html \(current\)\n$/);
    const count = refFor(latestSnapshot(workspace, attached), 'button', 'Count');
    const clicked = ok(rvdder(workspace, 'click', count));
    expect(clicked).toContain(`Clicked ${count} in w1: getByRole('button', { name: 'Count' })`);
    expect(latestSnapshot(workspace, clicked)).toContain('Count: 1');
    expect(ok(rvdder(workspace, 'export'))).toContain('Exported 1 action');
    expect(ok(rvdder(workspace, 'close'))).toBe('Disconnected from the app and ended the session. The app is still running.\n');
    expect(rvdder(workspace, 'snapshot').stderr).toContain('No open session.');
    expect(child.exitCode).toBeNull();

    const spec = fs.readFileSync(path.join(workspace, 'tests', 'rvdder-default.spec.ts'), 'utf8');
    expect(spec).toContain('chromium.connectOverCDP(cdpUrl)');
    expect(spec).not.toMatch(/electron|\.launch\(/);

    // The spec needs the app's debugging address, and says so.
    const unset = playwrightTestWithEnv(workspace, { RVDDER_CDP_URL: '' });
    expect(unset.status).not.toBe(0);
    expect(unset.stdout).toContain('Set RVDDER_CDP_URL to the debugging address of the running app');

    // The spec refuses a debugging address that isn't on this computer, before it connects.
    const remote = playwrightTestWithEnv(workspace, { RVDDER_CDP_URL: 'http://192.0.2.1:9333' });
    expect(remote.status).not.toBe(0);
    expect(remote.stdout).toContain('RVDDER_CDP_URL must be a loopback http or ws address, such as http://127.0.0.1:9222, because the debugging port gives full control of the app.');

    // The replay clicks Count in the same running app, and leaves the app running.
    const replay = playwrightTestWithEnv(workspace, { RVDDER_CDP_URL: cdpUrl });
    expect(replay.status, replay.stdout + replay.stderr).toBe(0);
    expect(replay.stdout).toContain('1 passed');
    expect(child.exitCode).toBeNull();
    expect(latestSnapshot(workspace, ok(rvdder(workspace, 'attach', '--cdp', cdpUrl)))).toContain('Count: 2');

    // When the attached app quits, the session ends.
    child.kill();
    await expect.poll(() => rvdder(workspace, 'snapshot').stderr, { timeout: 30_000 }).toContain('No open session.');
  } finally {
    rvdder(workspace, 'close');
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await new Promise(resolve => child.once('exit', resolve));
    }
  }
});

test(`refuses to attach to a debugging address that isn't on this computer`, ({}, testInfo) => {
  const cwd = testInfo.outputPath();
  fs.mkdirSync(cwd, { recursive: true });
  for (const address of ['http://192.0.2.1:9333', 'http://0.0.0.0:9333', 'ws://example.com:9222/devtools/browser/1', 'http://127.0.0.1.example.com:9222']) {
    const refused = rvdder(cwd, 'attach', '--cdp', address);
    expect(refused.status, address).toBe(1);
    expect(refused.stderr).toContain('Rvdder attaches only to a loopback address, such as http://127.0.0.1:9222, because the debugging port gives full control of the app.');
  }
  for (const address of ['file:///tmp/port', 'https://127.0.0.1:9222', 'wss://127.0.0.1:9222/devtools/browser/1'])
    expect(rvdder(cwd, 'attach', '--cdp', address).stderr, address).toContain(`isn't a debugging address. Use an http or ws URL`);
  expect(rvdder(cwd, 'attach', '--cdp', '127.0.0.1:9222').stderr).toContain(`"127.0.0.1:9222" isn't a URL.`);
  expect(rvdder(cwd, 'attach', '--cdp', 'not a url').stderr).toContain(`"not a url" isn't a URL.`);
  for (const args of [[], ['http://127.0.0.1:9222'], ['--cdp'], ['--cdp', 'http://127.0.0.1:9222', 'extra']]) {
    const usage = rvdder(cwd, 'attach', ...args);
    expect(usage.status, args.join(' ')).toBe(2);
    expect(usage.stderr).toContain('Usage: rvdder attach --cdp <url>');
  }
  expect(fs.existsSync(path.join(cwd, '.rvdder'))).toBe(false);
});
