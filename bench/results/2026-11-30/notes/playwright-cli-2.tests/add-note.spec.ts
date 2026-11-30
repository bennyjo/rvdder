import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();

    await expect(window.getByText('No notes yet.')).toBeVisible();

    await window.getByRole('textbox', { name: 'Title' }).fill('Groceries');
    await window.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    const items = savedNotes.getByRole('listitem');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toHaveText('Groceries - Milk, eggs');
    await expect(items.first().locator('strong')).toHaveText('Groceries');
    await expect(window.getByText('No notes yet.')).toBeHidden();
  } finally {
    await app.close();
  }
});
