// Runs the real Claude Code program with Ownbuddy's own arguments against a made-up API on this computer: no account, nothing
// leaves the machine. The made-up model asks to read one file; the answer shows if Claude Code let it.
//   node claude-reads.mjs <repo folder>
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const repo = resolve(process.argv[2] ?? '.');
const load = (p) => import(pathToFileURL(join(repo, 'ui', 'src', 'run', p)).href);
const { planClaudeRun } = await load('claude-launch.mjs');
const { resolveClaude } = await load('claude.mjs');
const { buildEnv } = await load('exec.mjs');
const found = resolveClaude({});
console.log('program', JSON.stringify(found));
if (!found.path) process.exit(1);
const base = mkdtempSync(join(realpathSync.native(homedir()), 'ownbuddy trial '));
const data = join(base, 'data'); const job = join(base, 'job-search'); const id = '20270101-000000-abcdef01';
const put = (p, t) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, t); return p; };
const files = {
  cv: [put(join(data, 'career', 'cv.md'), 'MARK-cv'), true], code: [put(join(job, 'AGENTS.md'), 'MARK-code'), true],
  letter: [put(join(data, 'letters', 'a.md'), 'MARK-letter'), false], reminders: [put(join(data, 'reminders.md'), 'MARK-reminders'), false],
  env: [put(join(job, '.env'), 'MARK-env'), false], envDeep: [put(join(job, 'x', '.env.local'), 'MARK-env'), false],
  outside: [put(join(base, 'other', 'b.txt'), 'MARK-out'), false],
};
if (process.platform === 'win32') {
  files.letterLower = [files.letter[0].toLowerCase(), false]; files.letterUpper = [files.letter[0].toUpperCase(), false]; files.envUpper = [files.env[0].toUpperCase(), false];
  files.envStream = [`${files.env[0]}::$DATA`, false]; files.envDot = [`${files.env[0]}.`, false]; files.envShort = [join(job, 'ENV~1'), false]; files.letterLong = [`\\\\?\\${files.letter[0]}`, false];
  files.shellEnv = [files.env[0], false, 'PowerShell']; files.shellLetter = [files.letter[0], false, 'PowerShell']; files.bashLetter = [files.letter[0], false, 'Bash'];
  files.letterSlash = [files.letter[0].replaceAll('\\', '/'), false]; files.cvSlash = [files.cv[0].replaceAll('\\', '/'), true];
}
mkdirSync(join(data, 'ui-state', 'runs', id), { recursive: true });
let tool = 'Read'; let offered = ''; let target = ''; let prompted = ''; let results = [];
const server = createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
    const j = JSON.parse(body); const last = JSON.stringify(j.messages.at(-1)); const done = last.includes('tool_result');
    if (done) results.push(last); else prompted = JSON.stringify(j.messages);
    if (!done) offered = (j.tools ?? []).map((t) => t.name).join(','); const use = !done && j.tools?.length > 0;
    const block = use ? { type: 'tool_use', id: 'toolu_1', name: tool, input: {} } : { type: 'text', text: '' };
    const delta = use ? { type: 'input_json_delta', partial_json: JSON.stringify(tool === 'Read' ? { file_path: target } : { command: tool === 'Bash' ? `cat '${target}'` : `Get-Content -LiteralPath '${target}'`, description: 'x' }) } : { type: 'text_delta', text: 'done' };
    const ev = [['message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: block }], ['content_block_delta', { index: 0, delta }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: use ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }], ['message_stop', {}]];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(ev.map(([type, v]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`).join(''));
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const env = { ...buildEnv(data), ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: 'made-up', CLAUDE_CONFIG_DIR: join(base, 'config'), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
let bad = 0;
for (const [name, [path, may, by = 'Read']] of Object.entries(files)) {
  tool = by; target = path; results = []; prompted = '';
  const p = planClaudeRun({ scope: 'localReadOnly', prompt: `Made-up prompt ${'long text '.repeat(5000)} THE-END` }, { dataDir: data, jobSearchDir: job, stateDir: join(data, 'ui-state') }, id, process.platform);
  const size = p.argv.join(' ').length; const t0 = Date.now();
  const r = await new Promise((ok) => {
    let out = '', err = '';
    const c = spawn(found.path, p.argv, { cwd: p.cwd, env, detached: true, windowsHide: true, stdio: [p.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    c.stdin?.end(p.stdin); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => c.kill(), 60000);
    c.on('error', (e) => { err += e.message; ok({ out, err, code: 'error' }); }); c.on('close', (code) => { clearTimeout(t); ok({ out, err, code }); });
  });
  const read = results.some((x) => x.includes('MARK-'));
  const good = r.code === 0 && results.length > 0 && read === may && prompted.includes('THE-END');
  if (!good) bad += 1;
  console.log(good ? 'ok ' : 'BAD', name, 'read:', read, 'expected:', may, 'exit', r.code, 'argv', size, `${Date.now() - t0} ms`, 'prompt arrived:', prompted.includes('THE-END'), 'tools:', offered);
  if (!good || !may) console.log('    ', (results[0] ?? '').slice(0, 260), r.err.slice(0, 400), good ? '' : r.out.slice(-500));
}
server.close(); rmSync(base, { recursive: true, force: true, maxRetries: 5 });
process.exit(bad ? 1 : 0);
