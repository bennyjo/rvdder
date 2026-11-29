#!/usr/bin/env node
// Prints a Markdown table of the median and range of each metric, per approach, from a results folder.
// Usage: node bench/summarize.mjs bench/results/<date>
import fs from 'node:fs';
import path from 'node:path';
import { metrics } from './metrics.mjs';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node bench/summarize.mjs <results folder>');
  process.exit(2);
}
const records = fs.readdirSync(dir)
  .filter(name => /^[a-z]+-\d+\.json$/.test(name))
  .map(name => {
    // Read the metrics from the transcript again, so a change to their definitions applies to earlier results.
    const record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const transcript = fs.readFileSync(path.join(dir, name.replace(/\.json$/, '.transcript.jsonl')), 'utf8');
    return { ...record, ...metrics(transcript) };
  });
const approaches = [...new Set(records.map(record => record.approach))].sort();

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const format = {
  seconds: value => `${Math.round(value / 1000)}`,
  count: value => `${Math.round(value * 10) / 10}`,
  thousands: value => `${Math.round(value / 1000)}k`,
  usd: value => `$${value.toFixed(2)}`,
};

const rows = [
  ['Wall time (seconds)', record => record.wallMs, format.seconds],
  ['Tool calls', record => record.toolCalls, format.count],
  ['Shell commands', record => record.shellCommands, format.count],
  ['Failed tool calls', record => record.failedToolCalls, format.count],
  ['Calls blocked by the benchmark guard', record => record.blockedToolCalls, format.count],
  ['Test runs', record => record.testRuns, format.count],
  ['Input tokens, including cache reads', record => record.inputTokens, format.thousands],
  ['Input tokens, excluding cache reads', record => record.uncachedInputTokens, format.thousands],
  ['Output tokens', record => record.outputTokens, format.thousands],
  ['Cost (USD, list price)', record => record.costUsd, format.usd],
  ['Helper scripts left outside `tests/`', record => record.otherScripts.length, format.count],
];
const counts = [
  ['First test run passes', record => record.firstTestRunPassed],
  ['Final test passes in a fresh container', record => record.testPasses],
  ['Test asserts that the note appears', record => record.testChecksNote],
  ['App code unchanged', record => record.appUnchanged],
];

const lines = [`| Metric | ${approaches.join(' | ')} |`, `|---|${approaches.map(() => '---').join('|')}|`];
for (const [label, value, show] of rows) {
  const cells = approaches.map(approach => {
    const values = records.filter(record => record.approach === approach).map(value);
    return `${show(median(values))} (${show(Math.min(...values))}-${show(Math.max(...values))})`;
  });
  lines.push(`| ${label} | ${cells.join(' | ')} |`);
}
for (const [label, value] of counts) {
  const cells = approaches.map(approach => {
    const group = records.filter(record => record.approach === approach);
    return `${group.filter(value).length} of ${group.length}`;
  });
  lines.push(`| ${label} | ${cells.join(' | ')} |`);
}
const models = [...new Set(records.map(record => `${record.model}, ${record.claudeVersion}`))];
console.log(lines.join('\n'));
const perApproach = [...new Set(approaches.map(approach => records.filter(record => record.approach === approach).length))];
console.log(`\nMedian (range) of ${perApproach.join(' or ')} runs per approach. Model and agent: ${models.join('; ')}.`);
