import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('create a High priority ticket with email updates', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Support tickets' })).toBeVisible();
    await expect(window.getByText('No open tickets.')).toBeVisible();

    await window.getByLabel('Summary').fill('Printer jam');
    await window.getByLabel('Priority').selectOption({ label: 'High' });
    await window.getByLabel('Email me about updates').check();
    await expect(window.getByLabel('Email me about updates')).toBeChecked();
    await window.getByRole('button', { name: 'Create ticket' }).click();

    const list = window.getByRole('list', { name: 'Open tickets' });
    const items = list.getByRole('listitem');
    await expect(items).toHaveCount(1);
    const ticket = items.filter({ hasText: 'Printer jam' });
    await expect(ticket).toHaveText(/^#\d+ Printer jam - Priority: High - Email updates: on$/);
    await expect(window.getByText('No open tickets.')).toBeHidden();
    await expect(window.locator('#summary-error')).toBeHidden();

    // Form resets after creation.
    await expect(window.getByLabel('Summary')).toHaveValue('');
    await expect(window.getByLabel('Priority')).toHaveValue('normal');
    await expect(window.getByLabel('Email me about updates')).not.toBeChecked();
  } finally {
    await app.close();
  }
});
