import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('creates a high-priority ticket with email updates', async () => {
  const app = await electron.launch({
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();

    await window.getByRole('textbox', { name: 'Summary' }).fill('Printer jam');
    await window.getByRole('combobox', { name: 'Priority' }).selectOption({ label: 'High' });
    await window.getByRole('checkbox', { name: 'Email me about updates' }).check();
    await window.getByRole('button', { name: 'Create ticket' }).click();

    const tickets = window.getByRole('list', { name: 'Open tickets' }).getByRole('listitem');
    await expect(tickets).toHaveCount(1);
    await expect(tickets.first()).toHaveText(
      /^#\d+ Printer jam - Priority: High - Email updates: on$/,
    );
    await expect(window.getByText('No open tickets.')).toBeHidden();
  } finally {
    await app.close();
  }
});
