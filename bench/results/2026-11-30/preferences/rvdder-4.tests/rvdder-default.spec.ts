import { expect, test, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('setting the display name in Preferences updates the greeting', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const appDir = path.join(__dirname, '..', 'app');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, appDir] });

  try {
    const mainWindow = await app.firstWindow();
    await expect(mainWindow.getByText('Hello, guest')).toBeVisible();

    const preferencesPromise = app.waitForEvent('window', page => page.url().endsWith('/preferences.html'));
    await mainWindow.getByRole('button', { name: 'Preferences' }).click();
    const preferences = await preferencesPromise;

    await preferences.getByRole('textbox', { name: 'Display name' }).fill('Ada Lovelace');
    const closed = preferences.waitForEvent('close');
    await preferences.getByRole('button', { name: 'Save' }).click();
    await closed;

    await expect(mainWindow.getByRole('main').getByRole('paragraph')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
  }
});
