import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const appDir = path.join(__dirname, '..', 'app');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, appDir] });
  try {
    const window = await app.firstWindow();

    await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
    await window.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const notes = window.getByRole('list', { name: 'Saved notes' }).getByRole('listitem');
    await expect(notes).toHaveCount(1);
    await expect(notes.first()).toHaveText('Groceries - Milk, eggs');
    await expect(notes.first().locator('strong')).toHaveText('Groceries');
    await expect(window.getByText('No notes yet.')).toBeHidden();
  } finally {
    await app.close();
  }
});
