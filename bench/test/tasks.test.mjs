// Checks the benchmark's tasks, apps, and prompts without starting an app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { approaches, checksOutcome, playwrightCliDocs, prompt, repo, selectTasks, tasks } from '../tasks.mjs';

test('each task has a prompt and an app whose files exist', () => {
  for (const task of tasks) {
    const app = path.join(repo, task.app);
    const { main } = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));
    assert.ok(fs.existsSync(path.join(app, main)), `${task.name}: ${main}`);
    for (const html of fs.readdirSync(app).filter(name => name.endsWith('.html'))) {
      const source = fs.readFileSync(path.join(app, html), 'utf8');
      for (const [, file] of source.matchAll(/(?:src|href)="\.\/([^"]+)"/g))
        assert.ok(fs.existsSync(path.join(app, file)), `${task.name}: ${html} refers to ${file}`);
    }
  }
});

test('the prompts fill every placeholder, and differ only in the tool paragraph', () => {
  for (const task of tasks) {
    const prompts = approaches.map(approach => prompt(task.name, approach, '/tmp/w'));
    for (const text of prompts) {
      assert.doesNotMatch(text, /\{\{(WORK|TASK|TOOL|RVDDER_DOCS|PLAYWRIGHT_CLI_DOCS|PLAYWRIGHT_VERSION)\}\}/);
      assert.ok(text.includes('docker exec -w /tmp/w bench <command>'));
      assert.ok(text.includes(fs.readFileSync(path.join(repo, 'bench', 'tasks', `${task.name}.md`), 'utf8').trim()));
    }
    const head = prompts[0].slice(0, prompts[0].indexOf('Use '));
    const tail = prompts[0].slice(prompts[0].lastIndexOf('\n\nWhen you\'re done'));
    for (const text of prompts) {
      assert.ok(text.startsWith(head));
      assert.ok(text.endsWith(tail));
    }
  }
});

test('each approach gets its own documentation', () => {
  const [playwright, cli, rvdder] = approaches.map(approach => prompt('notes', approach, '/w'));
  assert.match(playwright, /_electron/);
  assert.match(cli, /playwright-cli attach --cdp=http:\/\/127\.0\.0\.1:9222/);
  assert.match(cli, /docker exec -d -w \/w bench npx electron --no-sandbox --remote-debugging-port=9222 app/);
  assert.match(cli, /Playwright 1\.\d+\.\d+/);
  assert.ok(cli.includes(playwrightCliDocs()));
  assert.doesNotMatch(cli, /^---\nname: playwright-cli/m);
  assert.match(rvdder, /## Agent quick start/);
  assert.match(rvdder, /## Commands/);
});

test('rejects unknown tasks and approaches', () => {
  assert.throws(() => selectTasks(['nope']), /Unknown task "nope"/);
  assert.throws(() => prompt('notes', 'nope', '/w'), /Unknown approach "nope"/);
});

test('a test checks the outcome only when it asserts and names every expected value', () => {
  const [, , tickets] = tasks;
  assert.equal(checksOutcome(tickets, `await expect(item).toContainText('Printer jam'); // Priority: High`), true);
  assert.equal(checksOutcome(tickets, `await page.fill('#summary', 'Printer jam'); // high`), false);
  assert.equal(checksOutcome(tickets, `await expect(item).toContainText('Printer jam');`), false);
});
