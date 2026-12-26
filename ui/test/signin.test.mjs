// The Sign in to Claude button through the real server, with a made-up claude program. Never the real claude, never a real sign in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { canRetry } from '../src/pages/sign-in-box.mjs';
import { actions } from '../src/actions/signin.mjs';
import { pidIn } from './clean-up.mjs';

const TOKEN = 'd'.repeat(64);
const SECRET = 'https://claude.ai/oauth/authorize?code=MADE-UP-CODE-123';

function post(port, path, body = '', { token = TOKEN } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${token}&` : ''}${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

// mode: ok | hang | fail | needs-code | loggedout. A run of the check or of a task fails until the sign in happened.
function fakeClaude(dir, mode) {
  const path = join(dir, 'fake-claude');
  writeFileSync(path, `#!${process.execPath}
const fs = require('node:fs'); const path = require('node:path');
const a = process.argv.slice(2);
const file = (n) => path.join(__dirname, n);
fs.appendFileSync(file('calls.txt'), (a[0] === 'auth' ? a.join(' ') : 'run') + '\\n');
const mode = ${JSON.stringify(mode)};
if (a[0] === 'auth' && a[1] === 'status') { console.log(JSON.stringify({ loggedIn: mode !== 'loggedout', email: 'made-up@example.invalid' })); process.exit(0); }
if (a[0] === 'auth' && a[1] === 'login') {
  fs.writeFileSync(file('pid.txt'), String(process.pid));
  console.log("If the browser didn't open, visit: ${SECRET}");
  process.stdout.write('Paste code here if prompted > ');
  if (mode === 'needs-code') console.log("The browser can't return the sign-in to Claude Code automatically. After you sign in, paste the code shown.");
  if (mode === 'hang' || mode === 'needs-code') setInterval(() => {}, 1000);
  else setTimeout(() => { if (mode !== 'fail') fs.writeFileSync(file('in.txt'), 'yes'); process.exit(mode === 'fail' ? 1 : 0); }, 300);
} else if (fs.existsSync(file('in.txt'))) {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'ready' }));
} else {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }));
  process.exitCode = 1;
}
`);
  chmodSync(path, 0o755);
  const calls = () => { try { return readFileSync(join(dir, 'calls.txt'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  const pid = () => pidIn(join(dir, 'pid.txt'));
  return { path, calls, pid };
}

async function setup(mode, extra = {}) {
  const f = makeFakeRoot();
  writeFileSync(join(f.dataDir, 'placeholder'), '');
  const fc = fakeClaude(f.root, mode);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, claudeFind: { claudePath: fc.path }, runsOptions: { claudePath: fc.path }, ...extra });
  return { f, fc, app, page: async () => (await get(app.port, '/sign-in')).body };
}
const wait = async (cond, ms = 8000) => { const t = Date.now(); while (!(await cond())) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 40)); } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const logins = (fc) => fc.calls().filter((c) => c === 'auth login --claudeai').length;
const allText = (dir) => readdirSync(dir).map((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? allText(p) : readFileSync(p, 'utf8'); }).join('\n');

test('a failed run offers sign in, then Try again after the check; nothing the program printed is kept', async () => {
  const { f, fc, app, page } = await setup('ok');
  try {
    await post(app.port, '/career/do/claude-check', 'back=/getting-ready');
    await wait(async () => (await get(app.port, '/getting-ready')).body.includes('Not signed in.'));
    const ready = (await get(app.port, '/getting-ready')).body;
    assert.match(ready, /action="\/career\/do\/signin-start"/);
    assert.doesNotMatch(ready.slice(ready.indexOf('id="claude-signed-in"'), ready.indexOf('id="claude-signed-in"') + 900), /terminal/i);
    const tasks = (await get(app.port, '/tasks')).body;
    const runId = /name="runId" value="([^"]+)"/.exec(tasks)[1];

    const r = await post(app.port, '/career/do/signin-start', `runId=${runId}`);
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/sign-in');
    const waiting = await page();
    assert.match(waiting, /Finish the sign in in the browser window that just opened/);
    assert.match(waiting, /http-equiv="refresh"/);
    assert.match(waiting, /signin-cancel/);
    await wait(async () => (await page()).includes('You are signed in to Claude.'));
    const done = await page();
    assert.match(done, /signin-retry[\s\S]*Try again/);
    assert.deepEqual(fc.calls().filter((c) => c.startsWith('auth')), ['auth login --claudeai', 'auth status']);
    for (const text of [waiting, done, allText(f.dataDir)]) assert.doesNotMatch(text, /MADE-UP-CODE|oauth\/authorize|made-up@example/);

    const before = fc.calls().filter((c) => c === 'run').length;
    const again = await post(app.port, '/career/do/signin-retry', `runId=${runId}`);
    assert.equal(again.status, 303);
    await wait(() => fc.calls().filter((c) => c === 'run').length > before);
    assert.doesNotMatch(await page(), /signin-retry/);
  } finally { await app.close(); }
});

test('Try again after a sign in is only for a run that failed for want of it', async () => {
  assert.equal(canRetry({ kind: 'evaluate', status: 'failed', error: 'Not logged in' }), true);
  assert.equal(canRetry({ kind: 'evaluate', status: 'failed', error: 'The page could not be read' }), false);
  assert.equal(canRetry({ kind: 'evaluate', status: 'interrupted', error: null }), false);
  assert.equal(canRetry({ kind: 'setup-claude', status: 'failed', error: 'Not logged in' }), false);
  const runs = { get: () => ({ kind: 'evaluate', status: 'failed', error: 'boom' }), start: () => assert.fail('must not start'), list: () => [] };
  const fields = new URLSearchParams();
  await assert.rejects(actions['signin-retry'].runDirect({ runId: 'x' }, { runs, fields }), { status: 409 });
});

test('only one sign in at a time, and Cancel ends the program', async () => {
  const { fc, app, page } = await setup('hang');
  try {
    await post(app.port, '/career/do/signin-start');
    await post(app.port, '/career/do/signin-start');
    await wait(() => existsSync(join(fc.path, '..', 'pid.txt')));
    assert.equal(logins(fc), 1);
    await post(app.port, '/career/do/claude-check', 'back=/getting-ready');
    await wait(async () => /href="\/sign-in">Finish the sign in/.test((await get(app.port, '/getting-ready')).body));
    const pid = await fc.pid();
    assert.ok(alive(pid));
    await post(app.port, '/career/do/signin-cancel');
    await wait(() => !alive(pid));
    assert.match(await page(), /You stopped the sign in\./);
  } finally { await app.close(); }
});

for (const [mode, words, extra] of [
  ['hang', /took too long/, { signInTimeoutMs: 600 }],
  ['needs-code', /no browser window could be opened/, {}],
  ['fail', /The sign in did not work/, {}],
  ['loggedout', /The sign in did not work/, {}],
]) {
  test(`${mode}: a plain sentence, the button again, and no program left running`, async () => {
    const { fc, app, page } = await setup(mode, extra);
    try {
      await post(app.port, '/career/do/signin-start');
      await wait(async () => words.test(await page()));
      assert.match(await page(), /signin-start/);
      const pid = await fc.pid();
      await wait(() => !alive(pid));
    } finally { await app.close(); }
  });
}

test('without the CSRF token nothing starts, and opening the page starts nothing', async () => {
  const { fc, app, page } = await setup('ok');
  try {
    assert.equal((await post(app.port, '/career/do/signin-start', '', { token: '' })).status, 403);
    await page();
    assert.deepEqual(fc.calls(), []);
  } finally { await app.close(); }
});
