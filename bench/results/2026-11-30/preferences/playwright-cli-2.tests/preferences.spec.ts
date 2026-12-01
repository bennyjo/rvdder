import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Use a fresh user-data folder so the app starts without a stored name.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'preferences-app-'));
  const app = await electron.launch({
    args: ['--no-sandbox', `--user-data-dir=${userDataDir}`, path.join(__dirname, '..', 'app')],
  });

  try {
    const mainWindow = await app.firstWindow();
    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, guest');

    const [preferencesWindow] = await Promise.all([
      app.waitForEvent('window'),
      mainWindow.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await expect(preferencesWindow).toHaveTitle('Preferences');

    await preferencesWindow.getByLabel('Display name').fill('Ada Lovelace');
    await Promise.all([
      preferencesWindow.waitForEvent('close'),
      preferencesWindow.getByRole('button', { name: 'Save' }).click(),
    ]);

    await expect(mainWindow.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
