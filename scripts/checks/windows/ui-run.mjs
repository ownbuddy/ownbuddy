// Presses a button in the app and waits for the result, with the real Claude Code program and a made-up service on this
// computer: a pasted job is scored and the score is shown. No account, nothing leaves the computer.
//   node ui-run.mjs <repo folder>
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = resolve(process.argv[2] ?? '.'); const at = 'http://localhost:3194';
if (await fetch(at).then(() => true, () => false)) { console.error('Something already answers on port 3194.'); process.exit(2); }
const base = mkdtempSync(join(tmpdir(), 'ui run ')); const data = join(base, 'data');
mkdirSync(join(data, 'career'), { recursive: true });
writeFileSync(join(data, 'career', 'cv.md'), '# Sam Example\n\n## Experience\n\n### Example GmbH\n\nBackend Engineer, 2020 to 2026\n');
mkdirSync(join(data, 'career', 'config'));
writeFileSync(join(data, 'career', 'config', 'profile.yml'), 'candidate:\n  full_name: Sam Example\n  email: sam@example.com\ntarget_roles:\n  primary:\n    - Backend Engineer\n');
const answer = '# Evaluation: Acme Example - Backend Engineer\n\n**Score:** 4.3/5\n\n## Red flags\n\n- None found\n\n## Machine Summary\n\n```yaml\ncompany: Acme Example\nrole: Backend Engineer\nscore: 4.3\n```\n';
let asked = 0;
const service = createServer((req, res) => {
  let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"input_tokens":1}'); return; }
    asked += 1; const { model } = JSON.parse(body);
    const ev = [['message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: answer } }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }], ['message_stop', {}]];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(ev.map(([type, v]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...v })}\n\n`).join(''));
  });
});
await new Promise((ok) => service.listen(0, '127.0.0.1', ok));
const helper = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'made-up-service.mjs')).href;
const app = spawn(process.execPath, ['--import', helper, join(repo, 'ui', 'server.mjs')], { cwd: repo, stdio: 'inherit', env: { ...process.env, PORT: '3194', OWNBUDDY_DATA_DIR: data, OWNBUDDY_UPDATE_CHECK: '0', MADE_UP_SERVICE: `http://127.0.0.1:${service.address().port}`, MADE_UP_CONFIG: join(base, 'config') } });
process.on('exit', () => app.kill()); // also when a step throws
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
let cookie = '';
const get = async (p) => { const r = await fetch(at + p, { headers: { cookie } }); const c = r.headers.getSetCookie().map((x) => x.split(';')[0]); if (c.length) cookie = c.join('; '); return r.text(); };
const words = (t) => t.replace(/<(style|script|nav|svg)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
for (let i = 0; i < 60; i += 1) { try { await get('/'); break; } catch { await wait(500); } }
// Sends the form on a page that goes to an address with this word in it, as a press of its button does.
const press = async (path, word, pasted) => {
  const form = ((await get(path)).match(/<form[\s\S]*?<\/form>/g) ?? []).find((f) => new RegExp(`action="[^"]*${word}`).test(f) && !/action="[^"]*cancel/.test(f));
  if (!form) throw new Error(`no ${word} form on ${path}`);
  const body = new URLSearchParams([...form.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  if (pasted) body.append(/<textarea[^>]*name="([^"]*)"/.exec(form)[1], pasted);
  const r = await fetch(at + /action="([^"]*)"/.exec(form)[1], { method: 'POST', body, redirect: 'manual', headers: { origin: at, cookie } });
  console.log('pressed the button:', r.status, r.headers.get('location'));
  return r.headers.get('location');
};
const sure = await press('/career', 'ai-evaluate', `Backend Engineer at Acme Example, Berlin. ${'You build and run small, reliable services with the team. '.repeat(700)}`);
const start = Date.now();
const page = await press(sure, 'confirm');
let text = '';
for (let i = 0; i < 60 && page; i += 1) { text = words(await get(page)); if (!/The result appears here when the run ends/.test(text)) break; await wait(1000); }
const good = /4\.3/.test(text);
console.log(good ? 'ok  the score is shown' : `BAD no score: ${text.slice(0, 900)}`, `after ${Math.round((Date.now() - start) / 1000)} s, the service was asked ${asked} time(s)`);
app.kill(); await new Promise((ok) => (app.exitCode === null && app.signalCode === null ? app.once('exit', ok) : ok()));
rmSync(base, { recursive: true, force: true, maxRetries: 5 }); service.close(); service.closeAllConnections();
process.exit(good ? 0 : 1);
