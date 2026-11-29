import type { Action, AttachAction, ElementAction, LaunchAction, PressAction, ValueAction } from './session.js';

// Line separators end a line in some tools, and bidirectional and zero-width characters can make
// code display differently from what runs, so they're escaped even though they're valid in a string.
const INVISIBLE_RANGES: [number, number][] = [
  [0x061c, 0x061c], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff],
];

function escapeInvisible(text: string): string {
  return [...text].map(char => {
    const code = char.codePointAt(0)!;
    return INVISIBLE_RANGES.some(([low, high]) => code >= low && code <= high)
      ? `\\u${code.toString(16).padStart(4, '0')}`
      : char;
  }).join('');
}

/** Quotes a string as a single-quoted JavaScript literal, the style Playwright's codegen uses. */
export function quote(value: string): string {
  const escaped = value
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r')
      .replace(/\t/g, '\\t');
  return `'${escapeInvisible(escaped)}'`;
}

// Codegen falls back to CSS or element position when an element has no unique accessible name.
const FRAGILE_LOCATOR = /^locator\(|\.(first|last)\(\)|\.nth\(/;

/** Tells whether codegen fell back to CSS or position for the target element, ignoring the frames that lead to it. */
export function isFragileLocator(locator: string): boolean {
  return FRAGILE_LOCATOR.test(locator.split('.contentFrame().').at(-1)!);
}

/** The environment variable that an exported spec of an attached session reads the app's debugging address from. */
export const CDP_URL_VARIABLE = 'RVDDER_CDP_URL';

/** How the spec reaches the app: through an app it launched, or a connection to a running app. */
interface Target {
  /** An expression for the app's open windows. */
  windows: string;
  /** An expression that resolves once the app is gone. */
  gone: string;
}

const LAUNCHED: Target = { windows: 'app.windows()', gone: `app.waitForEvent('close')` };
const ATTACHED: Target = { windows: 'windows()', gone: `browser.waitForEvent('disconnected')` };

/** The Playwright call that replays an action, such as `selectOption('Large')`. */
function call(action: ElementAction | ValueAction | PressAction): string {
  switch (action.type) {
    case 'fill':
      return `fill(${quote(action.value)})`;
    case 'select':
      return `selectOption(${quote(action.value)})`;
    case 'press':
      return `press(${quote(action.key)})`;
    default:
      return `${action.type}()`;
  }
}

/**
 * Replays an action through its recorded locator, or a key press without one through the window's keyboard.
 * An action that ended the app rejects in any Playwright test, so its step waits for the app to go instead.
 */
function step(action: ElementAction | ValueAction | PressAction, target: Target): string {
  const run = `window.${action.locator === undefined ? 'keyboard' : escapeInvisible(action.locator)}.${call(action)}`;
  return action.quitsApp
    ? `  await Promise.all([${target.gone}, ${run}.catch(() => {})]);`
    : `  await ${run};`;
}

/**
 * Matches a window by its URL. A `file:` URL holds an absolute path that differs between machines,
 * so it matches from the last `/` of its path on, such as `/main.html` or `/index.html#/sign-in`.
 */
export function windowMatcher(url: string): string {
  if (!url.startsWith('file:'))
    return `page => page.url() === ${quote(url)}`;
  const pathEnd = url.search(/[?#]|$/);
  return `page => page.url().endsWith(${quote(url.slice(url.lastIndexOf('/', pathEnd)))})`;
}

/**
 * Waits until a window with this URL is open, and makes it the target. A window can open before it loads its URL,
 * so this checks the open windows until one matches, rather than checking each window as it opens.
 */
function switchWindow(url: string, target: Target, declare = ''): string {
  const matcher = windowMatcher(url);
  return [
    `  await expect.poll(() => ${target.windows}.some(${matcher}), { timeout: 0 }).toBe(true);`,
    `  ${declare}window = ${target.windows}.find(${matcher})!;`,
  ].join('\n');
}

function launchedHeader(title: string, launch: LaunchAction, switches: boolean): string[] {
  return [
    `import { ${switches ? 'expect, ' : ''}test, _electron as electron } from '@playwright/test';`,
    ``,
    `test(${quote(title)}, async ({}, testInfo) => {`,
    `  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.`,
    `  const userDataDir = testInfo.outputPath('user-data');`,
    `  const app = await electron.launch({ args: [\`--user-data-dir=\${userDataDir}\`, ${launch.args.map(quote).join(', ')}] });`,
    `  ${switches ? 'let' : 'const'} window = await app.firstWindow();`,
  ];
}

function attachedHeader(title: string, attach: AttachAction, switches: boolean): string[] {
  return [
    `import { expect, test, chromium } from '@playwright/test';`,
    ``,
    `test(${quote(title)}, async () => {`,
    `  // Connects to an app that's already running, at the debugging address in ${CDP_URL_VARIABLE}.`,
    `  // The test doesn't launch the app or close it, and acts on the app's current state.`,
    `  const cdpUrl = process.env.${CDP_URL_VARIABLE};`,
    `  if (!cdpUrl)`,
    `    throw new Error(${quote(`Set ${CDP_URL_VARIABLE} to the debugging address of the running app, such as http://127.0.0.1:9222.`)});`,
    `  // The debugging port gives full control of the app, so the test connects only to a loopback address.`,
    `  const { protocol, hostname } = new URL(cdpUrl);`,
    `  if (!['http:', 'ws:'].includes(protocol) || !/^(localhost|\\[::1\\]|127\\.\\d+\\.\\d+\\.\\d+)$/.test(hostname))`,
    `    throw new Error(${quote(`${CDP_URL_VARIABLE} must be a loopback http or ws address, such as http://127.0.0.1:9222, because the debugging port gives full control of the app.`)});`,
    `  const browser = await chromium.connectOverCDP(cdpUrl);`,
    `  const windows = () => browser.contexts().flatMap(context => context.pages());`,
    switchWindow(attach.url, ATTACHED, switches ? 'let ' : 'const '),
  ];
}

/**
 * Turns a session's action log into a `@playwright/test` spec that replays each action through its recorded locator.
 * The spec launches the app with `_electron`, or, for a session that attached to a running app,
 * connects to the app at the address in `RVDDER_CDP_URL` and disconnects at the end.
 */
export function exportSpec(actions: Action[], title: string): string {
  const [start, ...steps] = actions;
  if (start?.type !== 'launch' && start?.type !== 'attach')
    throw new Error('The action log must start with a launch or attach action.');
  const target = start.type === 'attach' ? ATTACHED : LAUNCHED;

  const body = steps.map(action => {
    switch (action.type) {
      case 'window':
        return switchWindow(action.url, target);
      case 'launch':
      case 'attach':
        throw new Error(`Action ${action.id} starts the session again, which a single spec can't replay.`);
      default:
        return step(action, target);
    }
  });

  const switches = steps.some(action => action.type === 'window');
  const header = start.type === 'attach' ? attachedHeader(title, start, switches) : launchedHeader(title, start, switches);
  return [
    ...header,
    ...(body.length ? ['', ...body] : []),
    ``,
    start.type === 'attach' ? `  await browser.close();` : `  await app.close();`,
    `});`,
    ``,
  ].join('\n');
}
