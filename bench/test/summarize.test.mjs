// Checks the benchmark summary: medians and ranges per task and approach, and totals over all tasks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadRecords, median, summarize, writeSummary } from '../summarize.mjs';
import { bench } from '../tasks.mjs';

function record(task, approach, run, values = {}) {
  return {
    task, approach, run, model: 'm', claudeVersion: 'v',
    wallMs: 10_000, toolCalls: 5, shellCommands: 3, driverCommands: 2, failedToolCalls: 0, blockedToolCalls: 0, testRuns: 1,
    inputTokens: 50_000, uncachedInputTokens: 5000, outputTokens: 1000, toolResultChars: 2000, costUsd: 0.1, otherScripts: [],
    firstTestRunPassed: true, testPasses: true, testChecksOutcome: true, appUnchanged: true,
    ...values,
  };
}

test('median handles odd and even counts', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('summarizes each task and approach, and adds up rounds over all tasks', () => {
  const records = [
    record('a', 'x', 1, { wallMs: 10_000 }), record('a', 'x', 2, { wallMs: 30_000, firstTestRunPassed: false }), record('a', 'x', 3, { wallMs: 20_000 }),
    record('b', 'x', 1, { wallMs: 1000 }), record('b', 'x', 2, { wallMs: 2000 }),
    record('a', 'y', 1, { costUsd: 0.2 }), record('b', 'y', 1, { costUsd: 0.3, testPasses: false }),
  ];
  const { json, markdown } = summarize(records);
  assert.deepEqual(json.tasks.a.x.wallMs, { median: 20_000, min: 10_000, max: 30_000, n: 3 });
  assert.equal(json.tasks.a.x.firstTestRunPassed, 2);
  assert.equal(json.tasks.a.x.runs, 3);
  // Round 3 has no run of task b, so only rounds 1 and 2 count: 11 s and 32 s.
  assert.deepEqual(json.allTasks.x.wallMs, { median: 21_500, min: 11_000, max: 32_000, n: 2 });
  assert.equal(json.allTasks.x.rounds, 2);
  assert.equal(json.allTasks.y.costUsd.median, 0.5);
  assert.equal(json.allTasks.y.testPasses, 1);
  assert.match(markdown, /^# Benchmark results/);
  assert.match(markdown, /## All tasks\n\n\| Metric \| x \| y \|/);
  assert.match(markdown, /\| Wall time \(seconds\) \| 20 \(10-30\) \| 10 \(10-10\) \|/);
  assert.match(markdown, /\| First test run passes \| 2 of 3 \| 1 of 1 \|/);
  assert.match(markdown, /## Task: b/);
});

test('reads records from task folders and from an older flat folder, and writes the summary files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rvdder-bench-summary-'));
  fs.mkdirSync(path.join(dir, 'tickets', 'rvdder-1.tests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'tickets', 'rvdder-1.json'), JSON.stringify(record('tickets', 'rvdder', 1)));
  fs.writeFileSync(path.join(dir, 'tickets', 'rvdder-1.transcript.jsonl'), '');
  fs.writeFileSync(path.join(dir, 'tickets', 'rvdder-1.tests', 'x.json'), '{}');
  const flat = record(undefined, 'playwright', 1, { testChecksNote: false });
  delete flat.task;
  delete flat.testChecksOutcome;
  fs.writeFileSync(path.join(dir, 'playwright-1.json'), JSON.stringify(flat));
  fs.writeFileSync(path.join(dir, 'playwright-1.transcript.jsonl'), '');
  const records = loadRecords(dir);
  assert.deepEqual(records.map(r => `${r.task}/${r.approach}`).sort(), ['notes/playwright', 'tickets/rvdder']);
  assert.equal(records.find(r => r.task === 'notes').testChecksOutcome, false);
  writeSummary(dir);
  assert.match(fs.readFileSync(path.join(dir, 'summary.md'), 'utf8'), /## Task: tickets/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8')).tasks.notes.playwright);
  // A second summary skips the summary files it wrote.
  assert.equal(loadRecords(dir).length, 2);
});

test('the committed results of the first comparison still load', () => {
  const records = loadRecords(path.join(bench, 'results', '2026-11-29'));
  assert.equal(records.length, 10);
  assert.ok(records.every(r => r.task === 'notes' && typeof r.testChecksOutcome === 'boolean'));
});

test('the committed results of the three-approach comparison load with every task and approach', () => {
  const records = loadRecords(path.join(bench, 'results', '2026-11-30'));
  assert.equal(records.length, 45);
  const { json } = summarize(records);
  assert.deepEqual(Object.keys(json.tasks).sort(), ['notes', 'preferences', 'tickets']);
  assert.deepEqual(Object.keys(json.allTasks).sort(), ['playwright', 'playwright-cli', 'rvdder']);
  assert.ok(Object.values(json.allTasks).every(entry => entry.rounds === 5));
});
