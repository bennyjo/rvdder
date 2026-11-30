import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('create a High priority ticket with email updates', async () => {
  const app = await electron.launch({
    args: [path.join(__dirname, '..', 'app')],
  });
  try {
    const window = await app.firstWindow();
    await expect(window.getByRole('heading', { name: 'Support tickets' })).toBeVisible();

    const list = window.getByRole('list', { name: 'Open tickets' });
    await expect(list.getByRole('listitem')).toHaveCount(0);
    await expect(window.getByText('No open tickets.')).toBeVisible();

    await window.getByLabel('Summary').fill('Printer jam');
    await window.getByLabel('Priority').selectOption({ label: 'High' });
    await window.getByLabel('Email me about updates').check();
    await expect(window.getByLabel('Email me about updates')).toBeChecked();
    await window.getByRole('button', { name: 'Create ticket' }).click();

    const items = list.getByRole('listitem');
    await expect(items).toHaveCount(1);
    await expect(items.first()).toHaveText(
      /^#\d+ Printer jam - Priority: High - Email updates: on$/,
    );
    await expect(window.getByText('No open tickets.')).toBeHidden();
    await expect(window.locator('#summary-error')).toBeHidden();
  } finally {
    await app.close();
  }
});
