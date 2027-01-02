// Starts the real Claude Code in <repo> with a dead API address and looks at what the session hook did. It must end well,
// with and without Git Bash on the computer.   node session-hook.mjs <repo folder>
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(process.argv[2] ?? '.');
const { resolveClaude } = await import(pathToFileURL(join(repo, 'ui/src/run/claude.mjs')).href);
const config = mkdtempSync(join(tmpdir(), 'hook-'));
const env = { ...process.env, ANTHROPIC_BASE_URL: 'http://127.0.0.1:9', ANTHROPIC_API_KEY: 'made-up', CLAUDE_CODE_MAX_RETRIES: '0', CLAUDE_CONFIG_DIR: config, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
const r = spawnSync(resolveClaude({}).path, ['-p', 'hi', '--output-format', 'stream-json', '--verbose', '--include-hook-events'], { cwd: repo, env, encoding: 'utf8', timeout: 90000, input: '' });
rmSync(config, { recursive: true, force: true, maxRetries: 5 });
const done = (r.stdout ?? '').split('\n').filter((l) => l.includes('"hook_response"')).map((l) => JSON.parse(l)).filter((h) => h.hook_name === 'SessionStart:startup');
for (const h of done) console.log(h.hook_name, 'exit', h.exit_code, h.outcome, String(h.stderr ?? '').slice(0, 300));
if (!done.length) console.log('the hook did not run', r.status, String(r.stdout).slice(0, 400), String(r.stderr).slice(0, 400));
process.exit(done.length && done.every((h) => h.exit_code === 0) ? 0 : 1);
