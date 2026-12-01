// Reads the benchmark's metrics from a Claude Code stream-json transcript.

const blocked = /PreToolUse:\w+ hook error: Blocked/;
// A shell command that runs the tool that drives the app: Rvdder or Playwright's CLI.
const driver = /(^|[\s'"(;&|])(rvdder|playwright-cli|playwright cli)\s/;

/**
 * Whether a test run passed. A pipe, as in `npx playwright test | tail`, hides the exit code,
 * so the output must also report passed tests and no failed or flaky ones. The text is JSON, where a
 * newline is the two characters `\n`, so a count that starts a line follows a letter: the patterns
 * can't start with a word boundary.
 */
export function passed(result) {
  return !!result && !result.error && /\d+ passed\b/.test(result.text) && !/\d+ (failed|flaky)\b/.test(result.text);
}

/** Returns the metrics of one run's transcript. */
export function metrics(transcript) {
  const messages = transcript.split('\n').filter(Boolean).map(line => {
    try {
      return JSON.parse(line);
    } catch {
      return {};
    }
  });
  const toolCalls = [];
  const results = new Map();
  for (const message of messages) {
    const content = Array.isArray(message.message?.content) ? message.message.content : [];
    for (const block of content) {
      if (message.type === 'assistant' && block.type === 'tool_use')
        toolCalls.push(block);
      if (message.type === 'user' && block.type === 'tool_result')
        results.set(block.tool_use_id, { error: !!block.is_error, text: JSON.stringify(block.content ?? '') });
    }
  }
  const isBlocked = call => results.get(call.id)?.text.match(blocked) != null;
  const failed = toolCalls.filter(call => results.get(call.id)?.error && !isBlocked(call));
  const testRuns = toolCalls.filter(call => call.name === 'Bash' && /playwright test/.test(call.input?.command ?? '') && !isBlocked(call));
  const result = messages.findLast(message => message.type === 'result') ?? {};
  const usage = Object.values(result.modelUsage ?? {});
  const sum = key => usage.reduce((total, model) => total + (model[key] ?? 0), 0);
  return {
    toolCalls: toolCalls.length,
    shellCommands: toolCalls.filter(call => call.name === 'Bash').length,
    driverCommands: toolCalls.filter(call => call.name === 'Bash' && driver.test(call.input?.command ?? '') && !isBlocked(call)).length,
    toolResultChars: [...results.values()].reduce((total, result) => total + result.text.length, 0),
    failedToolCalls: failed.length,
    blockedToolCalls: toolCalls.filter(isBlocked).length,
    testRuns: testRuns.length,
    firstTestRunPassed: testRuns.length > 0 && passed(results.get(testRuns[0].id)),
    turns: result.num_turns,
    agentDurationMs: result.duration_ms,
    inputTokens: sum('inputTokens') + sum('cacheReadInputTokens') + sum('cacheCreationInputTokens'),
    uncachedInputTokens: sum('inputTokens') + sum('cacheCreationInputTokens'),
    outputTokens: sum('outputTokens'),
    costUsd: result.total_cost_usd,
    finished: result.subtype === 'success' && !result.is_error,
    finalMessage: result.result,
  };
}
