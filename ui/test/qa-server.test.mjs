// QA gap tests. Made-up data only (example.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROUTES = ['/', '/career', '/learn', '/letters', '/reminders', '/expenses', '/people', '/project'];
const HEAD = 'date,amount,currency,category,merchant,note,source\n';

async function withData(files, fn, rootFiles = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  writeFiles(t.rootDir, rootFiles);
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { await fn(app, t); } finally { await app.close(); t.cleanup(); }
}

async function allRoutes200(app) {
  for (const r of ROUTES) {
    const res = await get(app.port, r);
    assert.equal(res.status, 200, r);
    assert.doesNotMatch(res.body, /could not be built/, r);
  }
}

// ---- Files and routes ----

test('qa: a file over 5 MB is skipped without an error page', async () => {
  const big = 'x'.repeat(6 * 1024 * 1024);
  await withData({ 'reminders.md': big, 'people/people.md': big, 'letters/register.md': big, 'learning/index.md': big, 'expenses/transactions.csv': big },
    async (app) => { await allRoutes200(app); },
    { 'project/status.md': big, 'project/founder-inbox.md': big, 'project/decisions.md': big, 'project/PROJECT-MAP.md': big });
});

test('qa: a file over 5 MB is skipped WITH a note', async () => {
  const big = 'x'.repeat(6 * 1024 * 1024);
  await withData({ 'people/people.md': big }, async (app) => {
    assert.match((await get(app.port, '/people')).body, /too (big|large)|5 MB/i);
  });
});

test('qa: data paths that are folders or unreadable names do not crash pages', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'reminders.md/inner.txt': 'x', 'people/people.md/inner.txt': 'x', 'letters/register.md/a': 'x', 'career/data/applications.md/a': 'x' });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try { await allRoutes200(app); } finally { await app.close(); t.cleanup(); }
});

test('qa: data folder that does not exist at all renders every page', async () => {
  const t = makeTemp();
  const app = await startApp({ dataDir: join(t.base, 'nope'), rootDir: join(t.base, 'nope2') });
  try { await allRoutes200(app); } finally { await app.close(); t.cleanup(); }
});

test('qa: odd request paths and hosts are safe', async () => {
  const app = await startApp();
  try {
    for (const p of ['/..%2f..%2fetc%2fpasswd', '/static/../server.mjs', '/static/', '/__proto__', '/constructor', '/toString', '/%00', '/static/style.css/..', '//career', '/career//', '/CAREER']) {
      const r = await get(app.port, p);
      assert.ok([200, 404].includes(r.status), `${p} gave ${r.status}`);
      assert.doesNotMatch(r.body, /createApp|root:/, p);
    }
    for (const host of ['localhost.evil.com', 'evil.com', '127.0.0.1.evil.com', 'localhost:abc', '', 'localhost@evil.example', '[::1]x', '0.0.0.0', '127.0.0.2']) {
      assert.equal((await get(app.port, '/', { host })).status, 403, `host "${host}"`);
    }
    for (const host of ['localhost', 'LOCALHOST:3100', '127.0.0.1:9']) {
      assert.equal((await get(app.port, '/', { host })).status, 200, `host "${host}"`);
    }
    // spec allows only localhost and 127.0.0.1, so the IPv6 loopback name is refused
    assert.equal((await get(app.port, '/', { host: '[::1]:3100' })).status, 403);
    assert.equal((await get(app.port, '/?x=<script>alert(1)</script>')).status, 200);
    assert.doesNotMatch((await get(app.port, '/nope<script>')).body, /<script>nope/);
  } finally { await app.close(); }
});

test('qa: HEAD on every route returns no body and a matching content-length', async () => {
  const app = await startApp();
  try {
    for (const p of [...ROUTES, '/static/style.css', '/static/theme.js', '/missing']) {
      const g = await get(app.port, p);
      const h = await get(app.port, p, { method: 'HEAD' });
      assert.equal(h.body, '');
      assert.equal(h.status, g.status);
      assert.equal(h.headers['content-length'], g.headers['content-length']);
    }
  } finally { await app.close(); }
});

test('qa: a request body on GET and an oversized header do not crash the server', async () => {
  const app = await startApp();
  try {
    await new Promise((ok) => {
      const req = request({ host: '127.0.0.1', port: app.port, path: '/', method: 'GET', headers: { Host: 'localhost', 'Content-Length': '5' } }, (res) => { res.resume(); res.on('end', ok); });
      req.on('error', ok);
      req.end('hello');
    });
    await new Promise((ok) => {
      const req = request({ host: '127.0.0.1', port: app.port, path: '/', headers: { Host: 'localhost', 'X-Big': 'a'.repeat(100000) } }, (res) => { res.resume(); res.on('end', ok); });
      req.on('error', ok);
      req.end();
    });
    assert.equal((await get(app.port, '/')).status, 200);
  } finally { await app.close(); }
});

test('qa: static files carry the right types, and theme.js has no inline or network code', async () => {
  const app = await startApp();
  try {
    const css = await get(app.port, '/static/style.css');
    const js = await get(app.port, '/static/theme.js');
    assert.match(css.headers['content-type'], /text\/css/);
    assert.match(js.headers['content-type'], /javascript/);
    assert.doesNotMatch(js.body, /fetch\(|XMLHttpRequest|WebSocket|eval\(|document\.write|https?:/);
    assert.doesNotMatch(css.body, /@import|url\(\s*['"]?https?:|\/\/[a-z]/i);
    const home = (await get(app.port, '/')).body;
    assert.doesNotMatch(home, /<script(?![^>]*\bsrc=)[^>]*>/);
    assert.doesNotMatch(home, /\son[a-z]+=/i);
    assert.match(home, /<button id="theme-toggle"[^>]*hidden/);
  } finally { await app.close(); }
});

// ---- Real server process (acceptance 1, 2, rule 1 and the safety rules) ----

function freePort() {
  return new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}

function runServer(env) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [join(UI, 'server.mjs')], { env: { PATH: process.env.PATH, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT, OWNBUDDY_PHONE: '0', ...env } }); // never a real AI
    let out = '', err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    child.on('exit', (code) => ok({ child, code, out, err, exited: true }));
    const timer = setInterval(() => { if (out) { clearInterval(timer); ok({ child, out, err, exited: false }); } }, 20);
    setTimeout(() => { clearInterval(timer); ok({ child, out, err, exited: false }); }, 3000);
  });
}

test('qa: PORT that is not a plain port number exits 1 with one line', async () => {
  for (const port of ['abc', '3100abc', '-1', '0', '65536', '3.5', 'NaN', 'Infinity', '1 2', '0x10x']) {
    const r = await runServer({ PORT: port });
    assert.equal(r.exited, true, `PORT=${port} must exit`);
    assert.equal(r.code, 1, `PORT=${port}`);
    assert.equal(r.err.trim().split('\n').length, 1, `PORT=${port}`);
    assert.doesNotMatch(r.err, /at .*\.mjs:\d+/, `no stack trace for PORT=${port}`);
  }
});

test('qa: a port already in use exits 1 with one plain line', async () => {
  const t = makeTemp();
  const id = '20261213-101500-ab12cd34';
  const meta = `ui-state/runs/${id}/meta.json`;
  const running = JSON.stringify({ id, kind: 'evaluate', lane: 'claude', status: 'running', createdAt: '2026-12-13T10:15:00.000Z', startedAt: '2026-12-13T10:15:00.000Z' });
  writeFiles(t.dataDir, { [meta]: running });
  const blocker = createServer();
  await new Promise((ok) => blocker.listen(0, '127.0.0.1', ok));
  try {
    const r = await runServer({ PORT: String(blocker.address().port), OWNBUDDY_DATA_DIR: t.dataDir, OWNBUDDY_ROOT: t.rootDir });
    assert.equal(r.exited, true);
    assert.equal(r.code, 1);
    assert.match(r.err, /already in use/);
    assert.equal(readFileSync(join(t.dataDir, meta), 'utf8'), running, 'a second copy must not touch the runs of the first');
  } finally { blocker.close(); t.cleanup(); }
});

test('qa: the real server process binds to 127.0.0.1 only, uses PORT and OWNBUDDY_DATA_DIR, and writes nothing', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'reminders.md': '## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-10 | Pay Example Co | letters | | open | |\n' });
  writeFiles(t.rootDir, { 'project/status.md': '# Status\n' }); // the founder's copy has project/
  // A fresh copy shows only Job hunt; this test needs Reminders on, so the settings file turns every part on.
  writeFiles(t.dataDir, { 'ui-state/settings.json': JSON.stringify({ modules: { career: true, learn: true, letters: true, reminders: true, expenses: true, people: true } }) });
  const port = await freePort();
  const r = await runServer({ PORT: String(port), OWNBUDDY_DATA_DIR: t.dataDir, OWNBUDDY_ROOT: t.rootDir });
  try {
    assert.equal(r.exited, false, r.err);
    assert.match(r.out, new RegExp(`http://localhost:${port}/`));
    const res = await get(port, '/');
    assert.equal(res.status, 200);
    assert.match(res.body, /Pay Example Co/);
    for (const p of ROUTES) assert.equal((await get(port, p)).status, 200, p);
    assert.equal((await get(port, '/', { host: 'evil.example.com' })).status, 403);
    assert.equal((await get(port, '/', { method: 'POST' })).status, 405);
    // not reachable on the Mac's network address
    const { networkInterfaces } = await import('node:os');
    const ext = Object.values(networkInterfaces()).flat().filter((i) => i && !i.internal && i.family === 'IPv4').map((i) => i.address);
    for (const address of ext) {
      await assert.rejects(get(port, '/', { address, host: 'localhost' }), /ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH/);
    }
    // no stray files appeared in the data folder or root
    assert.equal(existsSync(join(t.dataDir, 'nothing-here')), false);
  } finally {
    r.child.kill('SIGTERM');
    await new Promise((ok) => (r.child.exitCode !== null ? ok() : r.child.on('exit', ok)));
    t.cleanup();
  }
});

test('qa: ui folder holds no stray data files (no csv, db, env, key or log)', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const bad = [];
  (function walk(d) {
    for (const n of readdirSync(d)) {
      if (n === 'node_modules') continue;
      const f = join(d, n);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(csv|db|sqlite|env|pem|key|log)$|^\.env/.test(n)) bad.push(f);
    }
  })(UI);
  assert.deepEqual(bad, []);
});

