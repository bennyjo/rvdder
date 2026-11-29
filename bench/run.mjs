#!/usr/bin/env node
// Runs the benchmark: a headless Claude Code agent does the same task on the sample app with plain
// Playwright and with Rvdder, several times each, and this script records what each run cost.
// The agent runs on the host, but every command it runs goes to a Linux container with a virtual
// display, so no app window opens on the host. See bench/README.md.
//
// Usage: node bench/run.mjs [--runs 3] [--model claude-opus-5-5] [--approaches playwright,rvdder] [--out bench/results/<date>]
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { metrics } from './metrics.mjs';

const bench = path.dirname(fileURLToPath(import.meta.url));
const repo = path.dirname(bench);
const { values: options } = parseArgs({
  options: {
    runs: { type: 'string', default: '3' },
    model: { type: 'string', default: 'claude-opus-5-5' },
    approaches: { type: 'string', default: 'playwright,rvdder' },
    out: { type: 'string', default: path.join(bench, 'results', new Date().toISOString().slice(0, 10)) },
    'timeout-minutes': { type: 'string', default: '30' },
  },
});
const runs = Number(options.runs);
const approaches = options.approaches.split(',');
const outDir = path.resolve(options.out);
const image = 'rvdder-bench';
const container = 'bench';

function sh(command, args, opts = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...opts });
  if (opts.check !== false && result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result;
}

/** The README's agent quick start and command table: what a user would point their agent at. */
function rvdderDocs() {
  const readme = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
  const start = readme.indexOf('## Agent quick start');
  const end = readme.indexOf('\n## How it works');
  return readme.slice(start, end).trim();
}

function prompt(approach, work) {
  const tool = fs.readFileSync(path.join(bench, 'prompts', `${approach}.md`), 'utf8').replace('{{RVDDER_DOCS}}', () => rvdderDocs());
  return fs.readFileSync(path.join(bench, 'prompts', 'task.md'), 'utf8')
    .replaceAll('{{WORK}}', work)
    .replace('{{TOOL}}', () => tool.trim());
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
function verify(work, appHash) {
  const testsDir = path.join(work, 'tests');
  const testFiles = fs.existsSync(testsDir) ? fs.readdirSync(testsDir, { recursive: true }).filter(name => /\.(spec|test)\.[cm]?[jt]s$/.test(name)) : [];
  const ignored = new Set(['node_modules', 'app', 'tests', 'test-results', 'playwright-report', '.rvdder', '.claude']);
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
    testChecksNote: /expect\s*\(/.test(specs) && specs.includes('Groceries'),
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

async function main() {
  sh('docker', ['build', '-q', '-f', path.join(bench, 'Dockerfile'), '-t', image, repo]);
  fs.mkdirSync(outDir, { recursive: true });
  const appHash = hashTree(path.join(repo, 'fixtures', 'sample-app'));
  const claudeVersion = sh('claude', ['--version']).stdout.trim();
  // Alternate the approaches, so a slow period affects both of them.
  for (let n = 1; n <= runs; n++) {
    for (const approach of approaches) {
      const id = `${approach}-${n}`;
      const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `rvdder-bench-${id}-`)));
      fs.cpSync(path.join(repo, 'fixtures', 'sample-app'), path.join(work, 'app'), { recursive: true });
      for (const file of ['package.json', 'playwright.config.ts'])
        fs.copyFileSync(path.join(bench, 'project', file), path.join(work, file));
      fs.symlinkSync('/opt/project/node_modules', path.join(work, 'node_modules'));
      process.stdout.write(`${id}: running the agent... `);
      startContainer(work);
      const text = prompt(approach, work);
      const agent = await runAgent(work, text);
      stopContainer();
      const record = {
        id, approach, run: n, model: options.model, claudeVersion, date: new Date().toISOString(),
        wallMs: agent.wallMs, exitCode: agent.code,
        ...metrics(agent.transcript),
        ...verify(work, appHash),
      };
      fs.writeFileSync(path.join(outDir, `${id}.json`), sanitize(JSON.stringify(record, null, 2), work) + '\n');
      fs.writeFileSync(path.join(outDir, `${id}.transcript.jsonl`), sanitize(agent.transcript, work));
      fs.writeFileSync(path.join(outDir, `${id}.prompt.md`), sanitize(text, work));
      if (agent.stderr.trim())
        fs.writeFileSync(path.join(outDir, `${id}.stderr.txt`), sanitize(agent.stderr, work));
      if (fs.existsSync(path.join(work, 'tests')))
        fs.cpSync(path.join(work, 'tests'), path.join(outDir, `${id}.tests`), { recursive: true });
      console.log(`${Math.round(record.wallMs / 1000)} s, ${record.toolCalls} tool calls, test ${record.testPasses ? 'passes' : 'fails'}`);
      fs.rmSync(work, { recursive: true, force: true });
    }
  }
  console.log(`Results: ${outDir}. Run "node bench/summarize.mjs ${path.relative(process.cwd(), outDir)}" for the table.`);
}

await main();
