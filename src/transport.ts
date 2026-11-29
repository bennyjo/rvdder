import fs from 'node:fs';
import net from 'node:net';

export interface Request {
  command: string;
  args: Record<string, string>;
}

export type Response = { ok: true; output: string } | { ok: false; error: string };

/** Marks the daemon's handshake line on stdout, which also carries output from its dependencies. */
export const HANDSHAKE_PREFIX = 'rvdder-handshake ';

/** Encodes a message as one line of JSON. Escapes U+2028 and U+2029, which `readline` also treats as line ends. */
export function toLine(message: unknown): string {
  return JSON.stringify(message).replace(/[\u2028\u2029]/g, char => `\\u${char.charCodeAt(0).toString(16)}`) + '\n';
}

/** Sends one newline-delimited JSON request to a session daemon and reads its one-line reply. */
export function sendRequest(socketPath: string, request: Request): Promise<Response> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(socketPath);
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write(toLine(request)));
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      const end = buffer.indexOf('\n');
      if (end === -1)
        return;
      socket.destroy();
      try {
        resolve(JSON.parse(buffer.slice(0, end)) as Response);
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.on('error', reject);
    socket.on('close', () => reject(new Error(`The session daemon exited without a reply. Run "rvdder close" to stop the app if it's still running.`)));
  });
}

/** Tells whether a daemon is accepting connections on the socket. */
export function isListening(socketPath: string): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect(socketPath);
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

/** Removes a Unix socket file left behind by a daemon that exited without cleaning up. */
export function removeStaleSocket(socketPath: string): void {
  if (process.platform !== 'win32')
    fs.rmSync(socketPath, { force: true });
}
