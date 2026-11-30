import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';

let app: ElectronApplication;

test.beforeEach(async () => {
  app = await electron.launch({
    // Chromium's sandbox can't start in the container.
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
});

test.afterEach(async () => {
  await app?.close();
});

test('adds a note and shows it in the saved notes list', async () => {
  const page = await app.firstWindow();

  await page.getByRole('textbox', { name: 'Title' }).fill('Groceries');
  await page.getByRole('textbox', { name: 'Note' }).fill('Milk, eggs');
  await page.getByRole('button', { name: 'Add note' }).click();

  const notes = page.getByRole('list', { name: 'Saved notes' });
  const item = notes.getByRole('listitem').filter({ hasText: 'Groceries' });
  await expect(item).toHaveCount(1);
  await expect(item.locator('strong')).toHaveText('Groceries');
  await expect(item).toHaveText('Groceries - Milk, eggs');
  await expect(page.getByText('No notes yet.')).toBeHidden();
});
