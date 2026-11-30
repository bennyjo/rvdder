import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Fresh user-data folder so a previously saved name can't affect the test.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-app-'));
  const app = await electron.launch({
    args: ['--no-sandbox', `--user-data-dir=${userDataDir}`, path.join(__dirname, '..', 'app')],
  });
  try {
    const mainWindow = await app.firstWindow();
    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, guest');

    const preferencesPromise = app.waitForEvent('window');
    await mainWindow.getByRole('button', { name: 'Preferences' }).click();
    const preferences = await preferencesPromise;
    await expect(preferences).toHaveTitle('Preferences');

    await preferences.getByRole('textbox', { name: 'Display name' }).fill('Ada Lovelace');
    const closed = preferences.waitForEvent('close');
    await preferences.getByRole('button', { name: 'Save' }).click();
    await closed;

    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
