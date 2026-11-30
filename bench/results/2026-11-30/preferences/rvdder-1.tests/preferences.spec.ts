import { expect, test, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const appDir = path.join(__dirname, '..', 'app');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, appDir] });

  try {
    const home = await app.firstWindow();
    await expect(home.locator('#greeting')).toHaveText('Hello, guest');

    // The Preferences window is opened by the main process.
    const [prefs] = await Promise.all([
      app.waitForEvent('window', page => page.url().endsWith('/preferences.html')),
      home.getByRole('button', { name: 'Preferences' }).click(),
    ]);
    await prefs.waitForLoadState('load');
    // The Preferences page loads the stored name asynchronously and writes it into the input.
    // IPC replies arrive in order, so once this call resolves, that write has happened
    // and can't overwrite the text filled below.
    await prefs.evaluate(() => (window as any).preferences.getName());

    const nameInput = prefs.getByRole('textbox', { name: 'Display name' });
    await nameInput.fill('Ada Lovelace');
    await expect(nameInput).toHaveValue('Ada Lovelace');

    // Saving closes the Preferences window and updates the main window.
    await Promise.all([
      prefs.waitForEvent('close'),
      prefs.getByRole('button', { name: 'Save' }).click(),
    ]);

    await expect(home.locator('#greeting')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
  }
});
