// The benchmark's tasks and approaches, and the prompt that each run gets. See bench/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const bench = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.dirname(bench);

/**
 * Each task names the app that the run copies into `app/`, and the patterns that the test it leaves must
 * contain, besides an `expect(` call, to count as checking the task's outcome.
 */
export const tasks = [
  { name: 'notes', app: 'fixtures/sample-app', checks: [/Groceries/] },
  { name: 'preferences', app: 'fixtures/preferences-app', checks: [/Ada Lovelace/] },
  { name: 'tickets', app: 'fixtures/tickets-app', checks: [/Printer jam/, /high/i] },
];

/** Each approach is a tool paragraph in `prompts/<name>.md`; the rest of the prompt is the same. */
export const approaches = ['playwright', 'playwright-cli', 'rvdder'];

/** The README's agent quick start and command table: what a user would point their agent at. */
export function rvdderDocs() {
  const readme = fs.readFileSync(path.join(repo, 'README.md'), 'utf8');
  const start = readme.indexOf('## Agent quick start');
  const end = readme.indexOf('\n## How it works');
  if (start < 0 || end < start)
    throw new Error('README.md has no "Agent quick start" section followed by "How it works".');
  return readme.slice(start, end).trim();
}

/** The version of `playwright-core` that the container installs, from the benchmark project's package.json. */
export function playwrightVersion() {
  return JSON.parse(fs.readFileSync(path.join(bench, 'project', 'package.json'), 'utf8')).devDependencies['playwright-core'];
}

/**
 * The agent skill that comes with Playwright's CLI, without its front matter: what `playwright-cli install
 * --skills` gives an agent. It's read from this repository's `playwright-core`, which must be the version
 * that the container installs.
 */
export function playwrightCliDocs() {
  const core = path.join(repo, 'node_modules', 'playwright-core');
  const { version } = JSON.parse(fs.readFileSync(path.join(core, 'package.json'), 'utf8'));
  if (version !== playwrightVersion())
    throw new Error(`The repository has playwright-core ${version}, but the benchmark project pins ${playwrightVersion()}. Run "npm ci" or update bench/project/package.json.`);
  const skill = fs.readFileSync(path.join(core, 'lib', 'tools', 'skills', 'playwright-cli', 'SKILL.md'), 'utf8');
  return skill.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
}

/** Returns the full prompt for one run. `work` is the run's project folder. */
export function prompt(taskName, approach, work) {
  if (!approaches.includes(approach))
    throw new Error(`Unknown approach "${approach}". Use one of: ${approaches.join(', ')}.`);
  const fill = {
    RVDDER_DOCS: () => rvdderDocs(),
    PLAYWRIGHT_CLI_DOCS: () => playwrightCliDocs(),
    PLAYWRIGHT_VERSION: () => playwrightVersion(),
  };
  // Fill the tool paragraph first, then the frame, so that `{{WORK}}` works in both, and documentation
  // that happens to contain `{{...}}` is left as it is.
  const tool = fs.readFileSync(path.join(bench, 'prompts', `${approach}.md`), 'utf8')
    .replaceAll('{{WORK}}', work)
    .replace(/\{\{(RVDDER_DOCS|PLAYWRIGHT_CLI_DOCS|PLAYWRIGHT_VERSION)\}\}/g, (_, key) => fill[key]());
  const task = fs.readFileSync(path.join(bench, 'tasks', `${taskName}.md`), 'utf8');
  return fs.readFileSync(path.join(bench, 'prompts', 'task.md'), 'utf8')
    .replaceAll('{{WORK}}', work)
    .replace('{{TASK}}', () => task.trim())
    .replace('{{TOOL}}', () => tool.trim());
}

/** Returns the tasks with these names, in the order given. */
export function selectTasks(names) {
  return names.map(name => {
    const task = tasks.find(candidate => candidate.name === name);
    if (!task)
      throw new Error(`Unknown task "${name}". Use one of: ${tasks.map(candidate => candidate.name).join(', ')}.`);
    return task;
  });
}

/** Whether the test files' combined source checks the task's outcome. */
export function checksOutcome(task, specs) {
  return /expect\s*\(/.test(specs) && task.checks.every(pattern => pattern.test(specs));
}
