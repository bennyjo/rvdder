import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adds a note and shows it in the saved notes list', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();

    await expect(window.locator('#empty')).toBeVisible();

    await window.getByRole('textbox', { name: 'Title', exact: true }).fill('Groceries');
    await window.getByRole('textbox', { name: 'Note', exact: true }).fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const notes = window.getByRole('list', { name: 'Saved notes' }).getByRole('listitem');
    await expect(notes).toHaveCount(1);
    await expect(notes.first()).toHaveText('Groceries - Milk, eggs');
    await expect(notes.first().locator('strong')).toHaveText('Groceries');
    await expect(window.locator('#empty')).toBeHidden();

    await window.screenshot({ path: test.info().outputPath('after-add.png') });
  } finally {
    await app.close();
  }
});
