// Checks that the benchmark guard lets only container commands and project-folder file tools through.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { bench } from '../tasks.mjs';

const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rvdder-bench-guard-')));

function decision(tool, input) {
  const result = spawnSync(process.execPath, [path.join(bench, 'guard.mjs'), work], { input: JSON.stringify({ tool_name: tool, tool_input: input }), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : 'allow';
}

const bash = command => decision('Bash', { command });

test('allows a single docker exec into the bench container', () => {
  assert.equal(bash(`docker exec -w ${work} bench rvdder open app`), 'allow');
  assert.equal(bash(`docker exec -w ${work} bench sh -c 'rvdder click e9 && rvdder snapshot'`), 'allow');
  assert.equal(bash(`docker exec -e FOO=1 -w ${work} bench npx playwright test`), 'allow');
});

test('allows a detached docker exec, which starts the app for Playwright\'s CLI', () => {
  assert.equal(bash(`docker exec -d -w ${work} bench npx electron --remote-debugging-port=9222 app`), 'allow');
  assert.equal(bash(`docker exec -w ${work} -d bench npx electron app`), 'allow');
});

test('blocks commands that would run on the host', () => {
  for (const command of [
    'npx electron app',
    `docker exec -w ${work} bench ls; rm -rf ~`,
    `docker exec -w ${work} bench ls && ls`,
    `docker exec -w ${work} bench $(whoami)`,
    `docker exec -w ${work} other ls`,
    `docker exec -it -w ${work} bench sh`,
    `docker exec -w ${work} bench`,
    'docker run --rm node ls',
  ])
    assert.equal(bash(command), 'deny', command);
});

test('limits the file tools to the project folder', () => {
  assert.equal(decision('Read', { file_path: path.join(work, 'app', 'main.js') }), 'allow');
  assert.equal(decision('Write', { file_path: path.join(work, 'tests', 'new', 'a.spec.ts') }), 'allow');
  assert.equal(decision('Grep', { pattern: 'x' }), 'allow');
  assert.equal(decision('Read', { file_path: '/etc/passwd' }), 'deny');
  assert.equal(decision('Edit', { file_path: path.join(work, '..', 'x.js') }), 'deny');
  assert.equal(decision('WebFetch', { url: 'https://example.com' }), 'deny');
});
