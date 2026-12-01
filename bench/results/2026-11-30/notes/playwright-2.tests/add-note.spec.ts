import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('adding a note shows it in the saved notes list', async () => {
  const args = [path.join(__dirname, '..', 'app')];
  // Electron's Chromium sandbox can't run as root inside containers.
  if (process.platform === 'linux') args.unshift('--no-sandbox');

  const app = await electron.launch({ args });
  try {
    const window = await app.firstWindow();

    const savedNotes = window.getByRole('list', { name: 'Saved notes' });
    await expect(window.locator('#empty')).toBeVisible();
    await expect(savedNotes.getByRole('listitem')).toHaveCount(0);

    const titleInput = window.getByRole('textbox', { name: 'Title', exact: true });
    const noteInput = window.getByRole('textbox', { name: 'Note', exact: true });

    await titleInput.fill('Groceries');
    await noteInput.fill('Milk, eggs');
    await window.getByRole('button', { name: 'Add note' }).click();

    const item = savedNotes.getByRole('listitem');
    await expect(item).toHaveCount(1);
    await expect(item.locator('strong')).toHaveText('Groceries');
    await expect(item).toHaveText('Groceries - Milk, eggs');
    await expect(window.locator('#empty')).toBeHidden();

    // Form is cleared after saving.
    await expect(titleInput).toHaveValue('');
    await expect(noteInput).toHaveValue('');
  } finally {
    await app.close();
  }
});
