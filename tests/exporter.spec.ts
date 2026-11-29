import vm from 'node:vm';
import { expect, test } from '@playwright/test';
import { exportSpec, isFragileLocator, quote, windowMatcher } from '../src/exporter.js';
import type { Action } from '../src/session.js';

const time = '2026-11-01T00:00:00.000Z';

test('exports a launch, fills, and clicks as a plain _electron spec', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'launch', args: ['fixtures/sample-app'] },
    { id: 1, time, type: 'fill', window: 'w1', ref: 'e6', locator: `getByRole('textbox', { name: 'Title' })`, value: 'Groceries' },
    { id: 2, time, type: 'click', window: 'w1', ref: 'e9', locator: `getByRole('button', { name: 'Add note' })` },
  ];
  expect(exportSpec(actions, 'rvdder session default')).toBe(`import { test, _electron as electron } from '@playwright/test';

test('rvdder session default', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const app = await electron.launch({ args: [\`--user-data-dir=\${userDataDir}\`, 'fixtures/sample-app'] });
  const window = await app.firstWindow();

  await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
  await window.getByRole('button', { name: 'Add note' }).click();

  await app.close();
});
`);
});

test('exports select, check, uncheck, hover, and press as the matching Playwright calls', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'launch', args: ['app'] },
    { id: 1, time, type: 'select', window: 'w1', ref: 'e2', locator: `getByRole('combobox', { name: 'Size' })`, value: 'Large' },
    { id: 2, time, type: 'check', window: 'w1', ref: 'e3', locator: `getByRole('checkbox', { name: 'Remember me' })` },
    { id: 3, time, type: 'uncheck', window: 'w1', ref: 'e4', locator: `getByRole('checkbox', { name: 'Send email' })` },
    { id: 4, time, type: 'hover', window: 'w1', ref: 'e5', locator: `getByRole('button', { name: 'Help' })` },
    { id: 5, time, type: 'press', window: 'w1', ref: 'e6', locator: `getByRole('textbox', { name: 'Search' })`, key: 'Control+A' },
    { id: 6, time, type: 'press', window: 'w1', key: 'Escape' },
  ];
  expect(exportSpec(actions, 'title')).toContain(`  const window = await app.firstWindow();

  await window.getByRole('combobox', { name: 'Size' }).selectOption('Large');
  await window.getByRole('checkbox', { name: 'Remember me' }).check();
  await window.getByRole('checkbox', { name: 'Send email' }).uncheck();
  await window.getByRole('button', { name: 'Help' }).hover();
  await window.getByRole('textbox', { name: 'Search' }).press('Control+A');
  await window.keyboard.press('Escape');

  await app.close();
`);
});

test('quotes a selected option and a pressed key, and exports a key press in the window that ends the app', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'launch', args: ['app'] },
    { id: 1, time, type: 'select', window: 'w1', ref: 'e2', locator: `getByRole('combobox', { name: 'Name' })`, value: `O'Brien` },
    { id: 2, time, type: 'press', window: 'w1', ref: 'e3', locator: `getByRole('textbox', { name: 'Name' })`, key: `'` },
    { id: 3, time, type: 'press', window: 'w1', key: 'Control+Q', quitsApp: true },
  ];
  const spec = exportSpec(actions, 'title');
  expect(spec).toContain(`  await window.getByRole('combobox', { name: 'Name' }).selectOption('O\\'Brien');
  await window.getByRole('textbox', { name: 'Name' }).press('\\'');
  await Promise.all([app.waitForEvent('close'), window.keyboard.press('Control+Q').catch(() => {})]);
`);
});

test('exports a window switch that waits until a window with its URL is open, whether it is open yet or still loading', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'launch', args: ['app'] },
    { id: 1, time, type: 'window', window: 'w2', url: 'file:///home/me/project/app/main.html' },
    { id: 2, time, type: 'click', window: 'w2', ref: 'e3', locator: `getByRole('button', { name: 'Count' })` },
  ];
  const spec = exportSpec(actions, 'title');
  expect(spec).toContain(`import { expect, test, _electron as electron } from '@playwright/test';`);
  expect(spec).toContain(`  let window = await app.firstWindow();

  await expect.poll(() => app.windows().some(page => page.url().endsWith('/main.html')), { timeout: 0 }).toBe(true);
  window = app.windows().find(page => page.url().endsWith('/main.html'))!;
  await window.getByRole('button', { name: 'Count' }).click();
`);
});

test('exports an attached session as a spec that connects to the running app at RVDDER_CDP_URL, and leaves it running', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'attach', url: 'file:///opt/app/resources/app.asar/index.html' },
    { id: 1, time, type: 'click', window: 'w1', ref: 'e3', locator: `getByRole('button', { name: 'Count' })` },
  ];
  expect(exportSpec(actions, 'rvdder session default')).toBe(`import { expect, test, chromium } from '@playwright/test';

test('rvdder session default', async () => {
  // Connects to an app that's already running, at the debugging address in RVDDER_CDP_URL.
  // The test doesn't launch the app or close it, and acts on the app's current state.
  const cdpUrl = process.env.RVDDER_CDP_URL;
  if (!cdpUrl)
    throw new Error('Set RVDDER_CDP_URL to the debugging address of the running app, such as http://127.0.0.1:9222.');
  // The debugging port gives full control of the app, so the test connects only to a loopback address.
  const { protocol, hostname } = new URL(cdpUrl);
  if (!['http:', 'ws:'].includes(protocol) || !/^(localhost|\\[::1\\]|127\\.\\d+\\.\\d+\\.\\d+)$/.test(hostname))
    throw new Error('RVDDER_CDP_URL must be a loopback http or ws address, such as http://127.0.0.1:9222, because the debugging port gives full control of the app.');
  const browser = await chromium.connectOverCDP(cdpUrl);
  const windows = () => browser.contexts().flatMap(context => context.pages());
  await expect.poll(() => windows().some(page => page.url().endsWith('/index.html')), { timeout: 0 }).toBe(true);
  const window = windows().find(page => page.url().endsWith('/index.html'))!;

  await window.getByRole('button', { name: 'Count' }).click();

  await browser.close();
});
`);
});

test('the exported attached spec refuses a debugging address that is not an http or ws loopback address, before it connects', async () => {
  const spec = exportSpec([{ id: 0, time, type: 'attach', url: 'http://localhost:5173/' }], 'title');
  // Runs the spec's test body up to the connection, with a stand-in for chromium that records the address.
  const body = spec.slice(spec.indexOf('async () => {') + 'async () => {'.length, spec.indexOf('  const windows = '));
  const connect = async (url: string): Promise<string> => {
    const connected: string[] = [];
    const run = vm.runInNewContext(`(async () => {${body}})`, {
      process: { env: { RVDDER_CDP_URL: url } },
      chromium: { connectOverCDP: (address: string) => { connected.push(address); return Promise.resolve(); } },
      URL,
    }) as () => Promise<void>;
    await run();
    return connected.join();
  };
  for (const url of ['http://127.0.0.1:9222', 'http://127.1.2.3:9222', 'http://localhost:9222', 'http://[::1]:9222', 'ws://127.0.0.1:9222/devtools/browser/1'])
    expect(await connect(url)).toBe(url);
  for (const url of ['http://192.0.2.1:9333', 'http://0.0.0.0:9333', 'ws://example.com:9222/devtools/browser/1', 'http://127.0.0.1.example.com:9222', 'https://127.0.0.1:9222', 'wss://127.0.0.1:9222/devtools/browser/1'])
    await expect(connect(url), url).rejects.toThrow('RVDDER_CDP_URL must be a loopback http or ws address, such as http://127.0.0.1:9222');
});

test('exports a window switch and an action that ends the app in an attached session', () => {
  const actions: Action[] = [
    { id: 0, time, type: 'attach', url: 'http://localhost:5173/' },
    { id: 1, time, type: 'window', window: 'w2', url: 'http://localhost:5173/#/settings' },
    { id: 2, time, type: 'click', window: 'w2', ref: 'e4', locator: `getByRole('button', { name: 'Quit' })`, quitsApp: true },
  ];
  const spec = exportSpec(actions, 'title');
  expect(spec).toContain(`  let window = windows().find(page => page.url() === 'http://localhost:5173/')!;

  await expect.poll(() => windows().some(page => page.url() === 'http://localhost:5173/#/settings'), { timeout: 0 }).toBe(true);
  window = windows().find(page => page.url() === 'http://localhost:5173/#/settings')!;
  await Promise.all([browser.waitForEvent('disconnected'), window.getByRole('button', { name: 'Quit' }).click().catch(() => {})]);
`);
});

test('matches a file URL by the end of its path, and any other URL exactly', () => {
  expect(windowMatcher('file:///C:/Users/me/app/index.html#/sign-in/step')).toBe(`page => page.url().endsWith('/index.html#/sign-in/step')`);
  expect(windowMatcher('file:///app/dist/index.html?window=terms')).toBe(`page => page.url().endsWith('/index.html?window=terms')`);
  expect(windowMatcher(`http://localhost:5173/#/it's`)).toBe(`page => page.url() === 'http://localhost:5173/#/it\\'s'`);
});

test('quotes text that would otherwise break the generated code', () => {
  expect(quote(`it's a \\ path`)).toBe(`'it\\'s a \\\\ path'`);
  expect(quote('line one\nline two\r\ttab')).toBe(`'line one\\nline two\\r\\ttab'`);
  expect(quote('a\u2028b\u2029c')).toBe(`'a\\u2028b\\u2029c'`);
  // The quoted literal evaluates back to the original string.
  const tricky = `'"\\\n\u2028\${x}`;
  expect(vm.runInNewContext(quote(tricky))).toBe(tricky);
});

test('escapes bidirectional and zero-width characters so the spec shows what it runs', () => {
  // Built from code points so this file has no invisible characters of its own.
  const invisible = [0x061c, 0x200b, 0x200e, 0x202a, 0x202e, 0x2060, 0x2064, 0x2066, 0x2069, 0xfeff].map(code => String.fromCodePoint(code));
  const text = `safe${invisible.join('')}end`;
  expect(quote(text)).toBe(`'safe\\u061c\\u200b\\u200e\\u202a\\u202e\\u2060\\u2064\\u2066\\u2069\\ufeffend'`);
  expect(vm.runInNewContext(quote(text))).toBe(text);
  // Other non-ASCII text stays readable.
  expect(quote('caf\u00e9 \u{1F600}')).toBe(`'caf\u00e9 \u{1F600}'`);
});

test('escapes bidirectional and zero-width characters in locators', () => {
  const name = `Save\u202eevil\u200b`;
  const actions: Action[] = [
    { id: 0, time, type: 'launch', args: ['app'] },
    { id: 1, time, type: 'click', window: 'w1', ref: 'e1', locator: `getByRole('button', { name: '${name}' })` },
    { id: 2, time, type: 'fill', window: 'w1', ref: 'e2', locator: `getByRole('textbox', { name: '${name}' })`, value: 'x' },
  ];
  const spec = exportSpec(actions, 'title');
  expect(spec).toContain(`await window.getByRole('button', { name: 'Save\\u202eevil\\u200b' }).click();`);
  expect(spec).toContain(`await window.getByRole('textbox', { name: 'Save\\u202eevil\\u200b' }).fill('x');`);
});

test('flags locators that fall back to CSS or element position', () => {
  for (const locator of [`locator('#icon')`, `getByRole('button').first()`, `getByRole('textbox').nth(1)`,
    `getByRole('button', { name: 'Dup' }).nth(1)`, `locator('iframe').contentFrame().locator('#inner')`])
    expect(isFragileLocator(locator), locator).toBe(true);
  for (const locator of [`getByRole('button', { name: 'Save' })`, `getByTestId('save-btn')`, `getByText('No notes yet.')`,
    `locator('iframe').contentFrame().getByRole('button', { name: 'Inner' })`])
    expect(isFragileLocator(locator), locator).toBe(false);
});

test('rejects a log that does not start with a launch or attach', () => {
  const actions: Action[] = [
    { id: 1, time, type: 'click', window: 'w1', ref: 'e9', locator: `getByRole('button', { name: 'Add note' })` },
  ];
  expect(() => exportSpec(actions, 'title')).toThrow('must start with a launch or attach action');
});
