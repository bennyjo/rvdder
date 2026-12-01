import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Use a fresh user-data folder so a previously saved name doesn't leak in.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-app-'));
  const app = await electron.launch({
    args: ['--no-sandbox', `--user-data-dir=${userDataDir}`, path.join(__dirname, '..', 'app')],
  });
  try {
    const main = await app.firstWindow();
    await expect(main.locator('#greeting')).toHaveText('Hello, guest');

    const [prefs] = await Promise.all([
      app.waitForEvent('window'),
      main.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await expect(prefs).toHaveTitle('Preferences');

    await prefs.getByRole('textbox', { name: 'Display name' }).fill('Ada Lovelace');
    await Promise.all([
      prefs.waitForEvent('close'),
      prefs.getByRole('button', { name: 'Save' }).click(),
    ]);

    await expect(main.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
