import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adding a note shows it in the saved notes list', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const appDir = path.join(__dirname, '..', 'app');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, appDir] });
  try {
    const window = await app.firstWindow();

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    await expect(window.getByText('No notes yet.')).toBeVisible();
    await expect(savedNotes.getByRole('listitem')).toHaveCount(0);

    await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
    await window.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const notes = savedNotes.getByRole('listitem');
    await expect(notes).toHaveCount(1);
    await expect(notes.first().locator('strong')).toHaveText('Groceries');
    await expect(notes.first()).toHaveText('Groceries - Milk, eggs');
    await expect(window.getByText('No notes yet.')).toBeHidden();
  } finally {
    await app.close();
  }
});
