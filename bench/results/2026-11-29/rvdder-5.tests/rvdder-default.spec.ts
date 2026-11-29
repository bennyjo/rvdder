import { test, expect, _electron as electron } from '@playwright/test';

test('adds a note and shows it in the saved notes list', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, 'app'] });
  try {
    const window = await app.firstWindow();

    await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
    await window.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    await expect(savedNotes.getByRole('listitem')).toHaveCount(1);
    const note = savedNotes.getByRole('listitem').first();
    await expect(note.locator('strong')).toHaveText('Groceries');
    await expect(note).toHaveText('Groceries - Milk, eggs');
    await expect(window.getByText('No notes yet.')).toBeHidden();
  } finally {
    await app.close();
  }
});
