import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';

let app: ElectronApplication;

test.beforeEach(async () => {
  app = await electron.launch({
    args: ['--no-sandbox', path.join(__dirname, '..', 'app')],
  });
});

test.afterEach(async () => {
  await app?.close();
});

test('creates a High-priority ticket with email updates on', async () => {
  const page = await app.firstWindow();
  await expect(page).toHaveTitle('Support tickets');

  await page.getByRole('textbox', { name: 'Summary' }).fill('Printer jam');
  await page.getByLabel('Priority').selectOption('high');
  await page.getByRole('checkbox', { name: 'Email me about updates' }).check();
  await page.getByRole('button', { name: 'Create ticket' }).click();

  const tickets = page.getByRole('list', { name: 'Open tickets' }).getByRole('listitem');
  await expect(tickets).toHaveCount(1);
  await expect(tickets.first()).toHaveText('#101 Printer jam - Priority: High - Email updates: on');
  await expect(page.getByText('No open tickets.')).toBeHidden();
});
