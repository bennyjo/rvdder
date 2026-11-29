#!/usr/bin/env node
// Runs the benchmark: a headless Claude Code agent does each task on its app with each approach, several
// times, and this script records what each run cost, checks the test that it left, and writes the summary.
// The agent runs on the host, but every command it runs goes to a Linux container with a virtual
// display, so no app window opens on the host. See bench/README.md.
//
// Usage: node bench/run.mjs [--runs 5] [--model claude-opus-5-5] [--tasks notes,preferences,tickets]
//          [--approaches playwright,playwright-cli,rvdder] [--out bench/results/<date>]
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { metrics } from './metrics.mjs';
import { writeSummary } from './summarize.mjs';
import { approaches as allApproaches, bench, checksOutcome, prompt, repo, selectTasks, tasks as allTasks } from './tasks.mjs';

const { values: options } = parseArgs({
  options: {
    runs: { type: 'string', default: '5' },
    model: { type: 'string', default: 'claude-opus-5-5' },
    tasks: { type: 'string', default: allTasks.map(task => task.name).join(',') },
    approaches: { type: 'string', default: allApproaches.join(',') },
    out: { type: 'string', default: path.join(bench, 'results', new Date().toISOString().slice(0, 10)) },
    'timeout-minutes': { type: 'string', default: '30' },
  },
});
const runs = Number(options.runs);
const tasks = selectTasks(options.tasks.split(','));
const approaches = options.approaches.split(',');
for (const approach of approaches) {
  if (!allApproaches.includes(approach))
    throw new Error(`Unknown approach "${approach}". Use one of: ${allApproaches.join(', ')}.`);
}
const outDir = path.resolve(options.out);
const image = 'rvdder-bench';
const container = 'bench';

function sh(command, args, opts = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...opts });
  if (opts.check !== false && result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result;
}

function hashTree(dir) {
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isFile())
      hash.update(name).update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}

function startContainer(work) {
  sh('docker', ['rm', '-f', container], { check: false });
  sh('docker', ['run', '-d', '--rm', '--init', '--name', container, '-v', `${work}:${work}`, image]);
  for (let i = 0; i < 50; i++) {
    if (sh('docker', ['exec', container, 'test', '-e', '/tmp/.X11-unix/X99'], { check: false }).status === 0)
      return;
    spawnSync('sleep', ['0.2']);
  }
  throw new Error('The virtual display in the container did not start.');
}

function stopContainer() {
  sh('docker', ['rm', '-f', container], { check: false });
}

/** Runs the agent and resolves with its stream-json transcript and the wall time. */
function runAgent(work, text) {
  const settings = JSON.stringify({
    hooks: { PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: `node ${JSON.stringify(path.join(bench, 'guard.mjs'))} ${JSON.stringify(work)}` }] }] },
  });
  const args = [
    '-p', text,
    '--model', options.model,
    '--setting-sources', 'project',
    '--settings', settings,
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--permission-mode', 'dontAsk',
    '--tools', 'Bash,Read,Write,Edit,Glob,Grep',
    '--allowedTools', 'Bash(docker exec:*)', 'Read', 'Write', 'Edit', 'Glob', 'Grep',
    '--no-session-persistence',
    '--output-format', 'stream-json', '--verbose',
  ];
  // Drop the variables that tie a nested Claude Code process to the session that started it.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key === 'CLAUDE_CONFIG_DIR' || !/^(CLAUDE|ANTHROPIC_MODEL)/.test(key)));
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn('claude', args, { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => stdout += chunk);
    child.stderr.on('data', chunk => stderr += chunk);
    const timer = setTimeout(() => child.kill('SIGTERM'), Number(options['timeout-minutes']) * 60_000);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ transcript: stdout, stderr, code, wallMs: Date.now() - started });
    });
  });
}

/** Checks what the run left behind, in a fresh container. */
function verify(task, work, appHash) {
  const testsDir = path.join(work, 'tests');
  const testFiles = fs.existsSync(testsDir) ? fs.readdirSync(testsDir, { recursive: true }).filter(name => /\.(spec|test)\.[cm]?[jt]s$/.test(name)) : [];
  const ignored = new Set(['node_modules', 'app', 'tests', 'test-results', 'playwright-report', '.rvdder', '.playwright-cli', '.claude']);
  const scripts = fs.readdirSync(work, { recursive: true })
    .filter(name => !ignored.has(name.split(path.sep)[0]) && /\.[cm]?[jt]s$/.test(name) && name !== 'playwright.config.ts');
  startContainer(work);
  sh('docker', ['exec', '-w', work, container, 'rm', '-rf', 'test-results', 'playwright-report'], { check: false });
  const test = sh('docker', ['exec', '-w', work, container, 'timeout', '180', 'npx', 'playwright', 'test'], { check: false });
  stopContainer();
  const specs = testFiles.map(name => fs.readFileSync(path.join(testsDir, name), 'utf8')).join('\n');
  return {
    testFiles,
    testPasses: testFiles.length > 0 && test.status === 0,
    testChecksOutcome: checksOutcome(task, specs),
    testOutput: (test.stdout + test.stderr).trim().split('\n').slice(-15).join('\n'),
    appUnchanged: hashTree(path.join(work, 'app')) === appHash,
    otherScripts: scripts,
  };
}

/** Replaces machine-specific paths in the recorded output. */
function sanitize(text, work) {
  // Claude Code names the project's data folder after its path, with each other character as a dash.
  const encoded = work.replace(/[^a-zA-Z0-9]/g, '-');
  const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  return text.replaceAll(work, '/work').replaceAll(encoded, '-work').replaceAll(config, '~/.claude').replaceAll(os.homedir(), '~');
}

async function runOne(task, approach, n, claudeVersion) {
  const dir = path.join(outDir, task.name);
  const id = `${approach}-${n}`;
  const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `rvdder-bench-${task.name}-${id}-`)));
  const appDir = path.join(repo, task.app);
  fs.cpSync(appDir, path.join(work, 'app'), { recursive: true });
  for (const file of ['package.json', 'playwright.config.ts'])
    fs.copyFileSync(path.join(bench, 'project', file), path.join(work, file));
  fs.symlinkSync('/opt/project/node_modules', path.join(work, 'node_modules'));
  process.stdout.write(`${task.name}/${id}: running the agent... `);
  startContainer(work);
  const text = prompt(task.name, approach, work);
  const agent = await runAgent(work, text);
  stopContainer();
  const record = {
    id, task: task.name, approach, run: n, model: options.model, claudeVersion, date: new Date().toISOString(),
    wallMs: agent.wallMs, exitCode: agent.code,
    ...metrics(agent.transcript),
    ...verify(task, work, hashTree(appDir)),
  };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.transcript.jsonl`), sanitize(agent.transcript, work));
  fs.writeFileSync(path.join(dir, `${id}.prompt.md`), sanitize(text, work));
  if (agent.stderr.trim())
    fs.writeFileSync(path.join(dir, `${id}.stderr.txt`), sanitize(agent.stderr, work));
  if (fs.existsSync(path.join(work, 'tests')))
    fs.cpSync(path.join(work, 'tests'), path.join(dir, `${id}.tests`), { recursive: true });
  // The record goes last: a run whose record exists is complete, and a later call with the same --out skips it.
  fs.writeFileSync(path.join(dir, `${id}.json`), sanitize(JSON.stringify(record, null, 2), work) + '\n');
  console.log(`${Math.round(record.wallMs / 1000)} s, ${record.toolCalls} tool calls, test ${record.testPasses ? 'passes' : 'fails'}`);
  fs.rmSync(work, { recursive: true, force: true });
}

async function main() {
  // Build every prompt once before starting, so a missing file fails now rather than after hours of runs.
  for (const task of tasks) {
    for (const approach of approaches)
      prompt(task.name, approach, '/work');
  }
  sh('docker', ['build', '-q', '-f', path.join(bench, 'Dockerfile'), '-t', image, repo]);
  fs.mkdirSync(outDir, { recursive: true });
  const claudeVersion = sh('claude', ['--version']).stdout.trim();
  // Interleave the tasks and approaches, so a slow period affects all of them.
  for (let n = 1; n <= runs; n++) {
    for (const task of tasks) {
      for (const approach of approaches) {
        if (fs.existsSync(path.join(outDir, task.name, `${approach}-${n}.json`)))
          continue;
        await runOne(task, approach, n, claudeVersion);
      }
    }
  }
  console.log(writeSummary(outDir));
  console.log(`Results: ${outDir}, with the tables above in summary.md and the numbers in summary.json.`);
}

// Remove the container however the script ends.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopContainer();
    process.exit(128 + os.constants.signals[signal]);
  });
}
try {
  await main();
} finally {
  stopContainer();
}
