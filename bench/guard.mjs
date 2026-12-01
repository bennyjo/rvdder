// PreToolUse hook for the benchmark agent. The agent runs on the host, so this hook makes sure that
// nothing it does starts a process there: every shell command must be a single `docker exec` into the
// `bench` container, and the file tools may only touch the run's project folder.
// Usage: node guard.mjs <project folder>
import fs from 'node:fs';
import path from 'node:path';

const work = fs.realpathSync(process.argv[2]);
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const tool = input.tool_name;
const args = input.tool_input ?? {};

/** Splits a command into words, or returns undefined when it uses shell syntax outside quotes. */
function words(command) {
  if (command.includes('`') || command.includes('$('))
    return undefined;
  const result = [];
  let word = '';
  let inWord = false;
  let quote = '';
  for (const char of command) {
    if (quote) {
      if (char === quote)
        quote = '';
      else
        word += char;
    } else if (char === '\'' || char === '"') {
      quote = char;
      inWord = true;
    } else if (/\s/.test(char)) {
      if (char === '\n')
        return undefined;
      if (inWord)
        result.push(word);
      word = '';
      inWord = false;
    } else if (';&|<>()$\\'.includes(char)) {
      return undefined;
    } else {
      word += char;
      inWord = true;
    }
  }
  if (quote)
    return undefined;
  if (inWord)
    result.push(word);
  return result;
}

function allowedCommand(command) {
  const list = words(command ?? '');
  if (!list || list[0] !== 'docker' || list[1] !== 'exec')
    return false;
  // Options before the container name: only -d, -w <dir>, and -e <VAR=value>. The command still runs in the container.
  let i = 2;
  while (['-d', '-w', '-e'].includes(list[i]))
    i += list[i] === '-d' ? 1 : 2;
  return list[i] === 'bench' && list.length > i + 1;
}

function allowedPath(target) {
  // Resolve symbolic links in the deepest part of the path that exists, since a new file's folder may not exist yet.
  let existing = path.resolve(work, target ?? '.');
  const rest = [];
  while (!fs.existsSync(existing)) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const real = path.join(fs.realpathSync(existing), ...rest);
  return real === work || real.startsWith(work + path.sep);
}

let reason;
if (tool === 'Bash') {
  if (!allowedCommand(args.command))
    reason = `Blocked: run every shell command as one call of the form "docker exec -w ${work} bench <command>". Wrap shell operators in: docker exec -w ${work} bench sh -c '<commands>'.`;
} else if (['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(tool)) {
  let target = args.file_path ?? args.path;
  try {
    if (!allowedPath(target))
      reason = `Blocked: file tools can only use paths inside ${work}.`;
  } catch {
    reason = `Blocked: file tools can only use paths inside ${work}.`;
  }
} else {
  reason = `Blocked: the ${tool} tool isn't part of this benchmark.`;
}

if (reason)
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
