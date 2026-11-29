/**
 * The session daemon. `rvdder open` and `rvdder attach` start it in the background. It holds the
 * app, serves one command at a time over a local socket, records each action in `actions.jsonl`,
 * and exits on `close` or when the app quits.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import type { Locator, Page } from 'playwright-core';
import { AttachedApp, LaunchedApp, type App } from './apps.js';
import { isFragileLocator } from './exporter.js';
import { hasSelectableOption } from './select.js';
import { appendAction, releaseLock, writeLock, type NewAction, type Session } from './session.js';
import { HANDSHAKE_PREFIX, removeStaleSocket, toLine, type Request, type Response } from './transport.js';
import { Windows } from './windows.js';

/** Either the arguments to launch the app with, or the debugging address of a running app to attach to. */
export type DaemonConfig = { session: Session } & ({ launch: { args: string[] } } | { attach: { cdpUrl: string } });

/** The line the daemon writes to stdout after `HANDSHAKE_PREFIX`, read by `rvdder open` or `rvdder attach`. */
export type Handshake = { ok: true } | { ok: false; error: string };

const QUIT_TIMEOUT_MS = 3_000;
const LAUNCH_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 10_000;
const READY_POLL_MS = 100;
const REF = /^(f\d+)?e\d+$/;
// Playwright doesn't export its target-closed error class, so its message is the only way to identify it.
const TARGET_CLOSED = 'Target page, context or browser has been closed';
const APP_STDERR_LINE = /\[pid=\d+\]\[err\] (.*)$/;
// Electron prints these for the debugging ports Playwright opens. They never explain a failure.
const ELECTRON_BANNER = /^(Debugger listening on |For help, see: |Debugger attached\.|DevTools listening on )/;
/** The commands that act on the element with a ref. `press` without a ref acts on the window instead. */
type ElementCommand = 'click' | 'fill' | 'press' | 'select' | 'check' | 'uncheck' | 'hover';
const DONE: Record<Exclude<ElementCommand, 'press'>, string> = {
  click: 'Clicked', fill: 'Filled', select: 'Selected', check: 'Checked', uncheck: 'Unchecked', hover: 'Hovered over',
};
const FRAGILE_HINT = 'Note: this locator uses CSS or element position, so the exported step can break when the layout changes. '
  + 'Prefer an element with a unique accessible name, or give this one an aria-label or a test ID.';

const config = JSON.parse(process.argv[2] ?? '') as DaemonConfig;
const { session } = config;

function log(message: string): void {
  fs.appendFileSync(session.logFile, `${new Date().toISOString()} ${message}\n`);
}

/** Without terminal control codes, such as the colors in Playwright's call log, which an agent would read as literal noise. */
function errorMessage(error: unknown): string {
  return stripVTControlCharacters(error instanceof Error ? error.message : String(error));
}

/** Checks only the first line, because the lines after it are Playwright's call log. */
function isTargetClosed(error: unknown): boolean {
  return errorMessage(error).split('\n', 1)[0]!.includes(TARGET_CLOSED);
}

class Daemon {
  private actionCount = 0;
  private snapshotCount = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private server: net.Server | undefined;
  private closed = false;
  private pendingReplies = 0;
  private readonly windows: Windows;

  constructor(private readonly app: App, firstWindow: Page) {
    this.windows = new Windows(firstWindow, page => page.setDefaultTimeout(ACTION_TIMEOUT_MS));
    for (const page of app.windows())
      this.windows.add(page);
    app.onWindow(page => this.windows.add(page));
    app.onGone(ended => {
      if (!ended)
        log('attach' in config ? 'The app quit, or closed its debugging port.' : 'The app exited on its own.');
      // A launched app that quits on its own can leave helper processes running, which keep writing to the
      // session's user-data folder, so ending it stops them. The daemon keeps the lock if that fails.
      const cleanUp = ended || 'attach' in config ? Promise.resolve() : endApp(app).catch((error: unknown) => log(errorMessage(error)));
      void cleanUp.then(() => {
        this.closed = true;
        this.exitIfDone();
      });
    });
  }

  /** The window that commands act on. */
  private get page(): Page {
    return this.windows.target.page;
  }

  async start(): Promise<void> {
    await this.page.waitForLoadState('load');
    this.record('attach' in config ? { type: 'attach', url: this.page.url() } : { type: 'launch', ...config.launch });

    removeStaleSocket(session.socketPath);
    this.server = net.createServer(socket => this.serve(socket));
    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject);
      this.server!.listen(session.socketPath, resolve);
    });
    listening = true;
    log(`Listening on ${session.socketPath}.`);
  }

  private record(action: NewAction): void {
    appendAction(session.actionsFile, this.actionCount++, action);
  }

  private serve(socket: net.Socket): void {
    const lines = readline.createInterface({ input: socket });
    lines.once('line', line => {
      lines.close();
      this.pendingReplies++;
      const run = this.queue.then(() => this.handle(JSON.parse(line) as Request));
      this.queue = run.catch(() => undefined);
      run.then(
          output => this.reply(socket, { ok: true, output }),
          (error: unknown) => this.reply(socket, { ok: false, error: errorMessage(error) }),
      );
    });
  }

  private reply(socket: net.Socket, response: Response): void {
    socket.end(toLine(response), () => {
      this.pendingReplies--;
      this.exitIfDone();
    });
  }

  private async handle(request: Request): Promise<string> {
    switch (request.command) {
      case 'snapshot':
        return this.snapshotCommand();
      case 'press':
        if (request.args.ref === undefined)
          return this.pressInWindow(request.args.key ?? '');
        return this.act(request.command, request.args);
      case 'click':
      case 'fill':
      case 'select':
      case 'check':
      case 'uncheck':
      case 'hover':
        return this.act(request.command, request.args);
      case 'windows':
        return this.listWindows();
      case 'window':
        return this.selectWindow(request.args.id ?? '');
      case 'close':
        return this.close();
      default:
        throw new Error(`Unknown command "${request.command}".`);
    }
  }

  private async act(type: ElementCommand, args: Record<string, string>): Promise<string> {
    const ref = args.ref ?? '';
    if (!REF.test(ref))
      throw new Error(`"${ref}" isn't a ref. Use a ref such as e5 from the latest snapshot.`);
    if (this.page.isClosed())
      throw new Error(await this.closedState());
    const window = this.windows.target.id;
    const target = this.page.getByRef(ref);
    // Normalize before acting: the element can change or disappear once the action runs.
    const locator = (await target.normalize()).toString();
    const value = (type === 'press' ? args.key : args.value) ?? '';
    await this.waitUntilActionable(type, ref, target, value);
    const quit = await this.quitsApp(() => perform(type, target, value));
    const action = { window, ref, locator, ...(quit && { quitsApp: true }) };
    if (type === 'press')
      this.record({ type, ...action, key: value });
    else if (type === 'fill' || type === 'select')
      this.record({ type, ...action, value });
    else
      this.record({ type, ...action });
    return this.afterAction([
      `${type === 'press' ? `Pressed ${value} on` : DONE[type]} ${ref} in ${window}: ${locator}`,
      ...(isFragileLocator(locator) ? [FRAGILE_HINT] : []),
    ].join('\n'));
  }

  /** Presses a key or key combination in the window, which sends it to the focused element. */
  private async pressInWindow(key: string): Promise<string> {
    if (REF.test(key))
      throw new Error(`"${key}" is a ref, not a key. To press a key on it, name the key too, as in "rvdder press ${key} Enter".`);
    if (this.page.isClosed())
      throw new Error(await this.closedState());
    const window = this.windows.target.id;
    const quit = await this.quitsApp(() => this.page.keyboard.press(key));
    this.record({ type: 'press', window, key, ...(quit && { quitsApp: true }) });
    return this.afterAction(`Pressed ${key} in ${window}`);
  }

  /** Snapshots the window after an action that's recorded, or says why there's no snapshot. */
  private async afterAction(summary: string): Promise<string> {
    try {
      return this.output(await this.snapshot(), summary);
    } catch (error) {
      if (!this.page.isClosed())
        throw new Error(`${summary}\nThe action ran and is recorded, so don't repeat it, but the snapshot after it failed. Run "rvdder snapshot" to try again.\n${errorMessage(error)}`, { cause: error });
      return `${summary}\n${await this.closedState()}`;
    }
  }

  private async snapshotCommand(): Promise<string> {
    try {
      return this.output(await this.snapshot());
    } catch (error) {
      const state = this.page.isClosed()
        ? await this.closedState()
        : `The session is open, but the snapshot failed. Run "rvdder snapshot" to try again, or "rvdder close" to end the session.\n${errorMessage(error)}`;
      throw new Error(state, { cause: error });
    }
  }

  private async closedState(): Promise<string> {
    if (await this.appQuit())
      return 'The app quit, so the session ended.';
    const others = this.windows.open();
    if (!others.length)
      return `The window closed, so there's no snapshot. Run "rvdder close" to end the session.`;
    return [
      `Window ${this.windows.target.id} closed, so there's no snapshot. These windows are open:`,
      ...await this.windows.list(others),
      `Run "rvdder window <id>" to act on one of them, or "rvdder close" to end the session.`,
    ].join('\n');
  }

  private async listWindows(): Promise<string> {
    const lines = await this.windows.list();
    return lines.length ? lines.join('\n') : 'No windows are open.';
  }

  /** Makes a window the target of later commands, records the switch, and snapshots the window. */
  private async selectWindow(id: string): Promise<string> {
    const previous = this.windows.target;
    const window = await this.windows.select(id);
    if (window.page !== previous.page)
      this.record({ type: 'window', window: window.id, url: window.page.url() });
    const summary = `Switched to ${await this.windows.describe(window)}`;
    try {
      return this.output(await this.snapshot(), summary);
    } catch (error) {
      if (!this.page.isClosed())
        throw new Error(`${summary}\nThe snapshot failed. Run "rvdder snapshot" to try again.\n${errorMessage(error)}`, { cause: error });
      return `${summary}\n${await this.closedState()}`;
    }
  }

  /**
   * Waits until the action can run, without running it, so that an app that exits
   * during the wait isn't mistaken for an action that ended the app.
   */
  private async waitUntilActionable(type: ElementCommand, ref: string, target: Locator, value: string): Promise<void> {
    try {
      // `fill` and `selectOption` have no trial mode, so this checks what they wait for.
      const deadline = Date.now() + ACTION_TIMEOUT_MS;
      switch (type) {
        case 'fill':
          await target.waitFor();
          await waitUntil(deadline, () => target.isEditable(), `${ref} isn't editable`);
          return;
        case 'select':
          await target.waitFor();
          await waitUntil(deadline, () => target.isEnabled(), `${ref} isn't enabled`);
          await waitUntil(deadline, () => target.evaluate(hasSelectableOption, value), `${ref} has no enabled option with the value or label ${JSON.stringify(value)}`);
          return;
        case 'press':
          // `press` waits only for the element to be in the page.
          await target.waitFor({ state: 'attached' });
          return;
        default:
          await target[type]({ trial: true });
      }
    } catch (error) {
      if (this.page.isClosed() && await this.appQuit())
        throw new Error(`The app exited before the ${type} on ${ref} ran, so it isn't recorded. The session ended.`, { cause: error });
      throw error;
    }
  }

  /** Runs a ready action and returns whether the app ended before it could return, as a synchronous quit does. */
  private async quitsApp(action: () => Promise<unknown>): Promise<boolean> {
    try {
      await action();
      return false;
    } catch (error) {
      if (!isTargetClosed(error) || !await this.appQuit())
        throw error;
      return true;
    }
  }

  private async appQuit(): Promise<boolean> {
    return this.closed || await this.app.waitForQuit(QUIT_TIMEOUT_MS);
  }

  private async snapshot(): Promise<string> {
    const text = await this.page.ariaSnapshot({ mode: 'ai' });
    const file = path.join(session.snapshotsDir, `${String(++this.snapshotCount).padStart(3, '0')}-${this.windows.target.id}.yml`);
    fs.mkdirSync(session.snapshotsDir, { recursive: true });
    fs.writeFileSync(file, text + '\n');
    return file;
  }

  private output(snapshotFile: string, summary?: string): string {
    return [
      ...(summary ? [summary] : []),
      `Snapshot: ${path.relative(process.cwd(), snapshotFile)}`,
    ].join('\n');
  }

  private async close(): Promise<string> {
    try {
      return await endApp(this.app);
    } catch (error) {
      throw new Error(`Closed the session. ${errorMessage(error)}`, { cause: error });
    } finally {
      this.closed = true;
    }
  }

  /** Ends the daemon once the app is gone, but not before `rvdder open` or a command in flight has its reply. */
  exitIfDone(): void {
    if (!handshakeSent || !this.closed || this.pendingReplies)
      return;
    this.server?.close();
    removeStaleSocket(session.socketPath);
    process.exit(0);
  }
}

/** Runs the action on the element: `value` is the text to fill, the option to select, or the key to press. */
function perform(type: ElementCommand, target: Locator, value: string): Promise<unknown> {
  switch (type) {
    case 'fill':
      return target.fill(value);
    case 'select':
      return target.selectOption(value);
    case 'press':
      return target.press(value);
    default:
      return target[type]();
  }
}

/** Polls until the check passes, and throws this reason once the deadline passes. */
async function waitUntil(deadline: number, check: () => Promise<boolean>, reason: string): Promise<void> {
  while (!await check()) {
    if (Date.now() >= deadline)
      throw new Error(`${reason} after ${ACTION_TIMEOUT_MS / 1_000} seconds.`);
    await delay(READY_POLL_MS);
  }
}

/**
 * Adds what the app printed to stderr, usually the cause, to a startup error.
 * Only a launch timeout includes it, so an app that starts but never opens a window needs this.
 */
function withAppStderr(message: string): string {
  const appLine = (line: string) => APP_STDERR_LINE.exec(line)?.[1];
  // Playwright's call log in the message repeats the app's stderr, banners included.
  const kept = message.split('\n').filter(line => !ELECTRON_BANNER.test(appLine(line) ?? ''));
  const stderr = stripVTControlCharacters(fs.readFileSync(session.logFile, 'utf8')).split('\n')
      .flatMap(line => appLine(line) ?? [])
      .filter(line => !ELECTRON_BANNER.test(line) && !kept.some(keptLine => keptLine.includes(line)));
  return [...kept, ...stderr].join('\n');
}

let app: App | undefined;
let listening = false;
let handshakeSent = false;
let keepLock = false;

/**
 * Ends the app. If that fails, the app or its helper processes may still be running, so the daemon keeps the lock when it exits:
 * the lock is the only record of the app, and the next `open` waits for the app to exit before it reuses the session folder.
 */
async function endApp(app: App): Promise<string> {
  try {
    return await app.end();
  } catch (error) {
    keepLock = true;
    throw error;
  }
}

function handshake(message: Handshake): Promise<void> {
  return new Promise(resolve => {
    process.stdout.write(HANDSHAKE_PREFIX + toLine(message), error => {
      if (!error)
        handshakeSent = true;
      resolve();
    });
  });
}

/**
 * `rvdder open` or `rvdder attach` reads stdout until the handshake. If it exits first, for example on Ctrl+C,
 * writes fail with EPIPE: nobody will use the session, so close the app and exit.
 * After the handshake, `open` stops reading, so later write errors are expected and ignored.
 */
process.stdout.on('error', (error: Error) => {
  if (handshakeSent)
    return;
  log(`"rvdder ${'attach' in config ? 'attach' : 'open'}" exited before the session started (${error.message}), so the session ends.`);
  void (app ? endApp(app) : Promise.resolve()).catch((error: unknown) => log(errorMessage(error))).finally(() => process.exit(0));
});

process.on('exit', () => {
  if (listening)
    removeStaleSocket(session.socketPath);
  if (!keepLock)
    releaseLock(session.lockFile, process.pid);
});

/** Electron downloads its binary on first use, which must not count against the launch limit. */
function fetchElectron(): void {
  try {
    createRequire(import.meta.url)('electron/index.js');
  } catch {
    // Playwright resolves Electron again when it launches, and reports any failure.
  }
}

async function main(): Promise<void> {
  writeLock(session.lockFile, { pid: process.pid });
  let daemon: Daemon;
  try {
    if ('attach' in config) {
      app = await AttachedApp.attach(config.attach.cdpUrl, LAUNCH_TIMEOUT_MS);
    } else {
      fetchElectron();
      // A fresh user-data folder keeps the session from reading or changing the app's real data,
      // and the exported spec does the same, so the replay starts from the same state.
      const args = [`--user-data-dir=${session.userDataDir}`, ...config.launch.args];
      const launched = await LaunchedApp.launch(args, LAUNCH_TIMEOUT_MS);
      app = launched;
      writeLock(session.lockFile, { pid: process.pid, appPid: launched.pid, appArgs: config.launch.args });
    }
    daemon = new Daemon(app, await app.firstWindow());
    await daemon.start();
  } catch (error) {
    log(`Startup failed: ${errorMessage(error)}`);
    let message = withAppStderr(errorMessage(error));
    if (app)
      await endApp(app).catch((endError: unknown) => message += `\n${errorMessage(endError)}`);
    await handshake({ ok: false, error: message });
    process.exit(1);
  }
  await handshake({ ok: true });
  daemon.exitIfDone();
}

void main();
