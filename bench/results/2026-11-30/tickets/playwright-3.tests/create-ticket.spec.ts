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

test('creates a High priority ticket with email updates and lists it', async () => {
  const window = await app.firstWindow();
  await expect(window.getByRole('heading', { name: 'Support tickets' })).toBeVisible();
  await expect(window.locator('#empty')).toBeVisible();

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
  await expect(ticket.locator('strong')).toHaveText(/^#\d+ Printer jam$/);
  await expect(window.locator('#empty')).toBeHidden();
  await expect(window.locator('#summary-error')).toBeHidden();

  // Form resets after creation.
  await expect(window.getByLabel('Summary')).toHaveValue('');
  await expect(window.getByLabel('Priority')).toHaveValue('normal');
  await expect(window.getByLabel('Email me about updates')).not.toBeChecked();
});
