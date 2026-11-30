import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Fresh user-data folder so the test does not depend on (or alter) stored preferences.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-app-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app'), `--user-data-dir=${userDataDir}`, '--no-sandbox'],
  });

  try {
    const mainWindow = await app.firstWindow();
    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, guest');

    // Open Preferences from the main window; the main process opens a second window.
    const [prefsWindow] = await Promise.all([
      app.waitForEvent('window'),
      mainWindow.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await prefsWindow.waitForLoadState('domcontentloaded');
    await expect(prefsWindow).toHaveTitle('Preferences');

    // The form loads the stored name asynchronously; make sure our input sticks.
    const nameInput = prefsWindow.getByLabel('Display name');
    await expect(async () => {
      await nameInput.fill('Ada Lovelace');
      await expect(nameInput).toHaveValue('Ada Lovelace', { timeout: 500 });
    }).toPass();

    // Saving closes the Preferences window and updates the main window.
    await Promise.all([
      prefsWindow.waitForEvent('close'),
      prefsWindow.getByRole('button', { name: 'Save' }).click(),
    ]);

    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
