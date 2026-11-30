import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('creates a high-priority ticket with email updates and lists it', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Support tickets' })).toBeVisible();
    await expect(window.locator('#empty')).toBeVisible();

    await window.getByLabel('Summary').fill('Printer jam');
    await window.getByLabel('Priority').selectOption({ label: 'High' });
    await window.getByLabel('Email me about updates').check();
    await expect(window.getByLabel('Email me about updates')).toBeChecked();
    await window.getByRole('button', { name: 'Create ticket' }).click();

    const tickets = window.getByRole('list', { name: 'Open tickets' }).getByRole('listitem');
    await expect(tickets).toHaveCount(1);
    await expect(tickets.first()).toHaveText(
      /^#\d+ Printer jam - Priority: High - Email updates: on$/,
    );
    await expect(window.locator('#empty')).toBeHidden();
    await expect(window.locator('#summary-error')).toBeHidden();
  } finally {
    await app.close();
  }
});
