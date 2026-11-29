import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import type { Lock } from './session.js';

/** Playwright passes this switch to every Electron app it launches. */
const PLAYWRIGHT_SWITCH = '--remote-debugging-port=0';
/** Rvdder's own scripts. An installed `rvdder` command shows up under that name, not as `cli.js`. */
const RVDDER_SCRIPT = /(^|[\s/\\"'])(dist[/\\](cli|daemon)\.js|rvdder)(?=[\s"']|$)/;

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Tells whether a process has exited but stays in the process table, because nothing has reaped it. */
function isZombie(pid: number): boolean {
  if (process.platform === 'win32')
    return false;
  const result = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return (result.stdout ?? '').trim().startsWith('Z');
}

/** Returns an empty string when the lookup fails, for example where `ps` isn't installed. */
function commandLine(pid: number): string {
  const result = process.platform === 'win32'
    ? spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8' })
    : spawnSync('ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  return (result.stdout ?? '').trim();
}

/**
 * Tells whether a lock's holder is still Rvdder, because its process ID alone can
 * belong to an unrelated process after a crash or a restart, or to a zombie.
 * A running process whose command line can't be read is `unknown`, and must count as alive.
 */
export function lockHolder(pid: number): 'rvdder' | 'unknown' | 'gone' {
  if (!isRunning(pid))
    return 'gone';
  const command = commandLine(pid);
  if (!command)
    return 'unknown';
  return RVDDER_SCRIPT.test(command) ? 'rvdder' : 'gone';
}

/** How long the app and its helper processes get to exit after they're killed. */
export const APP_EXIT_TIMEOUT_MS = 10_000;

/**
 * Tells whether a process group has a member that hasn't exited. Leaves out zombies,
 * which hold no files open, and which stay forever where nothing reaps them, such as in a container.
 */
function groupIsRunning(pgid: number): boolean {
  const result = spawnSync('ps', ['-A', '-o', 'pgid=', '-o', 'stat='], { encoding: 'utf8' });
  if (result.status !== 0)
    return isRunning(-pgid);
  return result.stdout.split('\n').some(line => {
    const [group, state = ''] = line.trim().split(/\s+/);
    return Number(group) === pgid && !state.startsWith('Z');
  });
}

/** Waits until a check reports that nothing is running. Returns false if something still is after the timeout. */
async function waitForExit(running: () => boolean): Promise<boolean> {
  const deadline = Date.now() + APP_EXIT_TIMEOUT_MS;
  while (running()) {
    if (Date.now() >= deadline)
      return false;
    await delay(50);
  }
  return true;
}

/**
 * Kills the app and its helper processes. Returns false if they're still running after the timeout.
 * If the app has already `exited`, its process ID may belong to an unrelated process,
 * so only its process group is killed, and only while a helper process in it keeps the ID reserved.
 */
export async function killApp(appPid: number, { exited = false } = {}): Promise<boolean> {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(appPid), '/t', '/f']);
    return waitForExit(() => isRunning(appPid));
  }
  // Playwright launches the app as the leader of its own process group, which its helper processes join.
  // They keep writing to the app's user-data folder until they exit, so all of them must be stopped.
  if (exited) {
    if (groupIsRunning(appPid))
      killIfRunning(-appPid);
    return waitForExit(() => groupIsRunning(appPid));
  }
  // The app itself is killed too, in case it doesn't lead a process group.
  killIfRunning(-appPid);
  killIfRunning(appPid);
  return waitForExit(() => groupIsRunning(appPid) || (isRunning(appPid) && !isZombie(appPid)));
}

/** Sends SIGKILL to a process, or to a process group for a negative ID, unless it's already gone. */
function killIfRunning(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      throw error;
  }
}

/**
 * Stops an app that a session's daemon launched and then left running when it died,
 * and waits until the app and its helper processes have exited.
 * Checks the process's command line first, so a reused pid never stops an unrelated process.
 * A running process whose command line can't be read is `unknown`, and isn't stopped.
 * Helper processes that outlive the app can't be identified, so they aren't stopped, only waited for.
 * An app or helper process that is still running after the timeout is `stuck`.
 */
export async function stopOrphanedApp(lock: Lock): Promise<'stopped' | 'none' | 'unknown' | 'stuck'> {
  const { appPid, appArgs = [] } = lock;
  if (!appPid)
    return 'none';
  if (!isRunning(appPid) || isZombie(appPid)) {
    if (process.platform === 'win32')
      return 'none';
    return await waitForExit(() => groupIsRunning(appPid)) ? 'none' : 'stuck';
  }
  const command = commandLine(appPid);
  if (!command)
    return 'unknown';
  if (!command.includes(PLAYWRIGHT_SWITCH) || !appArgs.every(arg => command.includes(arg)))
    return 'none';
  return await killApp(appPid) ? 'stopped' : 'stuck';
}
