import { test, expect, _electron as electron } from '@playwright/test';
import path from 'node:path';

test('creates a High-priority ticket with email updates on', async ({}, testInfo) => {
  // A fresh user-data folder, so the test doesn't depend on, or change, the app's real data.
  const userDataDir = testInfo.outputPath('user-data');
  const appDir = path.join(__dirname, '..', 'app');
  const app = await electron.launch({ args: [`--user-data-dir=${userDataDir}`, appDir] });
  try {
    const window = await app.firstWindow();

    const tickets = window.getByRole('list', { name: 'Open tickets' });
    await expect(tickets.getByRole('listitem')).toHaveCount(0);

    await window.getByRole('textbox', { name: 'Summary' }).fill('Printer jam');
    await window.getByLabel('Priority').selectOption('High');
    await window.getByRole('checkbox', { name: 'Email me about updates' }).check();
    await window.getByRole('button', { name: 'Create ticket' }).click();

    const items = tickets.getByRole('listitem');
    await expect(items).toHaveCount(1);
    const ticket = items.filter({ hasText: 'Printer jam' });
    await expect(ticket).toHaveCount(1);
    await expect(ticket).toContainText('Priority: High');
    await expect(ticket).toContainText('Email updates: on');
    await expect(window.getByText('No open tickets.')).toBeHidden();
  } finally {
    await app.close();
  }
});
