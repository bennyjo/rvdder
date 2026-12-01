// Checks the metrics that the benchmark reads from a Claude Code stream-json transcript.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { metrics, passed } from '../metrics.mjs';

let nextId = 0;
function call(name, input, result, isError = false) {
  const id = `toolu_${++nextId}`;
  return [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: result, is_error: isError }] } },
  ];
}

const transcript = [
  { type: 'system', subtype: 'init' },
  ...call('Read', { file_path: '/work/app/main.js' }, 'const x = 1'),
  ...call('Bash', { command: 'docker exec -d -w /work bench npx electron --remote-debugging-port=9222 app' }, ''),
  ...call('Bash', { command: 'docker exec -w /work bench playwright-cli attach --cdp=http://127.0.0.1:9222' }, 'Session created'),
  ...call('Bash', { command: 'docker exec -w /work bench sh -c \'rvdder click e9 && cat .rvdder/default/s.yml\'' }, 'Clicked e9'),
  ...call('Bash', { command: 'docker exec -w /work bench npx playwright cli snapshot' }, 'snapshot'),
  ...call('Bash', { command: 'docker exec -w /work bench cat tests/rvdder-default.spec.ts' }, 'spec'),
  ...call('Bash', { command: 'docker exec -w /work bench npx playwright test' }, '1 failed', true),
  ...call('Bash', { command: 'docker exec -w /work bench npx playwright test' }, '1 passed'),
  ...call('Bash', { command: 'ls' }, 'PreToolUse:Bash hook error: Blocked: run every shell command ...', true),
  ...call('Read', { file_path: '/etc/hosts' }, 'PreToolUse:Read hook error: Blocked: file tools ...', true),
  ...call('Bash', { command: 'docker exec -w /work bench false' }, 'Exit code 1', true),
  {
    type: 'result', subtype: 'success', is_error: false, num_turns: 12, duration_ms: 30_000, total_cost_usd: 0.12, result: 'tests/a.spec.ts',
    modelUsage: {
      a: { inputTokens: 10, cacheReadInputTokens: 1000, cacheCreationInputTokens: 100, outputTokens: 50 },
      b: { inputTokens: 5, outputTokens: 5 },
    },
  },
].map(message => JSON.stringify(message)).join('\n') + '\nnot json\n';

test('counts tool calls, failures, blocked calls, and test runs', () => {
  const result = metrics(transcript);
  assert.equal(result.toolCalls, 11);
  assert.equal(result.shellCommands, 9);
  assert.equal(result.blockedToolCalls, 2);
  // The failed test run and the failed `false`; blocked calls aren't failures.
  assert.equal(result.failedToolCalls, 2);
  assert.equal(result.testRuns, 2);
  assert.equal(result.firstTestRunPassed, false);
});

test('counts the commands that run Rvdder or Playwright\'s CLI', () => {
  // attach, rvdder click, and npx playwright cli. Not the app launch, and not a path that contains "rvdder".
  assert.equal(metrics(transcript).driverCommands, 3);
});

test('adds up tokens over models and reports the outcome', () => {
  const result = metrics(transcript);
  assert.equal(result.inputTokens, 1115);
  assert.equal(result.uncachedInputTokens, 115);
  assert.equal(result.outputTokens, 55);
  assert.equal(result.costUsd, 0.12);
  assert.equal(result.turns, 12);
  assert.equal(result.finished, true);
  assert.equal(result.finalMessage, 'tests/a.spec.ts');
  assert.ok(result.toolResultChars > 0);
});

test('an empty transcript gives zero counts and an unfinished run', () => {
  const result = metrics('');
  assert.equal(result.toolCalls, 0);
  assert.equal(result.firstTestRunPassed, false);
  assert.equal(result.finished, false);
});

test('a test run passes only when it succeeds and reports passed tests and no failed or flaky ones', () => {
  const run = (text, error = false) => passed({ error, text: JSON.stringify(text) });
  assert.equal(run('Running 1 test\n\n  1 passed (1.2s)'), true);
  // A count that starts a line, which JSON encoding puts right after the letter "n" of "\\n".
  assert.equal(run('Running 1 test\n1 passed'), true);
  assert.equal(run('\u001b[32m11 passed\u001b[39m'), true);
  // A pipe such as `| tail` hides the failure from the exit code.
  assert.equal(run('  1 failed\n  1 passed (2.0s)'), false);
  assert.equal(run('  1 flaky\n  2 passed'), false);
  assert.equal(run('  1 passed', true), false);
  assert.equal(run('Error: Cannot find module'), false);
  assert.equal(passed(undefined), false);
});

test('the first test run counts as passed only by that rule', () => {
  const piped = [
    ...call('Bash', { command: 'docker exec -w /work bench sh -c \'npx playwright test | tail -3\'' }, '  1 failed\n  [electron] tests/a.spec.ts'),
    ...call('Bash', { command: 'docker exec -w /work bench npx playwright test' }, '  1 passed'),
  ].map(message => JSON.stringify(message)).join('\n');
  assert.equal(metrics(piped).firstTestRunPassed, false);
  assert.equal(metrics(piped).testRuns, 2);
});
