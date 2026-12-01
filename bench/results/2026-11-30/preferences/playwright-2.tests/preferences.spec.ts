import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const appDir = path.join(__dirname, '..', 'app');

let app: ElectronApplication;
let userDataDir: string;

test.beforeEach(async () => {
  // Fresh user-data folder so the test does not depend on (or alter) saved preferences.
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-test-'));
  app = await electron.launch({
    args: [appDir, `--user-data-dir=${userDataDir}`, '--no-sandbox'],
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

  const [prefsWindow] = await Promise.all([
    app.waitForEvent('window'),
    mainWindow.getByRole('button', { name: 'Preferences' }).click(),
  ]);
  await prefsWindow.waitForLoadState('domcontentloaded');
  await expect(prefsWindow).toHaveTitle('Preferences');

  const nameInput = prefsWindow.getByLabel('Display name');
  // The page fills the field asynchronously with the stored name; wait for that to finish
  // so it can't overwrite what we type.
  await prefsWindow.evaluate(() => (window as any).preferences.getName());
  await nameInput.fill('Ada Lovelace');
  await expect(nameInput).toHaveValue('Ada Lovelace');

  const closed = prefsWindow.waitForEvent('close');
  // Saving closes the Preferences window, which can happen before Playwright finishes the
  // click action. That error is expected only if the window really did close.
  await prefsWindow
    .getByRole('button', { name: 'Save' })
    .click()
    .catch((error) => {
      if (!prefsWindow.isClosed()) throw error;
    });
  await closed;

  await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');

  const saved = JSON.parse(fs.readFileSync(path.join(userDataDir, 'preferences.json'), 'utf8'));
  expect(saved.displayName).toBe('Ada Lovelace');
});
