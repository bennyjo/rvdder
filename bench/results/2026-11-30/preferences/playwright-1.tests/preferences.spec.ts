import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const appDir = path.join(__dirname, '..', 'app');

let app: ElectronApplication;
let userDataDir: string;

test.beforeEach(async () => {
  // A fresh user-data folder so the test never depends on (or changes) a stored name.
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-app-'));
  app = await electron.launch({
    args: [appDir, `--user-data-dir=${userDataDir}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  });
});

test.afterEach(async () => {
  await app?.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

test('setting the display name in Preferences updates the greeting', async () => {
  const mainWindow = await app.firstWindow();
  await expect(mainWindow).toHaveTitle('Home');
  await expect(mainWindow.locator('#greeting')).toHaveText('Hello, guest');

  // The Preferences button asks the main process to open a second window.
  const [preferencesWindow] = await Promise.all([
    app.waitForEvent('window'),
    mainWindow.getByRole('button', { name: 'Preferences' }).click(),
  ]);
  await preferencesWindow.waitForLoadState('domcontentloaded');
  await expect(preferencesWindow).toHaveTitle('Preferences');

  // The page fills the field from the stored name asynchronously. IPC replies arrive in order,
  // so once this round trip resolves, that initial fill has happened and cannot overwrite ours.
  await preferencesWindow.evaluate(() => (window as any).preferences.getName());

  const nameField = preferencesWindow.getByLabel('Display name');
  await nameField.fill('Ada Lovelace');
  await expect(nameField).toHaveValue('Ada Lovelace');

  // Saving stores the name, updates the main window, and closes the Preferences window.
  await Promise.all([
    preferencesWindow.waitForEvent('close'),
    preferencesWindow.getByRole('button', { name: 'Save' }).click(),
  ]);

  await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');

  const stored = JSON.parse(fs.readFileSync(path.join(userDataDir, 'preferences.json'), 'utf8'));
  expect(stored.displayName).toBe('Ada Lovelace');
});
