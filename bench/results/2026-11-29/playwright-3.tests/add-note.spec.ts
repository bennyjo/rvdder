import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';

let app: ElectronApplication;

test.beforeEach(async () => {
  app = await electron.launch({
    args: [path.join(__dirname, '..', 'app'), '--no-sandbox'],
  });
});

test.afterEach(async () => {
  await app?.close();
});

test('adds a note and shows it in the saved notes list', async () => {
  const window = await app.firstWindow();

  const savedNotes = window.getByRole('list', { name: 'Saved notes' });
  await expect(window.getByText('No notes yet.')).toBeVisible();
  await expect(savedNotes.getByRole('listitem')).toHaveCount(0);

  const titleInput = window.getByRole('textbox', { name: 'Title', exact: true });
  const noteInput = window.getByRole('textbox', { name: 'Note', exact: true });
  await titleInput.fill('Groceries');
  await noteInput.fill('Milk, eggs');
  await window.getByRole('button', { name: 'Add note' }).click();

  const items = savedNotes.getByRole('listitem');
  await expect(items).toHaveCount(1);
  await expect(items.first()).toHaveText('Groceries - Milk, eggs');
  await expect(items.first().locator('strong')).toHaveText('Groceries');
  await expect(window.getByText('No notes yet.')).toBeHidden();

  // Form is reset after saving.
  await expect(titleInput).toHaveValue('');
  await expect(noteInput).toHaveValue('');
});
