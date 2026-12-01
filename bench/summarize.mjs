#!/usr/bin/env node
// Summarizes a results folder: the median and range of each metric, per task and approach, and over all tasks.
// Writes summary.md and summary.json into the folder, and prints the Markdown.
// Usage: node bench/summarize.mjs bench/results/<date>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { metrics } from './metrics.mjs';

/** Reads every run record in the folder and its subfolders, with metrics read again from its transcript. */
export function loadRecords(dir) {
  return fs.readdirSync(dir, { recursive: true })
    .filter(name => name.endsWith('.json') && !/(^|[/\\])summary\.json$/.test(name) && !/\.tests[/\\]/.test(name))
    .map(name => {
      const record = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      const transcriptFile = path.join(dir, name.replace(/\.json$/, '.transcript.jsonl'));
      if (!record.approach || !fs.existsSync(transcriptFile))
        return undefined;
      // Read the metrics from the transcript again, so a change to their definitions applies to earlier results.
      const transcript = fs.readFileSync(transcriptFile, 'utf8');
      // Results from before the benchmark had several tasks hold only the notes task.
      return { task: 'notes', testChecksOutcome: record.testChecksNote, ...record, ...metrics(transcript) };
    })
    .filter(Boolean);
}

export function median(values) {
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

/** Metrics with a value per run: [key, label, value, format]. */
const measures = [
  ['wallMs', 'Wall time (seconds)', record => record.wallMs, format.seconds],
  ['toolCalls', 'Tool calls', record => record.toolCalls, format.count],
  ['shellCommands', 'Shell commands', record => record.shellCommands, format.count],
  ['driverCommands', 'Rvdder or Playwright CLI commands', record => record.driverCommands, format.count],
  ['failedToolCalls', 'Failed tool calls', record => record.failedToolCalls, format.count],
  ['blockedToolCalls', 'Calls blocked by the benchmark guard', record => record.blockedToolCalls, format.count],
  ['testRuns', 'Test runs', record => record.testRuns, format.count],
  ['inputTokens', 'Input tokens, including cache reads', record => record.inputTokens, format.thousands],
  ['uncachedInputTokens', 'Input tokens, excluding cache reads', record => record.uncachedInputTokens, format.thousands],
  ['outputTokens', 'Output tokens', record => record.outputTokens, format.thousands],
  ['toolResultChars', 'Characters of tool output', record => record.toolResultChars, format.thousands],
  ['costUsd', 'Cost (USD, list price)', record => record.costUsd, format.usd],
  ['otherScripts', 'Helper scripts left outside `tests/`', record => record.otherScripts?.length ?? 0, format.count],
];
/** Metrics that hold or don't for each run: [key, label, test]. */
const outcomes = [
  ['firstTestRunPassed', 'First test run passes', record => record.firstTestRunPassed],
  ['testPasses', 'Final test passes in a fresh container', record => record.testPasses],
  ['testChecksOutcome', 'Test asserts the expected outcome', record => record.testChecksOutcome],
  ['appUnchanged', 'App code unchanged', record => record.appUnchanged],
];
/** The measures that add up over the tasks of one round of runs, for the all-tasks table. */
const additive = new Set(['wallMs', 'toolCalls', 'inputTokens', 'uncachedInputTokens', 'outputTokens', 'costUsd']);

/** The median, range, and count of the values, skipping missing ones, such as the cost of a run that the timeout killed. */
function stats(all) {
  const values = all.filter(Number.isFinite);
  return values.length ? { median: median(values), min: Math.min(...values), max: Math.max(...values), n: values.length } : undefined;
}

function cell(stat, show) {
  return stat ? `${show(stat.median)} (${show(stat.min)}-${show(stat.max)})` : '-';
}

function table(approaches, rows) {
  return [`| Metric | ${approaches.join(' | ')} |`, `|---|${approaches.map(() => '---').join('|')}|`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
}

/** Returns the summary of these records as JSON-ready data and as Markdown. */
export function summarize(records) {
  const tasks = [...new Set(records.map(record => record.task))].sort();
  const approaches = [...new Set(records.map(record => record.approach))].sort();
  const json = { tasks: {}, allTasks: {} };
  const sections = [];

  for (const task of tasks) {
    json.tasks[task] = {};
    for (const approach of approaches) {
      const group = records.filter(record => record.task === task && record.approach === approach);
      const entry = { runs: group.length };
      for (const [key, , value] of measures)
        entry[key] = stats(group.map(value));
      for (const [key, , test] of outcomes)
        entry[key] = group.filter(test).length;
      json.tasks[task][approach] = entry;
    }
    const rows = [
      ...measures.map(([key, label, , show]) => [label, ...approaches.map(approach => cell(json.tasks[task][approach][key], show))]),
      ...outcomes.map(([key, label]) => [label, ...approaches.map(approach => `${json.tasks[task][approach][key]} of ${json.tasks[task][approach].runs}`)]),
    ];
    sections.push(`## Task: ${task}\n\n${table(approaches, rows)}`);
  }

  // Over all tasks: add up each round's runs of every task, then take the median and range of the rounds.
  // A round counts only when it has a run of every task.
  for (const approach of approaches) {
    const group = records.filter(record => record.approach === approach);
    const rounds = [...new Set(group.map(record => record.run))]
      .map(run => group.filter(record => record.run === run))
      .filter(round => tasks.every(task => round.some(record => record.task === task)));
    const entry = { rounds: rounds.length, runs: group.length };
    for (const [key, , value] of measures.filter(([key]) => additive.has(key)))
      entry[key] = stats(rounds.map(round => round.reduce((total, record) => total + value(record), 0)));
    for (const [key, , test] of outcomes)
      entry[key] = group.filter(test).length;
    json.allTasks[approach] = entry;
  }
  const allRows = [
    ...measures.filter(([key]) => additive.has(key)).map(([key, label, , show]) => [label, ...approaches.map(approach => cell(json.allTasks[approach][key], show))]),
    ...outcomes.map(([key, label]) => [label, ...approaches.map(approach => `${json.allTasks[approach][key]} of ${json.allTasks[approach].runs}`)]),
  ];

  const models = [...new Set(records.map(record => `${record.model}, ${record.claudeVersion}`))];
  const perGroup = [...new Set(tasks.flatMap(task => approaches.map(approach => json.tasks[task][approach].runs)))].sort((a, b) => a - b);
  json.models = models;
  const markdown = [
    '# Benchmark results',
    `Tasks: ${tasks.join(', ')}. Approaches: ${approaches.join(', ')}. Runs per task and approach: ${perGroup.join(' or ')}. Model and agent: ${models.join('; ')}.`,
    'Each cell is the median (range) of the runs. The all-tasks table adds up one run of each task per round, then takes the median (range) of the rounds.',
    `## All tasks\n\n${table(approaches, allRows)}`,
    ...sections,
  ].join('\n\n');
  return { json, markdown: markdown + '\n' };
}

/** Summarizes the folder, writes summary.md and summary.json into it, and returns the Markdown. */
export function writeSummary(dir) {
  const records = loadRecords(dir);
  if (!records.length)
    throw new Error(`No run records in ${dir}.`);
  const { json, markdown } = summarize(records);
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(json, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'summary.md'), markdown);
  return markdown;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: node bench/summarize.mjs <results folder>');
    process.exit(2);
  }
  console.log(writeSummary(dir));
}
