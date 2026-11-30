import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adding a note shows it in the saved notes list', async () => {
  const args = [path.join(__dirname, '..', 'app')];
  // Electron's sandbox can't start as root in containers.
  if (process.platform === 'linux') args.unshift('--no-sandbox');

  const app = await electron.launch({ args });
  try {
    const window = await app.firstWindow();
    await expect(window).toHaveTitle('Notes');

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    await expect(savedNotes.getByRole('listitem')).toHaveCount(0);
    await expect(window.getByText('No notes yet.')).toBeVisible();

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

    // The form is cleared after saving.
    await expect(titleInput).toHaveValue('');
    await expect(noteInput).toHaveValue('');
  } finally {
    await app.close();
  }
});
