import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();

    await expect(window.locator('#empty')).toBeVisible();

    await window.getByLabel('Title').fill('Groceries');
    await window.getByLabel('Note', { exact: true }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const notes = window.getByRole('list', { name: 'Saved notes' });
    const item = notes.getByRole('listitem');
    await expect(item).toHaveCount(1);
    await expect(item.locator('strong')).toHaveText('Groceries');
    await expect(item).toHaveText('Groceries - Milk, eggs');
    await expect(window.locator('#empty')).toBeHidden();

    // Form is cleared after saving.
    await expect(window.getByLabel('Title')).toHaveValue('');
    await expect(window.getByLabel('Note', { exact: true })).toHaveValue('');
  } finally {
    await app.close();
  }
});
