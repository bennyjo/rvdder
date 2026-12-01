import { test, expect, _electron as electron } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async () => {
  // Fresh user-data folder so the test does not depend on (or alter) stored preferences.
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-app-'));
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app'), `--user-data-dir=${userDataDir}`],
  });

  try {
    const main = await app.firstWindow();
    await expect(main).toHaveTitle('Home');
    await expect(main.locator('#greeting')).toHaveText('Hello, guest');

    const [prefs] = await Promise.all([
      app.waitForEvent('window'),
      main.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await prefs.waitForLoadState('domcontentloaded');
    await expect(prefs).toHaveTitle('Preferences');

    const nameInput = prefs.getByLabel('Display name');
    // The page fills the input asynchronously with the stored name; let that settle first.
    await expect(nameInput).toHaveValue('');
    await nameInput.fill('Ada Lovelace');
    await expect(nameInput).toHaveValue('Ada Lovelace');

    const closed = prefs.waitForEvent('close');
    await prefs.getByRole('button', { name: 'Save' }).click();
    await closed;

    await expect(main.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
