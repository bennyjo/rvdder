#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { DaemonConfig, Handshake } from './daemon.js';
import { CDP_URL_VARIABLE, exportSpec } from './exporter.js';
import { APP_EXIT_TIMEOUT_MS, lockHolder, stopOrphanedApp } from './processes.js';
import {
  checkSocketFolder, createLock, ensureSocketFolder, readActions, readLock, releaseLock, resolveSession, type Session,
} from './session.js';
import { HANDSHAKE_PREFIX, isListening, removeStaleSocket, sendRequest, type Request } from './transport.js';

const HANDSHAKE_TIMEOUT_MS = 120_000;
const SPEC_FILE = path.join('tests', 'rvdder-default.spec.ts');

const HELP = `Usage: rvdder <command>

Drive an Electron app like a person would, then export the session as a Playwright test.

Commands:
  open <app>         Launch the app (a folder or main script) and start a session
  attach --cdp <url> Start a session on a running app through its debugging address.
                     Accepts only a loopback address, such as http://127.0.0.1:9222
  snapshot           Write an aria snapshot of the current window, with refs such as e5
  click <ref>        Click the element with this ref
  fill <ref> <text>  Fill the input with this ref. Text can start with a dash
  select <ref> <option>
                     Select the option with this value or label in the select with this ref
  check <ref>        Check the checkbox or radio button with this ref
  uncheck <ref>      Uncheck the checkbox with this ref
  hover <ref>        Hover the mouse over the element with this ref
  press [<ref>] <key>
                     Press a key or key combination, such as Enter or Control+A, on the
                     element with this ref, or in the window without one
  windows            List the app's open windows, with their IDs such as w2
  window <id>        Act on this window from now on, and snapshot it
  export             Write the session as a @playwright/test spec, ${SPEC_FILE}.
                     The spec of an attached session connects to the app at $${CDP_URL_VARIABLE}
  close              Close the app and end the session. For an attached app,
                     disconnect and leave the app running

Options:
  -h, --help         Show this help`;

class UsageError extends Error {}

function toPosix(file: string): string {
  return file.split(path.sep).join('/');
}

async function request(session: Session, message: Request): Promise<string> {
  checkSocketFolder(session.socketPath);
  if (!(await isListening(session.socketPath)))
    throw new Error('No open session. Run "rvdder open <app>" first.');
  const response = await sendRequest(session.socketPath, message);
  if (!response.ok)
    throw new Error(response.error);
  return response.output;
}

function readHandshake(child: ReturnType<typeof spawn>): Promise<Handshake> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Timed out waiting for the app to start.'));
    }, HANDSHAKE_TIMEOUT_MS);
    const lines = readline.createInterface({ input: child.stdout! });
    lines.on('line', line => {
      if (!line.startsWith(HANDSHAKE_PREFIX))
        return;
      clearTimeout(timer);
      lines.close();
      resolve(JSON.parse(line.slice(HANDSHAKE_PREFIX.length)) as Handshake);
    });
    child.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`The session daemon exited with code ${String(code)} before the app started.`));
    });
  });
}

const ORPHAN_STOPPED = 'Stopped an app that an earlier session left running when it ended unexpectedly.';

function withOrphanNotice(stoppedOrphan: boolean, message: string): string {
  return stoppedOrphan ? `${ORPHAN_STOPPED}\n${message}` : message;
}

/**
 * Cleans up after a daemon that died without closing: stops the app it left running,
 * and removes its lock and socket. Returns whether it stopped an app.
 * Keeps the lock if it can't identify a running process that may be the app, or the app doesn't exit,
 * because the lock is the only record of it.
 */
async function cleanUpDeadSession(session: Session): Promise<boolean> {
  const lock = readLock(session.lockFile);
  const result = lock ? await stopOrphanedApp(lock) : 'none';
  if (result === 'unknown')
    throw new Error(`Rvdder can't confirm that process ${String(lock?.appPid)} is the app an earlier session left running. Stop that process if it's the app, then delete ${path.relative(process.cwd(), session.lockFile)} and try again.`);
  if (result === 'stuck') {
    const pid = String(lock?.appPid);
    const seconds = APP_EXIT_TIMEOUT_MS / 1000;
    const lockFile = path.relative(process.cwd(), session.lockFile);
    throw new Error(process.platform === 'win32'
      ? `The app an earlier session left running, process ${pid}, was still running ${seconds} seconds after Rvdder tried to stop it. Stop it, then try again. If it isn't the app, delete ${lockFile}.`
      : `The app an earlier session left running, process ${pid}, or one of its helper processes in process group ${pid} was still running ${seconds} seconds after Rvdder tried to stop it. Stop them, then try again. "pgrep -g ${pid}" lists them. If they aren't the app's, delete ${lockFile}.`);
  }
  fs.rmSync(session.lockFile, { force: true });
  removeStaleSocket(session.socketPath);
  return result === 'stopped';
}

/**
 * Throws this message if the lock's holder may still be running. Says how to clear the lock
 * only when Rvdder can't tell what the holder is, because deleting a live holder's lock strands its app.
 */
function refuseLiveHolder(file: string, message: string): void {
  const lock = readLock(file);
  const holder = lock ? lockHolder(lock.pid) : 'gone';
  if (holder === 'rvdder')
    throw new Error(message);
  if (holder === 'unknown')
    throw new Error(`${message} If no Rvdder command is running, delete ${path.relative(process.cwd(), file)} and try again.`);
}

/** Throws unless no daemon is listening and the lock is free or its holder is no longer Rvdder. */
async function checkLockIsStale(session: Session): Promise<void> {
  const message = 'A session is already open or opening. Run "rvdder close" first.';
  if (await isListening(session.socketPath))
    throw new Error(message);
  refuseLiveHolder(session.lockFile, message);
}

/**
 * Takes the session lock, so that only one `open` runs at a time and owns the session folder.
 * A lock left by a dead daemon is reclaimed under a second lock, so two reclaims can't both win.
 * Returns whether it stopped an app that the dead session left running.
 */
async function acquireLock(session: Session): Promise<boolean> {
  // Private, because actions.jsonl holds fill values as plain text.
  fs.mkdirSync(path.dirname(session.lockFile), { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32')
    fs.chmodSync(path.dirname(session.lockFile), 0o700);
  await checkLockIsStale(session);
  if (createLock(session.lockFile, { pid: process.pid }))
    return false;

  const reclaim = `${session.lockFile}.reclaim`;
  if (!createLock(reclaim, { pid: process.pid })) {
    refuseLiveHolder(reclaim, 'A session is already opening. Run "rvdder close" first.');
    fs.rmSync(reclaim, { force: true });
    throw new Error('An earlier "rvdder open" was interrupted. Run the command again.');
  }
  try {
    await checkLockIsStale(session);
    const stopped = await cleanUpDeadSession(session);
    if (!createLock(session.lockFile, { pid: process.pid }))
      throw new Error(withOrphanNotice(stopped, 'A session is already opening. Run "rvdder close" first.'));
    return stopped;
  } finally {
    fs.rmSync(reclaim, { force: true });
  }
}

async function open(session: Session, args: string[]): Promise<string> {
  const [target] = args;
  if (!target || args.length > 1)
    throw new UsageError('Usage: rvdder open <app>');
  if (!fs.existsSync(target))
    throw new Error(`No app at "${target}".`);
  // The recorded path is relative to the working folder, so the exported test runs from it too.
  const appPath = toPosix(path.relative(process.cwd(), path.resolve(target))) || '.';
  return startSession(session, { session, launch: { args: [appPath] } }, `Opened ${appPath}`);
}

function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '[::1]' || (net.isIPv4(hostname) && hostname.startsWith('127.'));
}

/** Refuses any address but a loopback one, because the debugging port gives full control of the app. */
function loopbackCdpUrl(text: string): string {
  const example = 'such as http://127.0.0.1:9222';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`"${text}" isn't a URL. Use the app's debugging address, ${example}.`);
  }
  if (!['http:', 'ws:'].includes(url.protocol))
    throw new Error(`"${text}" isn't a debugging address. Use an http or ws URL, ${example}.`);
  if (!isLoopback(url.hostname))
    throw new Error(`Rvdder attaches only to a loopback address, ${example}, because the debugging port gives full control of the app. "${url.hostname}" isn't one.`);
  return url.href;
}

async function attach(session: Session, args: string[]): Promise<string> {
  if (args.length !== 2 || args[0] !== '--cdp')
    throw new UsageError('Usage: rvdder attach --cdp <url>');
  const cdpUrl = loopbackCdpUrl(args[1]!);
  return startSession(session, { session, attach: { cdpUrl } }, `Attached to ${cdpUrl}`);
}

async function startSession(session: Session, config: DaemonConfig, started: string): Promise<string> {
  ensureSocketFolder(session.socketPath);
  const stoppedOrphan = await acquireLock(session);
  try {
    return withOrphanNotice(stoppedOrphan, await startDaemon(session, config, started));
  } catch (error) {
    throw new Error(withOrphanNotice(stoppedOrphan, (error as Error).message), { cause: error });
  } finally {
    // The daemon takes the lock over once it starts, so this only frees a lock that no daemon took.
    releaseLock(session.lockFile, process.pid);
  }
}

/** Retries, because the helper processes of a closed app can briefly keep using its user data. */
function clearSessionFolder(session: Session): void {
  try {
    fs.rmSync(session.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    throw new Error(`Couldn't clear the session folder ${path.relative(process.cwd(), session.dir)}: ${(error as Error).message}\nClose any app that's using it, and run the command again.`, { cause: error });
  }
}

/** Starts the daemon, which launches or attaches to the app, then takes the first snapshot. */
async function startDaemon(session: Session, config: DaemonConfig, started: string): Promise<string> {
  clearSessionFolder(session);
  fs.mkdirSync(session.snapshotsDir, { recursive: true });

  const daemon = fileURLToPath(new URL('./daemon.js', import.meta.url));
  const logFd = fs.openSync(session.logFile, 'a');
  const child = spawn(process.execPath, [daemon, JSON.stringify(config)], {
    detached: true,
    // Makes Playwright log the app's stderr to the daemon log, which is the only place it's kept from the start.
    // Plain lines, without colors or elapsed-time suffixes, so the daemon can read the app's stderr back.
    env: { ...process.env, DEBUG: [process.env.DEBUG, 'pw:browser'].filter(Boolean).join(','), DEBUG_COLORS: 'false' },
    stdio: ['ignore', 'pipe', logFd],
    windowsHide: true,
  });
  fs.closeSync(logFd);
  const exited = new Promise(resolve => child.once('exit', resolve));
  try {
    const handshake = await readHandshake(child);
    if (!handshake.ok) {
      // The daemon has closed the app and is exiting, which releases its lock, unless the app may still be running.
      await exited;
      throw new Error(`Couldn't ${'attach' in config ? 'attach to' : 'launch'} the app: ${handshake.error}`);
    }
  } catch (error) {
    throw new Error(`${(error as Error).message}\nDaemon log: ${path.relative(process.cwd(), session.logFile)}`, { cause: error });
  } finally {
    child.stdout?.destroy();
    child.unref();
  }
  try {
    return `${started}\n${await request(session, { command: 'snapshot', args: {} })}`;
  } catch (error) {
    throw new Error(`${started}\n${(error as Error).message}`, { cause: error });
  }
}

function exportSession(session: Session): string {
  if (!fs.existsSync(session.actionsFile))
    throw new Error('No session to export. Run "rvdder open <app>" first.');
  const actions = readActions(session.actionsFile);
  fs.mkdirSync(path.dirname(SPEC_FILE), { recursive: true });
  fs.writeFileSync(SPEC_FILE, exportSpec(actions, 'rvdder session default'));
  const steps = actions.length - 1;
  return `Exported ${steps} ${steps === 1 ? 'action' : 'actions'} to ${SPEC_FILE}`;
}

async function close(session: Session): Promise<string> {
  checkSocketFolder(session.socketPath);
  if (!await isListening(session.socketPath)) {
    refuseLiveHolder(session.lockFile, 'The session is still opening. Run "rvdder close" again once "rvdder open" finishes.');
    if (await cleanUpDeadSession(session))
      return ORPHAN_STOPPED;
  }
  return request(session, { command: 'close', args: {} });
}

async function run([command, ...args]: string[]): Promise<string> {
  if (!command || command === '--help' || command === '-h')
    return HELP;
  const session = resolveSession();

  switch (command) {
    case 'open':
      return open(session, args);
    case 'attach':
      return attach(session, args);
    case 'snapshot':
      if (args.length)
        throw new UsageError('Usage: rvdder snapshot');
      return request(session, { command: 'snapshot', args: {} });
    case 'click':
      if (args.length !== 1)
        throw new UsageError('Usage: rvdder click <ref>');
      return request(session, { command: 'click', args: { ref: args[0]! } });
    case 'fill':
      if (args.length !== 2)
        throw new UsageError('Usage: rvdder fill <ref> <text>');
      return request(session, { command: 'fill', args: { ref: args[0]!, value: args[1]! } });
    case 'select':
      if (args.length !== 2)
        throw new UsageError('Usage: rvdder select <ref> <option>');
      return request(session, { command: 'select', args: { ref: args[0]!, value: args[1]! } });
    case 'check':
    case 'uncheck':
    case 'hover':
      if (args.length !== 1)
        throw new UsageError(`Usage: rvdder ${command} <ref>`);
      return request(session, { command, args: { ref: args[0]! } });
    case 'press':
      if (args.length !== 1 && args.length !== 2)
        throw new UsageError('Usage: rvdder press [<ref>] <key>');
      return request(session, { command: 'press', args: args.length === 2 ? { ref: args[0]!, key: args[1]! } : { key: args[0]! } });
    case 'windows':
      if (args.length)
        throw new UsageError('Usage: rvdder windows');
      return request(session, { command: 'windows', args: {} });
    case 'window':
      if (args.length !== 1)
        throw new UsageError('Usage: rvdder window <id>');
      return request(session, { command: 'window', args: { id: args[0]! } });
    case 'export':
      if (args.length)
        throw new UsageError('Usage: rvdder export');
      return exportSession(session);
    case 'close':
      if (args.length)
        throw new UsageError('Usage: rvdder close');
      return close(session);
    default:
      throw new UsageError(`Unknown command "${command}". Run "rvdder --help" for the list.`);
  }
}

try {
  console.log(await run(process.argv.slice(2)));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
