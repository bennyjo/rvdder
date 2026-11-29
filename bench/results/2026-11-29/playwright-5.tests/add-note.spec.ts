import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app'), '--no-sandbox'],
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Notes', level: 1 })).toBeVisible();
    await expect(window.getByText('No notes yet.')).toBeVisible();

    await window.getByLabel('Title').fill('Groceries');
    await window.getByLabel('Note', { exact: true }).fill('Milk, eggs');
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
