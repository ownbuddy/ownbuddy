// The guards take the request: a marked (phone) request passes only with its own origin, cookie and token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { startApp } from './helpers.mjs';
import { markPhone, phoneOf } from '../src/phone/request.mjs';
import { HttpError, checkOrigin, checkToken, csrfCookie, hasCsrfCookie } from '../src/http.mjs';
import { sameSite } from '../src/design-serve.mjs';

const SERVER = 'a'.repeat(64);
const PHONE = 'b'.repeat(64);
const ORIGIN = 'https://mac.example.ts.net';
const RUN = '20261228-101010-0123abcd';

const fake = (headers, mark) => {
  const req = { headers, socket: { localPort: 3100 } };
  if (mark) markPhone(req, { origin: ORIGIN, csrf: PHONE });
  return req;
};
const field = (v) => new URLSearchParams({ csrf: v });

test('only markPhone makes a request a phone request; no header does', () => {
  const headers = { host: 'mac.example.ts.net', origin: ORIGIN, 'x-forwarded-for': '1.2.3.4', cookie: `__Host-ob_csrf=${PHONE}` };
  const req = fake(headers);
  assert.equal(phoneOf(req), null);
  assert.throws(() => checkOrigin(req), HttpError);
  assert.throws(() => checkToken(req, field(PHONE), SERVER), HttpError);
  // and nothing in the headers of a phone request makes it a Mac request again
  const phone = fake({ host: 'localhost:3100', origin: 'http://localhost:3100', cookie: `lo_csrf=${SERVER}` }, true);
  assert.throws(() => checkOrigin(phone), HttpError);
  assert.throws(() => checkToken(phone, field(SERVER), SERVER), HttpError);
});

test('a mark without an https origin or a token is refused', () => {
  for (const bad of [undefined, {}, { origin: ORIGIN }, { csrf: PHONE }, { origin: 'http://localhost:3101', csrf: PHONE }, { origin: ORIGIN, csrf: '' }]) {
    const req = { headers: {} };
    assert.throws(() => markPhone(req, bad), Error, JSON.stringify(bad));
    assert.equal(phoneOf(req), null);
  }
});

test('a marked request passes only with its own origin', () => {
  assert.doesNotThrow(() => checkOrigin(fake({ origin: ORIGIN }, true)));
  assert.doesNotThrow(() => checkOrigin(fake({ origin: 'null', 'sec-fetch-site': 'same-origin' }, true)));
  assert.doesNotThrow(() => checkOrigin(fake({ 'sec-fetch-site': 'same-origin' }, true)));
  for (const origin of ['http://localhost:3100', 'http://127.0.0.1:3100', `${ORIGIN}:444`, `${ORIGIN}.evil.example`, 'http://mac.example.ts.net']) {
    assert.throws(() => checkOrigin(fake({ origin, 'sec-fetch-site': 'same-origin' }, true)), HttpError, origin);
  }
  assert.throws(() => checkOrigin(fake({ origin: 'null', 'sec-fetch-site': 'cross-site' }, true)), HttpError);
  assert.throws(() => checkOrigin(fake({}, true)), HttpError);
});

test('a marked request has its own cookie and token; lo_csrf and the server token do not pass', () => {
  const own = `__Host-ob_csrf=${PHONE}`;
  assert.doesNotThrow(() => checkToken(fake({ cookie: own }, true), field(PHONE), SERVER));
  for (const [cookie, sent] of [[`lo_csrf=${PHONE}`, PHONE], [`lo_csrf=${SERVER}`, SERVER], [own, SERVER], [`__Host-ob_csrf=${SERVER}`, SERVER], ['', PHONE]]) {
    assert.throws(() => checkToken(fake({ cookie }, true), field(sent), SERVER), HttpError, `${cookie} ${sent}`);
  }
  assert.equal(hasCsrfCookie(fake({ cookie: own }, true), SERVER), true);
  assert.equal(hasCsrfCookie(fake({ cookie: `lo_csrf=${SERVER}` }, true), SERVER), false);
  assert.equal(hasCsrfCookie(fake({ cookie: `lo_csrf=${SERVER}` }), SERVER), true);
});

test('the cookie: port 3100 as before, a phone gets a __Host- cookie with its own token', () => {
  assert.equal(csrfCookie(fake({}), SERVER), `lo_csrf=${SERVER}; HttpOnly; SameSite=Strict; Path=/`);
  assert.equal(csrfCookie(fake({}, true), SERVER), `__Host-ob_csrf=${PHONE}; HttpOnly; Secure; SameSite=Strict; Path=/`);
});

test('sameSite asks for the phone origin on a marked request', () => {
  assert.equal(sameSite(fake({ referer: `${ORIGIN}/career` }, true)), true);
  assert.equal(sameSite(fake({ referer: 'http://localhost:3100/career' }, true)), false);
  assert.equal(sameSite(fake({ referer: `${ORIGIN}.evil.example/` }, true)), false);
  assert.equal(sameSite(fake({ origin: 'http://localhost:3100' }, true)), false);
  assert.equal(sameSite(fake({ referer: `${ORIGIN}/career` })), false);
  assert.equal(sameSite(fake({ referer: 'http://localhost:3100/career' })), true);
});

test('no caller is left on the old signatures', () => {
  const src = new URL('../src/', import.meta.url);
  for (const file of readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.mjs') && f !== 'http.mjs')) {
    const text = readFileSync(new URL(file, src), 'utf8');
    for (const [, name, first] of text.matchAll(/\b(checkOrigin|checkToken|sameSite|csrfCookie)\(([^,()]*(?:\([^()]*\))?[^,()]*)/g)) {
      assert.equal(first.trim(), 'req', `${file}: ${name}(${first}`);
    }
    assert.ok(!/cookieValue\([^)]*CSRF_COOKIE/.test(text), `${file} reads the CSRF cookie itself`);
  }
});

// Every write route, through the app, with the request marked before the app sees it (as the door will).
const POSTS = [
  '/career/do/set-status', '/career/applications/7/claude/prep', '/career/applications/7/calendar', '/reminders/abc/calendar',
  '/notes/do/note-add', '/expenses/new', '/people/new', '/reminders/new', '/letters/new', '/learn/new', '/tasks/today', '/speak/fill', '/report',
];
const UPLOADS = ['/letters/upload', '/speak/record'];

function send(port, method, path, { origin, cookie, token, upload, mark = true }) {
  const boundary = 'xbound';
  const body = method !== 'POST' ? '' : upload
    ? `--${boundary}\r\nContent-Disposition: form-data; name="csrf"\r\n\r\n${token}\r\n--${boundary}--\r\n`
    : `csrf=${token}&id=7`;
  const headers = { Host: `localhost:${port}`, Cookie: cookie, ...(origin ? { Origin: origin } : {}), ...(mark ? { 'x-test-phone': '1' } : {}) };
  if (method === 'POST') Object.assign(headers, { 'Content-Type': upload ? `multipart/form-data; boundary=${boundary}` : 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) });
  return new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, setHost: false }, (res) => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: b }));
    });
    req.on('error', fail);
    req.end(body);
  });
}

async function startMarked() {
  const app = await startApp({ csrfToken: SERVER, actions: { 'set-status': async () => ({ redirect: '/career' }) } });
  // Test only: the header chooses which of the test's requests get marked. The app itself reads no header for this.
  app.server.prependListener('request', (req) => { if (req.headers['x-test-phone']) markPhone(req, { origin: ORIGIN, csrf: PHONE }); });
  return app;
}

test('every write route passes a marked request only with its own origin, cookie and token', async () => {
  const app = await startMarked();
  const good = { origin: ORIGIN, cookie: `__Host-ob_csrf=${PHONE}`, token: PHONE };
  const bad = {
    'localhost origin': { ...good, origin: `http://localhost:${app.port}` },
    'the cookie and token of port 3100': { ...good, cookie: `lo_csrf=${SERVER}`, token: SERVER },
    'its token in the lo_csrf cookie': { ...good, cookie: `lo_csrf=${PHONE}` },
    'the server token in the form': { ...good, token: SERVER },
  };
  try {
    for (const path of [...POSTS, ...UPLOADS]) {
      const upload = UPLOADS.includes(path);
      for (const [what, how] of Object.entries(bad)) assert.equal((await send(app.port, 'POST', path, { ...how, upload })).status, 403, `${path}: ${what}`);
      const r = await send(app.port, 'POST', path, { ...good, upload });
      assert.ok(r.status !== 403 && r.status !== 405, `${path}: ${r.status} ${r.body.slice(0, 80)}`);
    }
  } finally { await app.close(); }
});

test('a page for a phone carries the phone token and never the server token', async () => {
  const app = await startMarked();
  try {
    const r = await send(app.port, 'GET', '/report', { cookie: '' });
    assert.equal(r.status, 200);
    assert.match(String(r.headers['set-cookie']), new RegExp(`^__Host-ob_csrf=${PHONE};`));
    assert.ok(r.body.includes(`value="${PHONE}"`) && !r.body.includes(SERVER));
    const mac = await send(app.port, 'GET', '/report', { cookie: '', mark: false });
    assert.match(String(mac.headers['set-cookie']), new RegExp(`^lo_csrf=${SERVER};`));
    assert.ok(mac.body.includes(`value="${SERVER}"`) && !mac.body.includes(PHONE));
    const status = `/speak/status/${RUN}`;
    assert.equal((await send(app.port, 'GET', status, { cookie: `__Host-ob_csrf=${PHONE}` })).status, 200);
    assert.equal((await send(app.port, 'GET', status, { cookie: `lo_csrf=${SERVER}` })).status, 403);
  } finally { await app.close(); }
});
