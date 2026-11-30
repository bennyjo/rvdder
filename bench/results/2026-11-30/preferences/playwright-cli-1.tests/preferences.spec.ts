import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // A fresh user-data folder so the test doesn't depend on (or change) stored preferences.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-app-'));
  const app = await electron.launch({
    args: ['--no-sandbox', `--user-data-dir=${userDataDir}`, path.join(__dirname, '..', 'app')],
  });
  try {
    const mainWindow = await app.firstWindow();
    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, guest');

    const preferencesWindowPromise = app.waitForEvent('window');
    await mainWindow.getByRole('button', { name: 'Preferences' }).click();
    const preferencesWindow = await preferencesWindowPromise;
    await expect(preferencesWindow).toHaveTitle('Preferences');

    await preferencesWindow.getByRole('textbox', { name: 'Display name' }).fill('Ada Lovelace');
    const preferencesClosed = preferencesWindow.waitForEvent('close');
    await preferencesWindow.getByRole('button', { name: 'Save' }).click();
    await preferencesClosed;

    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
