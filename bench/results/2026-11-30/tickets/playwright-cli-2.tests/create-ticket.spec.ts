import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('creates a High priority ticket with email updates on', async () => {
  const app = await electron.launch({
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
  try {
    const page = await app.firstWindow();
    await expect(page).toHaveTitle('Support tickets');

    await page.getByRole('textbox', { name: 'Summary' }).fill('Printer jam');
    await page.getByLabel('Priority').selectOption({ label: 'High' });
    await page.getByRole('checkbox', { name: 'Email me about updates' }).check();
    await page.getByRole('button', { name: 'Create ticket' }).click();

    const tickets = page.getByRole('list', { name: 'Open tickets' }).getByRole('listitem');
    await expect(tickets).toHaveCount(1);
    const ticket = tickets.filter({ hasText: 'Printer jam' });
    await expect(ticket).toHaveText(/^#\d+ Printer jam - Priority: High - Email updates: on$/);
    await expect(page.getByText('No open tickets.')).toBeHidden();
  } finally {
    await app.close();
  }
});
