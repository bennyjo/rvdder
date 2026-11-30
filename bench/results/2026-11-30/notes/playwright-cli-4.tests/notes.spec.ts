import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';

let app: ElectronApplication;

test.beforeEach(async () => {
  app = await electron.launch({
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

  const savedNotes = page.getByRole('list', { name: 'Saved notes' });
  await expect(savedNotes.getByRole('listitem')).toHaveCount(1);
  await expect(savedNotes.getByRole('listitem').first()).toHaveText('Groceries - Milk, eggs');
  await expect(page.getByText('No notes yet.')).toBeHidden();
});
