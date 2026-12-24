import { test } from 'node:test';
import assert from 'node:assert/strict';
import { networkInterfaces } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';

const SERVER = fileURLToPath(new URL('../server.mjs', import.meta.url));

test('bound address is 127.0.0.1', async () => {
  const app = await startApp();
  try {
    assert.equal(app.server.address().address, '127.0.0.1');
  } finally { await app.close(); }
});

test('a non-loopback interface address is refused', async (t) => {
  const ext = Object.values(networkInterfaces()).flat()
    .find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!ext) return t.skip('no non-loopback interface');
  const app = await startApp();
  try {
    await assert.rejects(get(app.port, '/', { address: ext.address }), { code: 'ECONNREFUSED' });
  } finally { await app.close(); }
});

test('all eight pages answer 200 with a heading', async () => {
  const app = await startApp();
  try {
    for (const p of ['/', '/career', '/learn', '/letters', '/reminders', '/expenses', '/people', '/project', '/career/?x=1', '/career/applications', '/career/applications/']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, /<h1>/);
      assert.match(r.body, p.startsWith('/career/?') || p === '/career' ? /Only score a job/ : /class="empty"/);
    }
    assert.equal((await get(app.port, '/static/style.css')).status, 200);
    assert.equal((await get(app.port, '/static/theme.js')).status, 200);
    assert.equal((await get(app.port, '/favicon.ico')).status, 204);
  } finally { await app.close(); }
});

test('bad or missing Host is 403', async () => {
  const app = await startApp();
  try {
    assert.equal((await get(app.port, '/', { host: 'evil.example.com' })).status, 403);
    assert.equal((await get(app.port, '/', { host: 'localhost.evil.example.com:80' })).status, 403);
    assert.equal((await get(app.port, '/', { host: '127.0.0.1:9999' })).status, 200);
    // Node itself answers 400 to HTTP/1.1 with no Host; the handler's 403 is a second line of defence.
    assert.ok([400, 403].includes((await get(app.port, '/', { host: null })).status));
  } finally { await app.close(); }
});

test('POST and other methods are 405 with Allow', async () => {
  const app = await startApp();
  try {
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const r = await get(app.port, '/', { method });
      assert.equal(r.status, 405);
      assert.equal(r.headers.allow, 'GET, HEAD');
    }
  } finally { await app.close(); }
});

test('unknown path gives a friendly 404 page', async () => {
  const app = await startApp();
  try {
    for (const p of ['/nope', '/static/../server.mjs', '/static/other.css', '/%2e%2e/package.json']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 404, p);
      assert.match(r.body, /Page not found/);
    }
  } finally { await app.close(); }
});

test('security headers are on every response', async () => {
  const app = await startApp();
  try {
    for (const [p, opts] of [['/', {}], ['/nope', {}], ['/static/style.css', {}], ['/favicon.ico', {}],
      ['/', { method: 'POST' }], ['/', { host: 'evil.example.com' }]]) {
      const h = (await get(app.port, p, opts)).headers;
      assert.equal(h['content-security-policy'],
        "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      assert.equal(h['x-content-type-options'], 'nosniff');
      assert.equal(h['referrer-policy'], 'no-referrer');
      assert.equal(h['cache-control'], 'no-store');
      assert.equal(h['x-frame-options'], 'DENY');
      assert.equal(h['cross-origin-resource-policy'], 'same-origin');
      assert.equal(h['cross-origin-opener-policy'], 'same-origin');
    }
  } finally { await app.close(); }
});

test('HTML is light by default (dark is chosen with the switch) and loads the theme script in the head', async () => {
  const app = await startApp();
  try {
    const { body } = await get(app.port, '/');
    assert.match(body, /<html lang="en" data-theme="light">/);
    assert.match(body, /<head>[\s\S]*<script src="\/static\/theme\.js"><\/script>[\s\S]*<\/head>/);
    assert.match(body, /id="theme-toggle" type="button" hidden/);
    // A computer without Claude also shows the install command, as plain text to copy. No other address may appear.
    assert.doesNotMatch(body.replace(/<code class="gr-code">[^<]*<\/code>/g, ''), /https?:\/\//);
  } finally { await app.close(); }
});

test('HEAD has headers and no body', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/', { method: 'HEAD' });
    assert.equal(r.status, 200);
    assert.equal(r.body, '');
    assert.ok(Number(r.headers['content-length']) > 0);
  } finally { await app.close(); }
});

test('server.mjs exits 1 with one line on a bad PORT', () => {
  const r = spawnSync(process.execPath, [SERVER], { env: { PATH: process.env.PATH, PORT: 'abc' }, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim().split('\n').length, 1);
});

test('createApp throws without both folders', () => {
  assert.throws(() => createApp({}), /dataDir and rootDir/);
  assert.throws(() => createApp({ dataDir: tmpdir() }), /dataDir and rootDir/);
  assert.throws(() => createApp({ rootDir: tmpdir() }), /dataDir and rootDir/);
});

test('IPv6 Host is 403', async () => {
  const app = await startApp();
  try {
    assert.equal((await get(app.port, '/', { host: '[::1]:3100' })).status, 403);
  } finally { await app.close(); }
});

test('application detail route matches only plain digits', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': '| # | Date | Company | Role | Score | Status |\n|---|---|---|---|---|---|\n| 1 | 2026-12-01 | Example Co | Engineer | 4.0/5 | Applied |\n| 123456 | 2026-12-02 | Demo Inc | Lead | 4.2/5 | Applied |\n',
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const p of ['/career/applications/1', '/career/applications/0001', '/career/applications/1/',
      '/career/applications/123456?x=1']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, /<p class="eyebrow">#\d+<\/p>/);
    }
    assert.match((await get(app.port, '/career/applications/0001')).body, /<p class="eyebrow">#1<\/p>/);
    for (const p of ['/career/applications/abc', '/career/applications/1.md', '/career/applications/..%2F..%2Fx',
      '/career/applications/%31', '/career/applications/1/../2', '/career/applications/1234567',
      '/career/applications/1/2']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 404, p);
      assert.match(r.body, /Page not found/);
    }
    assert.equal((await get(app.port, '/career/applications/2')).status, 404, 'a number with no row');
  } finally { await app.close(); t.cleanup(); }
});

test('POST on the new career routes is still 405', async () => {
  const app = await startApp();
  try {
    for (const p of ['/career/applications', '/career/applications/1']) {
      assert.equal((await get(app.port, p, { method: 'POST' })).status, 405, p);
    }
  } finally { await app.close(); }
});

test('page code gets ctx.query and ctx.params through the real routes', async () => {
  const app = await startApp();
  try {
    // stub pages ignore the query, but a query string must not change the route
    assert.equal((await get(app.port, '/career/applications?q=%3Cscript%3E&status=Applied&sort=score')).status, 200);
    assert.equal((await get(app.port, '/career/applications?%E0%A4%A')).status, 200);
  } finally { await app.close(); }
});

test('a 6 MB data file shows the too-big note and no folder path', async () => {
  const t = makeTemp();
  try {
    // 6 MB reminders file under the data folder
    writeFileSync(join(t.dataDir, 'reminders.md'), 'x'.repeat(6 * 1024 * 1024));
    const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
    try {
      const r = await get(app.port, '/reminders');
      assert.equal(r.status, 200);
      assert.match(r.body, /too big/);
      assert.ok(!r.body.includes(t.base));
    } finally { await app.close(); }
  } finally { t.cleanup(); }
});

test('a missing static file makes createApp throw', () => {
  const t = makeTemp();
  const staticDir = join(t.base, 'static');
  try {
    mkdirSync(staticDir);
    writeFileSync(join(staticDir, 'theme.js'), '// made up\n');
    assert.throws(() => createApp({ dataDir: t.dataDir, rootDir: t.rootDir, staticDir }), /missing static file style\.css/);
    writeFileSync(join(staticDir, 'style.css'), 'body {}\n');
    assert.throws(() => createApp({ dataDir: t.dataDir, rootDir: t.rootDir, staticDir }), /missing static file copy\.js/);
    writeFileSync(join(staticDir, 'copy.js'), '// made up\n');
    assert.throws(() => createApp({ dataDir: t.dataDir, rootDir: t.rootDir, staticDir }), /missing static file form-keep\.js/);
    writeFileSync(join(staticDir, 'form-keep.js'), '// made up\n');
    assert.doesNotThrow(() => createApp({ dataDir: t.dataDir, rootDir: t.rootDir, staticDir }));
  } finally { t.cleanup(); }
});

test('a too-big file read outside section() gives the too-big note on the page, status 200, no path', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'career/data/applications.md': '| # | Status |\n|---|---|\n' + 'x'.repeat(5 * 1024 * 1024 + 10) });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    for (const p of ['/career/applications', '/career/applications/1']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, /This page could not be built/, p);
      assert.match(r.body, /too big to show \(over 5 MB\)[^<]*applications\.md/, p);
      assert.ok(!r.body.includes(t.dataDir), 'no file path');
    }
  } finally { await app.close(); t.cleanup(); }
});

test('A6 routes: inbox, compare and csv answer; pdf stub is 404', async () => {
  const app = await startApp();
  try {
    for (const p of ['/career/inbox', '/career/compare', '/career/compare?n=1&n=2']) {
      const r = await get(app.port, p);
      assert.equal(r.status, 200, p);
      assert.match(r.body, /<h1>/);
    }
    const csv = await get(app.port, '/career/applications.csv?q=x');
    assert.equal(csv.status, 200);
    assert.equal(csv.headers['content-type'], 'text/csv; charset=utf-8');
    assert.match(csv.headers['content-disposition'], /^attachment; filename="[\w.-]+\.csv"$/);
    assert.equal(csv.headers['x-content-type-options'], 'nosniff');
    // stub finds no file
    assert.equal((await get(app.port, '/career/applications/1/pdf/cv')).status, 404);
  } finally { await app.close(); }
});

test('A6 pdf route: bad kind and bad number are 404, HEAD has no body', async () => {
  const app = await startApp();
  try {
    for (const p of ['/career/applications/1/pdf/other', '/career/applications/1/pdf/', '/career/applications/abc/pdf/cv',
      '/career/applications/1234567/pdf/cv', '/career/applications/-1/pdf/cv', '/career/applications/1/pdf/cv/x', '/career/applications/1/pdf/CV']) {
      assert.equal((await get(app.port, p)).status, 404, p);
    }
    const h = await get(app.port, '/career/inbox', { method: 'HEAD' });
    assert.equal(h.status, 200);
    assert.equal(h.body, '');
    const hc = await get(app.port, '/career/applications.csv', { method: 'HEAD' });
    assert.equal(hc.status, 200);
    assert.equal(hc.body, '');
    assert.equal((await get(app.port, '/career/applications/1/pdf/cv', { method: 'HEAD' })).body, '');
  } finally { await app.close(); }
});

test('favicon.svg is served as an SVG with the strict headers and is linked from every page', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/static/favicon.svg');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /^image\/svg\+xml/);
    assert.match(r.headers['content-security-policy'], /default-src 'none'/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.match(r.body, /^<svg /);
    assert.doesNotMatch(r.body, /<script|https?:\/\/(?!www\.w3\.org)|href=|url\(/);
    assert.match((await get(app.port, '/')).body, /<link rel="icon" href="\/static\/favicon\.svg" type="image\/svg\+xml">/);
    assert.equal((await get(app.port, '/favicon.ico')).status, 204);
  } finally { await app.close(); }
});

test('every picture the style sheets ask for is served', async () => {
  const app = await startApp();
  try {
    const css = readdirSync(new URL('../static/', import.meta.url)).filter((f) => f.endsWith('.css')).map((f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8')).join('\n');
    const urls = new Set([...css.matchAll(/url\(["']?(\/static\/[^"')]+)/g)].map((m) => m[1]));
    assert.ok(urls.has('/static/mark.svg'));
    for (const u of urls) assert.equal((await get(app.port, u)).status, 200, u);
  } finally { await app.close(); }
});
