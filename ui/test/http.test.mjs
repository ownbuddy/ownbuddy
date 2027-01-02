import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readdirSync } from 'node:fs';
import { startApp, get } from './helpers.mjs';
import { readForm, one, HttpError, safeEqual, redirect303, checkOrigin } from '../src/http.mjs';

const TOKEN = 'a'.repeat(64);
const calls = [];
const opts = () => ({
  csrfToken: TOKEN,
  actions: { 'set-status': async (ctx) => { calls.push(ctx.fields.get('id')); return { redirect: '/career/confirm/abc-123' }; } },
  confirmPlan: async (ctx) => { calls.push(`confirm ${ctx.planId}`); return { redirect: '/career/actions/log1' }; },
});

// post(port, path, { body, headers }) with good defaults; a header set to null is removed.
function post(port, path, { body, headers = {} } = {}) {
  const data = body ?? `csrf=${TOKEN}&id=7`;
  const h = {
    Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
    'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`,
    'Content-Length': Buffer.byteLength(data), ...headers,
  };
  for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: h, setHost: false }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', (e) => ok({ status: 0, error: e.code }));
    req.end(data);
  });
}

const snapshot = (dir) => JSON.stringify(readdirSync(dir, { recursive: true }).map((f) => f));

test('a good POST to the do route gets a 303 and the action sees the form', async () => {
  calls.length = 0;
  const app = await startApp(opts());
  try {
    const r = await post(app.port, '/career/do/set-status');
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/career/confirm/abc-123');
    assert.deepEqual(calls, ['7']);
    assert.match(r.headers['content-security-policy'], /form-action 'self'/);
    assert.equal(r.headers['x-frame-options'], 'DENY');
  } finally { await app.close(); }
});

test('a good POST to the confirm route gets a 303; an unknown action is 404', async () => {
  calls.length = 0;
  const app = await startApp(opts());
  try {
    const r = await post(app.port, '/career/confirm/abc-123');
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, '/career/actions/log1');
    assert.deepEqual(calls, ['confirm abc-123']);
    assert.equal((await post(app.port, '/career/do/nope')).status, 404);
  } finally { await app.close(); }
});

test('Sec-Fetch-Site same-origin is accepted when Origin is missing; 127.0.0.1 origin is accepted', async () => {
  const app = await startApp(opts());
  try {
    assert.equal((await post(app.port, '/career/do/set-status', { headers: { Origin: null, 'Sec-Fetch-Site': 'same-origin' } })).status, 303);
    assert.equal((await post(app.port, '/career/do/set-status', { headers: { Origin: `http://127.0.0.1:${app.port}` } })).status, 303);
  } finally { await app.close(); }
});

test('every refusal in D2 is refused and runs nothing', async () => {
  calls.length = 0;
  const app = await startApp(opts());
  const before = snapshot(app.temp.dataDir);
  try {
    const p = '/career/do/set-status';
    const cases = [
      ['no token anywhere', { body: 'id=7', headers: { Cookie: null } }, 403],
      ['cookie only', { body: 'id=7' }, 403],
      ['field only', { headers: { Cookie: null } }, 403],
      ['wrong field token', { body: `csrf=${'b'.repeat(64)}&id=7` }, 403],
      ['wrong cookie token', { headers: { Cookie: `lo_csrf=${'b'.repeat(64)}` } }, 403],
      ['repeated csrf field', { body: `csrf=${TOKEN}&csrf=${TOKEN}` }, 400],
      ['foreign Origin', { headers: { Origin: 'http://evil.example.com' } }, 403],
      ['Origin with a wrong port', { headers: { Origin: 'http://localhost:1' } }, 403],
      ['cross-site and no Origin', { headers: { Origin: null, 'Sec-Fetch-Site': 'cross-site' } }, 403],
      ['no Origin and no Sec-Fetch-Site', { headers: { Origin: null } }, 403],
      ['JSON content type', { body: JSON.stringify({ csrf: TOKEN }), headers: { 'Content-Type': 'application/json' } }, 415],
      ['no content type', { headers: { 'Content-Type': null } }, 415],
      ['multipart', { headers: { 'Content-Type': 'multipart/form-data; boundary=x' } }, 415],
      ['bad Host', { headers: { Host: 'evil.example.com' } }, 403],
    ];
    for (const [name, o, status] of cases) {
      for (const path of [p, '/career/confirm/abc-123']) {
        const r = await post(app.port, path, o);
        assert.equal(r.status, status, `${name} ${path}`);
        assert.equal(r.headers?.location, undefined, name);
      }
    }
    assert.deepEqual(calls, []);
    assert.equal(snapshot(app.temp.dataDir), before);
  } finally { await app.close(); }
});

test('a body over 64 KB is 413 (declared and streamed)', async () => {
  calls.length = 0;
  const app = await startApp(opts());
  try {
    const big = `csrf=${TOKEN}&x=${'a'.repeat(70 * 1024)}`;
    const r = await post(app.port, '/career/do/set-status', { body: big });
    assert.equal(r.status, 413);
    // a body just under the cap still works
    const ok = `csrf=${TOKEN}&id=7&x=${'a'.repeat(60 * 1024)}`;
    assert.equal((await post(app.port, '/career/do/set-status', { body: ok })).status, 303);
    // chunked with no length: still stopped
    const status = await new Promise((done) => {
      const req = request({ host: '127.0.0.1', port: app.port, path: '/career/do/set-status', method: 'POST', headers: {
        Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: `lo_csrf=${TOKEN}`, 'Transfer-Encoding': 'chunked' }, setHost: false }, (res) => { res.resume(); done(res.statusCode); });
      req.on('error', () => done(0));
      req.write(`csrf=${TOKEN}&x=${'a'.repeat(70 * 1024)}`); req.end();
    });
    assert.equal(status, 413);
    assert.deepEqual(calls, ['7']);
  } finally { await app.close(); }
});

test('without actions wired, a valid POST is 404 and changes nothing', async () => {
  const app = await startApp({ csrfToken: TOKEN });
  try {
    assert.equal((await post(app.port, '/career/do/set-status')).status, 404);
    assert.equal((await post(app.port, '/career/confirm/abc')).status, 404);
  } finally { await app.close(); }
});

test('POST stays 405 elsewhere, and PUT PATCH DELETE OPTIONS are 405 even on the write routes', async () => {
  const app = await startApp(opts());
  try {
    for (const p of ['/', '/career', '/career/do', '/career/do/', '/career/do/a/b', '/career/confirm', '/career/confirm/XYZ',
      '/career/selection', '/career/actions', '/career/actions/x', '/static/style.css']) {
      const r = await post(app.port, p);
      assert.equal(r.status, 405, p);
      assert.equal(r.headers.allow, 'GET, HEAD');
    }
    for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const p of ['/career/do/set-status', '/career/confirm/abc-123']) {
        assert.equal((await get(app.port, p, { method })).status, 405, `${method} ${p}`);
      }
    }
  } finally { await app.close(); }
});

test('HTML responses set the cookie with the right flags; other responses do not', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/career');
    const c = r.headers['set-cookie'][0];
    assert.match(c, /^lo_csrf=[0-9a-f]{64}; /);
    assert.match(c, /HttpOnly/);
    assert.match(c, /SameSite=Strict/);
    assert.match(c, /Path=\//);
    assert.doesNotMatch(c, /Secure/i);
    const again = await get(app.port, '/learn');
    assert.equal(again.headers['set-cookie'][0], c, 'one token for the whole run');
    assert.equal((await get(app.port, '/nope')).headers['set-cookie'][0], c);
    assert.equal((await get(app.port, '/static/style.css')).headers['set-cookie'], undefined);
    const other = await startApp();
    try { assert.notEqual((await get(other.port, '/')).headers['set-cookie'][0], c, 'new run, new token'); } finally { await other.close(); }
  } finally { await app.close(); }
});

test('stub GET routes answer', async () => {
  const app = await startApp();
  try {
    assert.equal((await get(app.port, '/career/selection')).status, 200);
    assert.equal((await get(app.port, '/career/actions')).status, 200);
    assert.equal((await get(app.port, '/career/actions/log1')).status, 404);
    assert.equal((await get(app.port, '/career/confirm/abc-123')).status, 404);
    assert.equal((await get(app.port, '/career/confirm/NOT_VALID')).status, 404);
  } finally { await app.close(); }
});

test('helpers: one, safeEqual, redirect303', () => {
  assert.equal(one(new URLSearchParams('a=1'), 'a'), '1');
  assert.equal(one(new URLSearchParams(''), 'a'), '');
  assert.throws(() => one(new URLSearchParams('a=1&a=2'), 'a'), HttpError);
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('abc', 'abcd'));
  assert.ok(!safeEqual(undefined, 'x'));
  const res = { writeHead() {}, end() {} };
  for (const bad of ['//evil.example.com', 'http://evil.example.com', '/a\r\nSet-Cookie: x=1', 'relative', '/\\evil.example.com', '/\\\\evil.example.com', '/ok/path\\x', '/a?next=\\b']) {
    assert.throws(() => redirect303(res, bad), /bad redirect/, bad);
  }
  redirect303(res, '/career/actions/1');
  assert.equal(typeof readForm, 'function');
});

test('Origin "null" (sent by browsers under Referrer-Policy no-referrer) falls back to Sec-Fetch-Site', () => {
  const req = (headers) => ({ headers, socket: { localPort: 3100 } });
  assert.doesNotThrow(() => checkOrigin(req({ origin: 'null', 'sec-fetch-site': 'same-origin' })));
  for (const site of ['cross-site', 'same-site', 'none', undefined]) {
    assert.throws(() => checkOrigin(req({ origin: 'null', 'sec-fetch-site': site })), HttpError, String(site));
  }
  assert.throws(() => checkOrigin(req({ origin: 'http://evil.example', 'sec-fetch-site': 'same-origin' })), HttpError);
  assert.doesNotThrow(() => checkOrigin(req({ origin: 'http://localhost:3100' })));
});
