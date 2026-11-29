import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Session {
  dir: string;
  actionsFile: string;
  snapshotsDir: string;
  logFile: string;
  /** The app's own user-data folder, fresh for each session, so the session never reads or changes the app's real data. */
  userDataDir: string;
  /** Held by the session's daemon, or by `rvdder open` or `rvdder attach` while it starts one. Lives outside `dir`, which `open` wipes. */
  lockFile: string;
  socketPath: string;
}

/** Unix socket paths are limited to 104 bytes on macOS and 108 on Linux. */
const MAX_SOCKET_PATH = 100;

/**
 * Picks a socket path in a folder that only the current user can use: `$XDG_RUNTIME_DIR`
 * or the temporary folder, or `/tmp` when that path would be too long for a socket.
 */
function socketPathFor(dir: string): string {
  const hash = createHash('sha256').update(dir).digest('hex').slice(0, 16);
  if (process.platform === 'win32')
    return `\\\\.\\pipe\\rvdder-${hash}`;
  const folder = `rvdder-${process.getuid!()}`;
  const preferred = path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), folder, `${hash}.sock`);
  return Buffer.byteLength(preferred) <= MAX_SOCKET_PATH ? preferred : path.join('/tmp', folder, `${hash}.sock`);
}

/** Locates the session's folder, `<cwd>/.rvdder/default/`, its lock, and its daemon socket. */
export function resolveSession(): Session {
  const root = path.join(process.cwd(), '.rvdder');
  const dir = path.join(root, 'default');
  return {
    dir,
    actionsFile: path.join(dir, 'actions.jsonl'),
    snapshotsDir: path.join(dir, 'snapshots'),
    logFile: path.join(dir, 'daemon.log'),
    userDataDir: path.join(dir, 'user-data'),
    lockFile: path.join(root, 'default.lock'),
    socketPath: socketPathFor(dir),
  };
}

/**
 * Refuses a socket folder that another user could control, and makes ours private.
 * Without this, another local user could create the folder first and receive fill values.
 */
export function checkSocketFolder(socketPath: string): void {
  if (process.platform === 'win32')
    return;
  const folder = path.dirname(socketPath);
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return;
    throw error;
  }
  if (!stat.isDirectory() || stat.uid !== process.getuid!())
    throw new Error(`${folder} isn't a folder you own, so Rvdder won't put its socket there.`);
  if (stat.mode & 0o077)
    fs.chmodSync(folder, 0o700);
}

/** Creates the private socket folder if it's missing. */
export function ensureSocketFolder(socketPath: string): void {
  if (process.platform === 'win32')
    return;
  fs.mkdirSync(path.dirname(socketPath), { recursive: true, mode: 0o700 });
  checkSocketFolder(socketPath);
}

export interface Lock {
  /** The daemon, or `rvdder open` or `rvdder attach` until the daemon takes over. */
  pid: number;
  /** The launched app, so that it can be stopped if the daemon dies without closing it. An attached app has none, so it's never stopped. */
  appPid?: number;
  /** The arguments the app was launched with, which identify its process. */
  appArgs?: string[];
}

/** Creates the lock, and returns false when it already exists. */
export function createLock(file: string, lock: Lock): boolean {
  try {
    fs.writeFileSync(file, JSON.stringify(lock), { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST')
      return false;
    throw error;
  }
}

export function readLock(file: string): Lock | undefined {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Lock;
  } catch {
    return undefined;
  }
}

export function writeLock(file: string, lock: Lock): void {
  fs.writeFileSync(file, JSON.stringify(lock));
}

/** Removes the lock only while this process holds it. */
export function releaseLock(file: string, pid: number): void {
  if (readLock(file)?.pid === pid)
    fs.rmSync(file, { force: true });
}

export interface LaunchAction {
  id: number;
  time: string;
  type: 'launch';
  /** Arguments passed to Electron: the app path, relative to the session's working folder. */
  args: string[];
}

/** Starts a session on an app that's already running, through its debugging address. */
export interface AttachAction {
  id: number;
  time: string;
  type: 'attach';
  /** The URL of the window the session started on, which the exported spec finds the window by. */
  url: string;
}

/** Fields of an action in a window of the app. */
interface WindowFields {
  id: number;
  time: string;
  window: string;
  /** Set when the app ended before the action could return, so the action itself rejected. */
  quitsApp?: boolean;
}

/** Fields of an action on the element with a ref from the latest snapshot. */
interface ElementFields extends WindowFields {
  ref: string;
  /** Locator code from `locator.normalize()`, such as `getByRole('button', { name: 'Save' })`. */
  locator: string;
}

/** Clicks, checks, unchecks, or hovers over the element. */
export interface ElementAction extends ElementFields {
  type: 'click' | 'check' | 'uncheck' | 'hover';
}

/** Fills the element with text, or selects the option whose value or label is the text. */
export interface ValueAction extends ElementFields {
  type: 'fill' | 'select';
  value: string;
}

/** Presses a key or key combination, such as `Control+A`, on the element, or in the window when it has no ref. */
export interface PressAction extends WindowFields {
  type: 'press';
  key: string;
  ref?: string;
  locator?: string;
}

/** Makes a window the target of the actions after it. */
export interface WindowAction {
  id: number;
  time: string;
  type: 'window';
  window: string;
  /** The window's URL when the session switched to it, which the exported spec finds the window by. */
  url: string;
}

export type Action = LaunchAction | AttachAction | ElementAction | ValueAction | PressAction | WindowAction;

export type NewAction =
  | Omit<LaunchAction, 'id' | 'time'>
  | Omit<AttachAction, 'id' | 'time'>
  | Omit<ElementAction, 'id' | 'time'>
  | Omit<ValueAction, 'id' | 'time'>
  | Omit<PressAction, 'id' | 'time'>
  | Omit<WindowAction, 'id' | 'time'>;

export function readActions(file: string): Action[] {
  const text = fs.readFileSync(file, 'utf8');
  return text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as Action);
}

/** Appends an action to the log and returns it with its sequence number and time. */
export function appendAction(file: string, id: number, action: NewAction): Action {
  const record: Action = { id, time: new Date().toISOString(), ...action };
  fs.appendFileSync(file, JSON.stringify(record) + '\n');
  return record;
}
