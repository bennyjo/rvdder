import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Isolate the app's user-data folder so earlier runs don't affect this one.
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-app-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app'), `--user-data-dir=${userData}`],
    env: { ...process.env, XDG_CONFIG_HOME: userData },
  });

  try {
    const main = await app.firstWindow();
    await expect(main.locator('#greeting')).toHaveText('Hello, guest');

    // Open the Preferences window through the UI.
    const [prefs] = await Promise.all([
      app.waitForEvent('window'),
      main.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await prefs.waitForLoadState('load');
    await expect(prefs).toHaveTitle('Preferences');

    const input = prefs.getByLabel('Display name');
    // The window loads the stored name asynchronously; let that settle before typing.
    await expect(input).toHaveValue('');
    await prefs.waitForLoadState('networkidle');
    await input.fill('Ada Lovelace');
    await expect(input).toHaveValue('Ada Lovelace');

    const closed = prefs.waitForEvent('close');
    await prefs.getByRole('button', { name: 'Save' }).click();
    await closed;

    await expect(main.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
