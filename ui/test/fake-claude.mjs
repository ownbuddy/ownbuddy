// A fake `claude` program for tests: never the real binary. makeFakeClaude(dir, { lines, exit }) writes an
// executable Node script in dir that records its argv to calls.jsonl next to it and prints the canned
// stream (one JSON object per line), then exits with the given code. Made-up text only.
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const CANNED_STREAM = [
  { type: 'system', subtype: 'init', session_id: 'fake-session' },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'Made-up answer from the fake Claude.' }] } },
  { type: 'result', subtype: 'success', result: 'Made-up answer from the fake Claude.', total_cost_usd: 0.01 },
];

// Returns { path, calls() }. The script is run with process.execPath by tests that spawn it through a wrapper,
// or directly (it starts with a node shebang).
export function makeFakeClaude(dir, { lines = CANNED_STREAM, exit = 0, delayMs = 0 } = {}) {
  const path = join(dir, 'fake-claude');
  const body = `#!${process.execPath}
const { appendFileSync } = require('node:fs');
const { join } = require('node:path');
appendFileSync(join(__dirname, 'claude-calls.jsonl'), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + '\\n');
const lines = ${JSON.stringify(lines)};
setTimeout(() => { for (const l of lines) console.log(JSON.stringify(l)); process.exit(${Number(exit)}); }, ${Number(delayMs)});
`;
  writeFileSync(path, body, { mode: 0o755 });
  chmodSync(path, 0o755);
  const calls = () => {
    try {
      return readFileSync(join(dir, 'claude-calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    } catch { return []; }
  };
  return { path, calls };
}
