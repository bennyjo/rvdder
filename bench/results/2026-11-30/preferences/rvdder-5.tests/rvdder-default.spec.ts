import { expect, test, _electron as electron } from '@playwright/test';

test('setting the display name in Preferences updates the greeting', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, 'app'] });
  try {
    const main = await app.firstWindow();
    await expect(main.getByText('Hello, guest')).toBeVisible();

    await main.getByRole('button', { name: 'Preferences' }).click();
    await expect.poll(() => app.windows().some(page => page.url().endsWith('/preferences.html'))).toBe(true);
    const prefs = app.windows().find(page => page.url().endsWith('/preferences.html'))!;
    await prefs.getByRole('textbox', { name: 'Display name' }).fill('Ada Lovelace');
    await prefs.getByRole('button', { name: 'Save' }).click();

    // Saving closes the Preferences window and updates the main window.
    await expect.poll(() => app.windows().some(page => page.url().endsWith('/preferences.html'))).toBe(false);
    await expect(main.getByRole('main').getByRole('paragraph')).toHaveText('Hello, Ada Lovelace');
  } finally {
    await app.close();
  }
});
