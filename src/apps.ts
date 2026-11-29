/**
 * The app that a session drives: one that the daemon launches with `_electron`,
 * or one that's already running and that the daemon attaches to over the Chrome DevTools Protocol.
 */
import type { ChildProcess } from 'node:child_process';
import { _electron, chromium } from 'playwright-core';
import type { Browser, ElectronApplication, Page } from 'playwright-core';
import { APP_EXIT_TIMEOUT_MS, killApp } from './processes.js';

const CLOSE_TIMEOUT_MS = 5_000;
const FORCE_CLOSED = "The app didn't close cleanly, so Rvdder force-closed it";

export interface App {
  /** The app's open windows. */
  windows(): Page[];
  /** Calls the listener for each window that opens from now on. */
  onWindow(listener: (page: Page) => void): void;
  /** Resolves with the app's first window, once it has one. */
  firstWindow(): Promise<Page>;
  /** Calls the listener once the session has lost the app. `ended` tells whether `end` caused it. */
  onGone(listener: (ended: boolean) => void): void;
  /** Waits up to this long for the app to quit, and returns whether it did. */
  waitForQuit(timeoutMs: number): Promise<boolean>;
  /**
   * Lets go of the app: closes an app the daemon launched, or disconnects from one it attached to. Says what happened.
   * Throws if the app may still be running.
   */
  end(): Promise<string>;
}

export class LaunchedApp implements App {
  private ending = false;
  /**
   * The app's main process, kept from launch: Playwright's `process()` throws once the app has closed,
   * which is exactly when the daemon needs to check whether it quit.
   */
  private readonly main: ChildProcess;

  private constructor(private readonly app: ElectronApplication) {
    this.main = app.process();
  }

  static async launch(args: string[], timeout: number): Promise<LaunchedApp> {
    return new LaunchedApp(await _electron.launch({ args, timeout }));
  }

  get pid(): number | undefined {
    return this.main.pid;
  }

  windows(): Page[] {
    return this.app.windows();
  }

  onWindow(listener: (page: Page) => void): void {
    this.app.on('window', listener);
  }

  firstWindow(): Promise<Page> {
    return this.app.firstWindow();
  }

  /**
   * The app is gone once its main process exits. Playwright's `close` event comes later, once every process
   * that holds the app's output pipes has exited. On Linux the app's helper processes inherit those pipes,
   * so that can take seconds after `process.exit()`, or never come while a helper keeps running.
   */
  onGone(listener: (ended: boolean) => void): void {
    this.main.once('exit', () => listener(this.ending));
  }

  /** Waits for the app's main process to exit, for the same reason as `onGone`. */
  async waitForQuit(timeoutMs: number): Promise<boolean> {
    const { main } = this;
    if (main.exitCode !== null || main.signalCode !== null)
      return true;
    return await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => {
        main.off('exit', onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = (): void => {
        clearTimeout(timer);
        resolve(true);
      };
      main.once('exit', onExit);
    });
  }

  /**
   * Closes the app, or, if it has already quit, cleans up after it. If it doesn't quit in time, kills it.
   * Also kills the helper processes it leaves running, and waits for them to exit,
   * because they keep writing to the session's user-data folder, which the next session clears and reuses.
   * Throws if they're still running after the timeout.
   */
  async end(): Promise<string> {
    this.ending = true;
    // Playwright's `close` can wait for the app's helper processes, so the main process exiting is what counts.
    void this.app.close().catch(() => undefined);
    const closed = await this.waitForQuit(CLOSE_TIMEOUT_MS);
    const pid = this.main.pid;
    // Stopping a stuck app on Windows doesn't work yet, as the README says.
    if (process.platform === 'win32' || pid === undefined) {
      if (closed)
        return 'Closed the session.';
      this.main.kill('SIGKILL');
      return `Closed the session. ${FORCE_CLOSED}.`;
    }
    // Helper processes can keep running in the app's process group after the app has quit.
    // Once the main process has exited, its process ID is free for an unrelated process, so only its process group is killed.
    const exited = this.main.exitCode !== null || this.main.signalCode !== null;
    if (!await killApp(pid, { exited })) {
      throw new Error(closed
        ? `The app closed, but helper processes that it left running in process group ${pid} were still running ${APP_EXIT_TIMEOUT_MS / 1000} seconds after Rvdder killed them. Stop them before you open a session again. "pgrep -g ${pid}" lists them.`
        : `${FORCE_CLOSED}, but process ${pid}, or one of its helper processes in process group ${pid}, was still running ${APP_EXIT_TIMEOUT_MS / 1000} seconds later. Stop them before you open a session again. "pgrep -g ${pid}" lists them.`);
    }
    return closed ? 'Closed the session.' : `Closed the session. ${FORCE_CLOSED}.`;
  }
}

export class AttachedApp implements App {
  private ending = false;

  private constructor(private readonly browser: Browser, private readonly timeout: number) {}

  static async attach(cdpUrl: string, timeout: number): Promise<AttachedApp> {
    return new AttachedApp(await chromium.connectOverCDP(cdpUrl, { timeout }), timeout);
  }

  windows(): Page[] {
    return this.browser.contexts().flatMap(context => context.pages());
  }

  onWindow(listener: (page: Page) => void): void {
    for (const context of this.browser.contexts())
      context.on('page', listener);
  }

  async firstWindow(): Promise<Page> {
    return this.windows()[0] ?? await this.browser.contexts()[0]!.waitForEvent('page', { timeout: this.timeout });
  }

  /** The connection ends when the app quits or closes its debugging port. */
  onGone(listener: (ended: boolean) => void): void {
    this.browser.on('disconnected', () => listener(this.ending));
  }

  async waitForQuit(timeoutMs: number): Promise<boolean> {
    if (!this.browser.isConnected())
      return true;
    return await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => {
        this.browser.off('disconnected', onDisconnected);
        resolve(false);
      }, timeoutMs);
      const onDisconnected = (): void => {
        clearTimeout(timer);
        resolve(true);
      };
      this.browser.once('disconnected', onDisconnected);
    });
  }

  /** Disconnects, and leaves the app running, because something else started it and owns it. */
  async end(): Promise<string> {
    this.ending = true;
    await this.browser.close();
    return 'Disconnected from the app and ended the session. The app is still running.';
  }
}
