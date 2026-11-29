import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Notes', exact: true })).toBeVisible();
    await expect(window.getByText('No notes yet.')).toBeVisible();

    await window.getByLabel('Title').fill('Groceries');
    await window.getByLabel('Note', { exact: true }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    const note = savedNotes.getByRole('listitem');
    await expect(note).toHaveCount(1);
    await expect(note).toHaveText('Groceries - Milk, eggs');
    await expect(note.locator('strong')).toHaveText('Groceries');
    await expect(window.getByText('No notes yet.')).toBeHidden();

    await window.screenshot({ path: test.info().outputPath('after-add.png') });
  } finally {
    await app.close();
  }
});
