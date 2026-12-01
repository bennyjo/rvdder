import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
  try {
    const page = await app.firstWindow();

    await expect(page.getByText('No notes yet.')).toBeVisible();

    await page.getByRole('textbox', { name: 'Title' }).fill('Groceries');
    await page.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
    await page.getByRole('button', { name: 'Add note' }).click();

    const notes = page.getByRole('list', { name: 'Saved notes' });
    const item = notes.getByRole('listitem');
    await expect(item).toHaveCount(1);
    await expect(item.locator('strong')).toHaveText('Groceries');
    await expect(item).toHaveText('Groceries - Milk, eggs');
    await expect(page.getByText('No notes yet.')).toBeHidden();
  } finally {
    await app.close();
  }
});
