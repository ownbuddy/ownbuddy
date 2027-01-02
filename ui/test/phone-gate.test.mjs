// The phone door and its gate, over real HTTP (specs/iphone.md, sections 1 to 4). The connection is made up.
// Everything runs on temp folders; the door listens on 127.0.0.1 ports 3101 to 3120.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { PAGES } from '../src/pages-map.mjs';
import { openApp } from '../src/restore-start.mjs';
import { createTestConnection, ORIGIN } from './phone-connection.mjs';
import { unmarked } from '../src/look/theirs.mjs';
import { fakeRuns } from './reach-world.mjs';
import { makeTemp, writeFiles, TODAY } from './helpers.mjs';

const HOST = new URL(ORIGIN).host;
const SECRET = 'Zanzibarsecret';
const HTMLS = 'text/html';

async function listen(handler, port = 0) {
  const server = createServer(handler);
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { server, port: server.address().port, close: () => new Promise((ok) => { server.close(ok); server.closeAllConnections(); }) };
}

// An Ownbuddy with made-up data: its own port (mac) and, once turned on, the phone door.
async function setup(t, { on = true, phone = {}, temp = makeTemp(), ...opts } = {}) {
  writeFiles(temp.dataDir, { 'reminders.md': `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-09 | ${SECRET} pay rent | other | manual | open | |\n\n## Done\n\n| Due | What | Module | Done on | Note |\n|---|---|---|---|---|\n` });
  const connection = phone.connection ?? createTestConnection();
  const seen = [];
  const app = createApp({
    dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, modules: ALL_ON, look: 'classic', fetchRates: async () => '',
    alerts: { pageSeen: () => seen.push(1), onSettled() {}, notify() {} }, ...opts, phone: { ...phone, connection },
  });
  const mac = await listen(app);
  t.after(async () => { app.phones.close(); app.close(); await mac.close(); temp.cleanup(); });
  if (on) assert.equal((await app.phones.turnOn()).ok, true);
  return { app, mac, temp, connection, seen, phones: app.phones, port: () => app.phones.status().port };
}

// send(port, path, { method, headers, body }): headers go out as given; Host is the connection's unless said.
function send(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, fail) => {
    const all = { host: HOST, ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) };
    const req = request({ host: '127.0.0.1', port, path, method, headers: all, setHost: false, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', fail);
    req.end(body);
  });
}
// Bytes as written: the answer until the door closes the connection.
const raw = (port, text) => new Promise((ok) => {
  let got = '';
  const socket = connect(port, '127.0.0.1', () => socket.write(text));
  socket.setEncoding('utf8');
  socket.on('data', (c) => (got += c));
  socket.on('error', () => {});
  socket.on('close', () => ok(got));
  socket.setTimeout(3000, () => socket.destroy());
});

const cookies = (res) => Object.fromEntries([res.headers['set-cookie'] ?? []].flat().map((c) => c.split(';')[0].split(/=(.*)/s).slice(0, 2)));
const jar = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join('; ');
const field = (body) => /name="csrf" value="([0-9a-f]+)"/.exec(body)[1];
const FORM = { origin: ORIGIN, 'content-type': 'application/x-www-form-urlencoded', accept: HTMLS };
const post = (port, path, fields, cookie, headers = {}) => send(port, path, { method: 'POST', headers: { ...FORM, cookie, ...headers }, body: String(new URLSearchParams(fields)) });

// A browser opens /pair and types the code the Mac shows.
async function typeCode(s) {
  const first = await send(s.port(), '/pair');
  const csrf = cookies(first)['__Host-ob_csrf'];
  const { code } = s.phones.pairing.newCode();
  const typed = await post(s.port(), '/pair', { csrf, code }, jar({ '__Host-ob_csrf': csrf }));
  assert.equal(typed.status, 303);
  assert.equal(typed.headers.location, '/pair/wait');
  return { csrf, ticket: cookies(typed)['__Host-ob_try'], typed };
}
const wait = (s, ticket, method = 'GET') => send(s.port(), '/pair/wait', { method, headers: { cookie: jar({ '__Host-ob_try': ticket }) } });
const allow = (s) => assert.equal(s.phones.pairing.answer(s.phones.pairing.mac().request, true).ok, true);

// The whole way: returns what the phone keeps.
async function pair(s) {
  const { ticket } = await typeCode(s);
  allow(s);
  const yes = await wait(s, ticket);
  const key = cookies(yes)['__Host-ob_phone'];
  assert.ok(key);
  const home = await send(s.port(), '/', { headers: { cookie: jar({ '__Host-ob_phone': key }) } });
  const csrf = cookies(home)['__Host-ob_csrf'];
  const cookie = jar({ '__Host-ob_phone': key, '__Host-ob_csrf': csrf });
  return {
    key, csrf, cookie, home, yes, id: s.phones.status().phones.at(-1).id,
    get: (path, headers = {}) => send(s.port(), path, { headers: { cookie, accept: HTMLS, ...headers } }),
    post: (path, fields = {}, headers = {}) => post(s.port(), path, { csrf, ...fields }, cookie, headers),
  };
}

const EVERY = [...Object.keys(PAGES), '/', '/settings', '/nope', '/tasks/count', '/reminders/pay-rent', '/notes/garden', '/letters/tax/edit', '/career/applications/1/pdf/cv',
  '/career/applications.csv', '/career/confirm/0f8b9c1e-1111-4222-8333-444455556666', '/speak/status/20261228-101500-0a1b2c3d', '/restore/state', '/mac-app/state',
  '/static/career.css', '/static/copy.js', '/static/%2e%2e/server.mjs', '//reminders', '/reminders?x=1', '/pair/', '/pair/cancel', '/pairx', '/phone-sw.js/x'];

test('no connection (Windows and Linux): no door, and nothing else changes', async (t) => {
  const temp = makeTemp();
  for (const phone of [undefined, { connection: null }]) {
    const app = createApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, phone });
    assert.equal(app.phone, null);
    assert.equal(app.phones, null);
    app.close();
  }
  t.after(temp.cleanup);
});

test('off by default: the start opens nothing and writes nothing', async (t) => {
  const s = await setup(t, { on: false });
  await s.phones.start();
  assert.equal(s.phones.status().listening, false);
  assert.equal(existsSync(join(s.temp.dataDir, 'ui-state', 'phones.json')), false);
  assert.deepEqual(s.connection.calls, []);
});

test('unpaired: every address and method gets the same page, with nothing of the person in it', async (t) => {
  const s = await setup(t);
  const first = await send(s.port(), '/');
  assert.equal(first.status, 401);
  assert.match(first.body, /This phone is not connected/);
  assert.doesNotMatch(first.body, new RegExp(SECRET));
  const macPage = await send(s.mac.port, '/', { headers: { host: 'localhost' } });
  const lo = cookies(macPage).lo_csrf;
  const forged = {
    'x-forwarded-for': '127.0.0.1', 'x-forwarded-host': 'localhost', 'x-forwarded-proto': 'http', forwarded: 'host=localhost',
    'x-real-ip': '127.0.0.1', 'tailscale-user-login': 'sam@example.com', origin: `http://localhost:${s.mac.port}`, 'sec-fetch-site': 'same-origin',
  };
  const variants = [{}, forged, { cookie: `lo_csrf=${lo}` }, { cookie: 'lo_csrf=x; __Host-ob_csrf=y; __Host-ob_try=z' }];
  for (const headers of variants) {
    for (const path of EVERY) {
      const r = await send(s.port(), path, { headers });
      assert.equal(r.status, 401, path);
      assert.equal(r.body, first.body, path);
    }
  }
  for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE', 'PROPFIND']) {
    for (const path of ['/', '/reminders', '/static/career.css', '/pair/wait', ...(method === 'POST' ? ['/reminders/new', '/career/do/delete', '/letters/upload'] : ['/pair'])]) {
      if (method === 'HEAD' && path.startsWith('/pair')) continue; // the pairing pages themselves
      const r = await send(s.port(), path, { method, headers: { origin: ORIGIN } });
      assert.equal(r.status, 401, `${method} ${path}`);
      assert.equal(r.body, method === 'HEAD' ? '' : first.body, `${method} ${path}`);
    }
  }
  // A key that is not one (here the Mac's own token) only changes the words, the same everywhere.
  const gone = await send(s.port(), '/', { headers: { cookie: `__Host-ob_phone=${lo}` } });
  assert.equal(gone.status, 401);
  assert.match(gone.body, /no longer connected/);
  assert.equal((await send(s.port(), '/reminders', { headers: { cookie: `__Host-ob_phone=${'a'.repeat(43)}` } })).body, gone.body);
});

test('the connection and the address: tunnel mark, other ways and other hosts are refused', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  for (const headers of [{ 'tailscale-funnel-request': '?1' }, { 'tailscale-funnel-request': '' }, { 'x-test-public': '1' },
    { host: 'localhost' }, { host: `localhost:${s.port()}` }, { host: `127.0.0.1:${s.port()}` }, { host: `${HOST}:443` }, { host: `${HOST}.evil.example` }, { host: HOST.toUpperCase() }]) {
    for (const path of ['/', '/reminders', '/pair', '/static/style.css', '/phone-sw.js']) {
      const r = await p.get(path, headers);
      assert.equal(r.status, 403, `${path} ${JSON.stringify(headers)}`);
      assert.match(r.body, /This iPhone cannot open Ownbuddy right now\./);
    }
  }
  // A great many headers do not push the tunnel mark out of sight.
  const many = Array.from({ length: 2100 }, (_, i) => `${i.toString(36)}:\r\n`).join('');
  const answer = await raw(s.port(), `GET /reminders HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${p.cookie}\r\n${many}Tailscale-Funnel-Request: ?1\r\nConnection: close\r\n\r\n`);
  assert.doesNotMatch(answer, new RegExp(SECRET));
  assert.match(answer, /^HTTP\/1\.1 (403|431)/);
  assert.match(await raw(s.port(), `GET http://localhost/reminders HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${p.cookie}\r\nConnection: close\r\n\r\n`), /^HTTP\/1\.1 403/);
});

test('upgrade, connect, big and slow requests get nothing', async (t) => {
  const s = await setup(t, { phone: { limits: { headersTimeout: 300, requestTimeout: 600, connectionsCheckingInterval: 50 } } });
  const p = await pair(s);
  assert.equal(await raw(s.port(), `GET /reminders HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${p.cookie}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`), '');
  assert.equal(await raw(s.port(), `CONNECT localhost:${s.mac.port} HTTP/1.1\r\nHost: ${HOST}\r\n\r\n`), '');
  assert.match(await raw(s.port(), `GET / HTTP/1.1\r\nHost: ${HOST}\r\nX-Big: ${'a'.repeat(20000)}\r\n\r\n`), /^HTTP\/1\.1 431/);
  assert.match(await raw(s.port(), `GET / HTTP/1.1\r\nHost: ${HOST}\r\n`), /^(HTTP\/1\.1 408|$)/);
  // An unpaired body is never waited for.
  assert.match(await raw(s.port(), `POST /letters/upload HTTP/1.1\r\nHost: ${HOST}\r\nContent-Length: 900000000\r\n\r\nabc`), /^HTTP\/1\.1 401/);
  const csrf = cookies(await send(s.port(), '/pair'))['__Host-ob_csrf'];
  const big = await post(s.port(), '/pair', { csrf, code: '1'.repeat(2000) }, jar({ '__Host-ob_csrf': csrf }));
  assert.equal(big.status, 413);
});

test('pairing over HTTP: the form is checked, the key comes once, after the yes on the Mac', async (t) => {
  const s = await setup(t);
  const open = await send(s.port(), '/pair?code=482173');
  assert.equal(open.status, 200);
  assert.match(open.body, /value="482173"/);
  assert.doesNotMatch((await send(s.port(), '/pair?code=%22%3Cx')).body, /<x/);
  assert.match(open.headers['content-security-policy'], /manifest-src 'self'/);
  for (const c of open.headers['set-cookie']) assert.match(c, /HttpOnly; Secure; SameSite=Strict/);
  for (const path of ['/static/style.css', '/static/theme.js', '/static/icon-180.png', '/static/manifest.webmanifest', '/phone-sw.js', '/favicon.ico']) {
    assert.ok((await send(s.port(), path)).status < 300, path);
  }
  const csrf = cookies(open)['__Host-ob_csrf'];
  const { code } = s.phones.pairing.newCode();
  const cookie = jar({ '__Host-ob_csrf': csrf });
  assert.equal((await post(s.port(), '/pair', { csrf, code }, cookie, { origin: 'https://other.example' })).status, 403);
  assert.equal((await post(s.port(), '/pair', { csrf, code }, cookie, { origin: 'null', 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post(s.port(), '/pair', { code }, cookie)).status, 403);
  assert.equal((await post(s.port(), '/pair', { csrf, code }, '')).status, 403);
  assert.equal(s.phones.pairing.mac().state, 'code'); // none of them used a try
  assert.match((await post(s.port(), '/pair', { csrf, code: code === '000000' ? '111111' : '000000' }, cookie)).body, /4 tries left/);

  const { ticket } = await typeCode(s);
  const waiting = await wait(s, ticket);
  assert.match(waiting.body, new RegExp(s.phones.pairing.mac().number));
  assert.equal(waiting.headers['set-cookie'].some((c) => c.startsWith('__Host-ob_phone')), false);
  assert.equal((await send(s.port(), '/reminders')).status, 401);
  allow(s);
  assert.equal((await wait(s, ticket, 'HEAD')).headers['set-cookie'], undefined); // a look without a body uses nothing up
  const yes = await wait(s, ticket);
  assert.match(yes.body, /Your iPhone is connected/);
  assert.match(yes.headers['set-cookie'].join(), /__Host-ob_phone=[\w-]{43}; HttpOnly; Secure; SameSite=Strict; Path=\/; Max-Age=/);
  assert.equal(cookies(await wait(s, ticket))['__Host-ob_phone'], undefined);
  assert.equal(s.phones.status().phones.length, 1);
});

test('paired: reads and writes with its own token; Mac things are refused by the server', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const page = await p.get('/reminders');
  assert.equal(page.status, 200);
  assert.match(page.body, new RegExp(SECRET));
  assert.match(page.headers['content-security-policy'], /manifest-src 'self'/);
  assert.match(page.headers['set-cookie'][0], /^__Host-ob_csrf=.*Secure/);
  assert.equal((await p.get('/static/career.css')).status, 200);

  assert.equal((await p.get('/tasks/count')).status, 200);
  assert.equal(s.seen.length, 0); // Mac alerts still come
  await send(s.mac.port, '/tasks/count', { headers: { host: 'localhost' } });
  assert.equal(s.seen.length, 1);

  for (const path of ['/getting-ready', '/settings/backups', '/settings/check', '/sign-in', '/project', '/restore', '/mac-app/state']) {
    const r = await p.get(path);
    assert.equal(r.status, 403, path);
    assert.match(r.body, /Do this on your Mac/, path);
  }
  const small = await p.get('/settings'); // the phone's own page, never the Mac's
  assert.equal(small.status, 200);
  assert.match(small.body, /This is set up on your Mac/);
  assert.doesNotMatch(small.body, /modules-set/);
  for (const path of ['/career/do/update-now', '/career/do/modules-set', '/career/do/backup-now', '/career/do/restore-stop', '/career/draft/settings', '/settings/iphone/off', '/pair/wait']) {
    assert.equal((await p.post(path)).status, 403, path);
  }
  for (const kind of ['backup', 'restore', 'setup-claude']) {
    const r = await p.post('/career/do/run-start', { kind });
    assert.equal(r.status, 403, kind);
    assert.match(r.body, /Do this on your Mac/);
  }
  assert.doesNotMatch((await p.post('/career/do/run-start', { kind: 'evaluate' })).body, /Do this on your Mac/);
  assert.equal((await p.post('/career/do/run-cancel', { runId: '20261228-101500-0a1b2c3d' })).status, 404); // gone
  assert.equal((await p.get('/career/confirm/0f8b9c1e-1111-4222-8333-444455556666')).status, 404);
  assert.equal((await p.get('/reminders', { accept: '*/*', host: HOST })).status, 200);
  assert.equal((await send(s.port(), '/restore/state', { headers: { cookie: p.cookie } })).body, 'Forbidden');

  // Changes from another website, and port 3100's cookie and token.
  const add = { what: 'Water the plants', due: '2026-12-30' };
  const list = () => readFileSync(join(s.temp.dataDir, 'reminders.md'), 'utf8');
  for (const headers of [{ origin: 'https://other.example' }, { origin: `http://localhost:${s.mac.port}` }, { origin: 'null' }]) {
    assert.equal((await p.post('/reminders/new', add, headers)).status, 403, headers.origin);
  }
  const lo = cookies(await send(s.mac.port, '/reminders', { headers: { host: 'localhost' } })).lo_csrf;
  assert.equal((await post(s.port(), '/reminders/new', { ...add, csrf: lo }, jar({ '__Host-ob_phone': p.key, lo_csrf: lo, '__Host-ob_csrf': lo }))).status, 403);
  assert.doesNotMatch(list(), /Water the plants/);
  assert.equal((await p.post('/reminders/new', add)).status, 303);
  assert.match(list(), /Water the plants/);
  // Port 3100 as before.
  const mac = await send(s.mac.port, '/reminders', { headers: { host: 'localhost' } });
  assert.doesNotMatch(mac.headers['content-security-policy'], /manifest-src/);
  assert.match(mac.headers['set-cookie'][0], /^lo_csrf=/);
  assert.equal((await send(s.mac.port, '/reminders')).status, 403); // the phone's address does not open port 3100
});

// Sends the head and part of a form, and waits until the door has it.
async function halfPost(s, p) {
  const body = String(new URLSearchParams({ csrf: p.csrf, what: 'Cut short', due: '2026-12-30' }));
  const socket = connect(s.port(), '127.0.0.1');
  socket.on('error', () => {});
  let got = '';
  socket.on('data', (c) => (got += c));
  const closed = new Promise((ok) => socket.on('close', () => ok(got)));
  socket.write(`POST /reminders/new HTTP/1.1\r\nHost: ${HOST}\r\nOrigin: ${ORIGIN}\r\nCookie: ${p.cookie}\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: ${body.length + 5}\r\n\r\n${body}`);
  await new Promise((ok) => setTimeout(ok, 150));
  return closed;
}
const untouched = (s) => assert.doesNotMatch(readFileSync(join(s.temp.dataDir, 'reminders.md'), 'utf8'), /Cut short/);

test('Remove: the next request is refused, what is under way is cut, other phones stay', async (t) => {
  const s = await setup(t);
  const one = await pair(s);
  const two = await pair(s);
  const closed = halfPost(s, one);
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual(s.phones.removePhone(one.id), { ok: true });
  assert.equal(await closed, '');
  untouched(s);
  const next = await one.get('/reminders');
  assert.equal(next.status, 401);
  assert.doesNotMatch(next.body, new RegExp(SECRET));
  assert.equal((await two.get('/reminders')).status, 200);
});

test('Turn off: the door is closed, what is under way is cut, the connection is stopped', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const port = s.port();
  const closed = halfPost(s, p);
  await new Promise((ok) => setTimeout(ok, 150));
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: true });
  assert.equal(await closed, '');
  untouched(s);
  await assert.rejects(send(port, '/'), { code: 'ECONNREFUSED' });
  assert.deepEqual(s.phones.status(), { state: 'ok', on: false, port, origin: ORIGIN, phones: [], listening: false, problem: null });
  assert.deepEqual(s.connection.calls.at(-1), ['close', port]);
  assert.equal(s.phones.pairing.newCode().why, 'off');
  assert.equal((await send(s.mac.port, '/reminders', { headers: { host: 'localhost' } })).status, 200);
});

test('after a restart: on opens the same port again and the key still works; off stays off', async (t) => {
  const temp = makeTemp();
  const s = await setup(t, { temp: { ...temp, cleanup() {} } });
  const p = await pair(s);
  const port = s.port();
  s.phones.close();
  const again = await setup(t, { on: false, temp: { ...temp, cleanup() {} } });
  await again.phones.start();
  assert.equal(again.port(), port);
  assert.equal(again.phones.status().listening, true);
  assert.equal((await p.get('/reminders')).status, 200);
  await again.phones.turnOff();
  const third = await setup(t, { on: false, temp });
  await third.phones.start();
  assert.equal(third.phones.status().listening, false);
  await assert.rejects(send(port, '/'), { code: 'ECONNREFUSED' });
});

test('port taken: nothing moves by itself, port 3100 goes on, Check again picks a new port', async (t) => {
  const s = await setup(t);
  const port = s.port();
  s.phones.close();
  const other = await listen((req, res) => res.end('other'), port);
  t.after(other.close);
  s.connection.calls.length = 0;
  await s.phones.start({ retries: 1 });
  assert.equal(s.phones.status().problem, 'port');
  assert.equal(s.phones.status().listening, false);
  assert.equal(s.port(), port);
  assert.deepEqual(s.connection.calls, [['close', port]]); // nothing may point at the other program
  assert.equal((await send(s.mac.port, '/', { headers: { host: 'localhost' } })).status, 200);
  assert.equal((await s.phones.checkAgain()).ok, true);
  assert.notEqual(s.port(), port);
  assert.equal(s.phones.status().problem, null);
  assert.deepEqual(s.connection.calls.slice(1), [['check'], ['open', s.port(), port, ORIGIN]]);
  assert.equal((await send(s.port(), '/')).status, 401);
});

test('a connection that is not ready: turn on changes nothing; at start the door says what is wrong', async (t) => {
  const s = await setup(t, { on: false });
  for (const step of ['check', 'open']) {
    s.connection.answers[step] = 'signed-out';
    assert.deepEqual(await s.phones.turnOn(), { ok: false, code: 'signed-out' });
    assert.equal(s.phones.status().listening, false);
    assert.equal(s.phones.status().state, 'none');
    s.connection.answers[step] = null;
  }
  assert.equal((await s.phones.turnOn()).ok, true);
  s.phones.close();
  s.connection.answers.check = 'off';
  await s.phones.start();
  assert.deepEqual([s.phones.status().listening, s.phones.status().problem], [true, 'off']);
});

test('a damaged state file keeps the door closed; turning on again replaces it', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const file = join(s.temp.dataDir, 'ui-state', 'phones.json');
  const port = s.port(); // not told any more once the file is damaged
  writeFileSync(file, '{ broken');
  assert.equal((await send(port, '/reminders', { headers: { cookie: p.cookie } })).status, 403); // at once, with the door still open
  s.phones.close();
  await s.phones.start();
  assert.deepEqual([s.phones.status().listening, s.phones.status().problem], [false, 'broken']);
  assert.equal(readFileSync(file, 'utf8'), '{ broken');
  assert.equal((await s.phones.turnOn()).ok, true);
  assert.equal((await p.get('/reminders')).status, 401);
});

test('a restore under way: no pairing and no last use written; Remove and Turn off still work', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const { ticket } = await typeCode(s);
  allow(s);
  const hold = join(s.temp.dataDir, '.restore', 'hold');
  mkdirSync(join(s.temp.dataDir, '.restore'), { recursive: true });
  writeFileSync(hold, '{}');
  const busy = await wait(s, ticket);
  assert.equal(busy.status, 409);
  assert.equal(cookies(busy)['__Host-ob_phone'], undefined);
  assert.equal(s.phones.status().phones.length, 1);
  assert.equal((await p.post('/reminders/new', { what: 'Cut short', due: '2026-12-30' })).status, 409);
  untouched(s);
  for (const path of ['/settings/iphone/off', '/settings/iphone/remove']) {
    const r = await send(s.mac.port, path, { method: 'POST', headers: { host: 'localhost' } });
    assert.notEqual(r.status, 409, path); // task 9 answers them
  }
  assert.equal(s.phones.removePhone(p.id).ok, true);
  assert.equal((await s.phones.turnOff()).ok, true);
  rmSync(hold);
});

test('while files are put back at start, or could not be, the app is not made and no door opens', async (t) => {
  const s = await setup(t);
  const port = s.port();
  s.phones.close();
  let made = 0;
  for (const found of [{ state: 'blocked' }, null]) { // not finished, and "another copy is doing it now"
    const start = openApp({ dataDir: s.temp.dataDir, make: () => { made += 1; s.phones.start(); return s.app; }, finish: () => found, env: {} });
    start.open();
    const mac = await listen(start.handler);
    assert.match((await send(mac.port, '/', { headers: { host: 'localhost' } })).body, /being put back|has not opened/);
    await mac.close();
  }
  assert.equal(made, 0);
  await assert.rejects(send(port, '/'), { code: 'ECONNREFUSED' });
});

test('an error tells a phone nothing', async (t) => {
  const connection = createTestConnection();
  const s = await setup(t, { phone: { connection } });
  connection.accepts = () => { throw new Error('/Users/somebody/secret'); };
  const log = t.mock.method(console, 'error', () => {});
  const r = await send(s.port(), '/');
  assert.deepEqual([r.status, r.body], [500, 'Server error']);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [['ownbuddy ui: a phone request failed']]);
});

// ---- after the reviews of 28 Dec ----
test('one pasted job link from a phone is scored as a list of one, and "Apply for me" never starts', async (t) => {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/cv.md': '# Example Person\n\n## Summary\nMade up.\n', 'career/config/profile.yml': 'candidate:\n  full_name: Example Person\ntarget_roles:\n  primary:\n    - Engineer\n' });
  const s = await setup(t, { temp, runs: fakeRuns(temp.dataDir) });
  const p = await pair(s);
  const made = await p.post('/career/do/paste-jobs', { text: 'https://jobs.example.com/openings/42' });
  assert.equal(made.status, 303, made.body);
  assert.match(made.headers.location, /^\/career\/confirm\//, 'the app made its plan');
  const asked = await p.get(made.headers.location);
  assert.equal(asked.status, 200);
  assert.match(asked.body, /Read 1 pasted job and score the new ones\./);
  const done = await p.post(made.headers.location);
  assert.equal(done.status, 303, done.body);
  const list = await p.get(done.headers.location);
  assert.equal(list.status, 200);
  assert.match(list.body, /<title>Your pasted jobs/);
  assert.equal(existsSync(join(temp.dataDir, 'ui-state', 'one-click')), false);
});

test('a confirm page a phone may use keeps its button', async (t) => {
  const temp = makeTemp();
  const s = await setup(t, { temp, runs: fakeRuns(temp.dataDir) });
  const p = await pair(s);
  const made = await p.post('/career/do/run-start', { kind: 'research', target: 'Made-up Co' });
  assert.equal(made.status, 303, made.body);
  const page = await p.get(made.headers.location);
  assert.equal(page.status, 200);
  assert.ok(page.body.includes(`action="${made.headers.location}"`));
});

test('an error after a phone request puts only fixed words or a code in the log; the Mac keeps its lines', async (t) => {
  const logged = [];
  t.mock.method(console, 'error', (...a) => logged.push(a.join(' ')));
  let code;
  const s = await setup(t, { csrfToken: 'ab'.repeat(32), actions: { status: () => { throw Object.assign(new Error(`${SECRET} /Users/somebody`), code ? { code } : {}); } } });
  const p = await pair(s);
  assert.equal((await p.post('/career/do/status')).status, 500);
  code = 'ENOENT';
  await p.post('/career/do/status');
  assert.deepEqual(logged, ['ownbuddy ui: action error: from a phone', 'ownbuddy ui: action error: ENOENT']);
  logged.length = 0;
  const csrf = 'ab'.repeat(32);
  await send(s.mac.port, '/career/do/status', { method: 'POST', headers: { host: `127.0.0.1:${s.mac.port}`, origin: `http://127.0.0.1:${s.mac.port}`, 'content-type': FORM['content-type'], cookie: `lo_csrf=${csrf}` }, body: `csrf=${csrf}` });
  assert.deepEqual(logged, [`ownbuddy ui: action error: ${SECRET} /Users/somebody`]);
});

test('no log line of the app writes an error message as it is', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const bad = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.mjs'))
    .flatMap((f) => readFileSync(join(src, f), 'utf8').split('\n').filter((l) => /console\.\w+\(.*\.(message|stack)\b/.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(bad, []);
});

test('a "Do this on your Mac" page drawn inside the app carries no hidden marks', async (t) => {
  const s = await setup(t, { look: 'route' });
  const p = await pair(s);
  const r = await p.post('/career/do/run-start', { kind: 'backup' });
  assert.equal(r.status, 403);
  assert.match(r.body, /Do this on your Mac/);
  assert.equal(r.body, unmarked(r.body));
  assert.equal(Number(r.headers['content-length']), Buffer.byteLength(r.body));
});

test('a connected phone that opens /pair keeps its own form token', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const page = await p.get('/pair');
  assert.equal(cookies(page)['__Host-ob_csrf'], p.csrf);
  assert.equal(field(page.body), p.csrf);
  assert.equal((await p.post('/reminders/new', { what: 'Still works', due: '2026-12-30' })).status, 303);
});

test('open to the whole internet: the door closes, at start and at "Check again"', async (t) => {
  const s = await setup(t);
  const port = s.port();
  const gone = async () => {
    assert.equal(s.phones.status().listening, false);
    assert.equal(s.phones.status().problem, 'public');
    await assert.rejects(send(port, '/'), { code: 'ECONNREFUSED' });
  };
  for (const step of ['check', 'open']) {
    s.connection.answers[step] = 'public';
    assert.deepEqual(await s.phones.checkAgain(), { ok: false, code: 'public' });
    await gone();
    s.connection.answers[step] = null;
    assert.equal((await s.phones.checkAgain()).ok, true);
    assert.equal((await send(port, '/')).status, 401);
  }
  s.phones.close();
  s.connection.answers.check = 'public';
  await s.phones.start();
  await gone();
});

test('"Check again" when the connection cannot be pointed at the door: it says so, and clears once it can', async (t) => {
  let at = Date.parse('2026-12-28T10:00:00Z');
  const s = await setup(t, { phone: { now: () => new Date(at) } });
  const p = await pair(s);
  s.connection.answers.open = 'failed';
  assert.deepEqual(await s.phones.checkAgain(), { ok: false, code: 'failed' });
  assert.equal(s.phones.status().problem, 'failed');
  assert.equal(s.phones.status().phones.length, 1);
  await s.phones.refresh();
  assert.equal(s.phones.status().problem, 'failed', 'a good check alone does not clear it: the door is still not pointed at');
  s.connection.answers.open = null;
  at += 1000;
  await s.phones.refresh();
  assert.equal(s.phones.status().problem, 'failed', 'asked at most every few seconds');
  at += 5000;
  await s.phones.refresh();
  assert.equal(s.phones.status().problem, null);
  assert.equal((await p.get('/reminders')).status, 200);
});

test('a connection that is slow to answer does not hold a page', async (t) => {
  const connection = createTestConnection();
  const s = await setup(t, { phone: { connection } });
  s.phones.close();
  connection.answers.check = 'off';
  await s.phones.start();
  let answer;
  connection.check = () => new Promise((ok) => { answer = ok; });
  const before = Date.now();
  const page = await send(s.mac.port, '/settings', { headers: { host: 'localhost' } });
  assert.ok(Date.now() - before < 3000);
  assert.match(page.body, /Needs a fix/);
  answer({ ok: true, origin: ORIGIN });
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(s.phones.status().problem, null);
  assert.equal(s.phones.status().listening, true);
});

test('turned off while "Turn on" is still waiting: it ends off, and the connection is closed last', async (t) => {
  const connection = createTestConnection();
  const s = await setup(t, { on: false, phone: { connection } });
  const open = connection.open;
  let go;
  const waiting = new Promise((ok) => { go = ok; });
  let asked;
  const reached = new Promise((ok) => { asked = ok; });
  connection.open = async (port) => { asked(port); await waiting; return open(port); };
  const on = s.phones.turnOn();
  const port = await reached;
  const off = s.phones.turnOff();
  await assert.rejects(send(port, '/'), { code: 'ECONNREFUSED' }); // at once
  go();
  await on;
  assert.deepEqual(await off, { ok: true, closed: true });
  assert.equal(s.phones.status().on, false);
  assert.equal(s.phones.status().listening, false);
  assert.equal(connection.calls.at(-1)[0], 'close');
});

test('"Turn on" when the list of phones cannot be saved: nothing is left open', async (t) => {
  const temp = makeTemp();
  mkdirSync(join(temp.dataDir, 'ui-state', 'phones.json'), { recursive: true });
  const s = await setup(t, { on: false, temp });
  assert.deepEqual(await s.phones.turnOn(), { ok: false, code: 'failed' });
  assert.equal(s.phones.status().listening, false);
  assert.equal(s.connection.calls.at(-1)[0], 'close');
  await assert.rejects(send(s.connection.calls.find((c) => c[0] === 'open')[1], '/'), { code: 'ECONNREFUSED' });
});

test('turning phone access off leaves the timers of the app running', async (t) => {
  const s = await setup(t);
  await pair(s); // the first requests the app ever saw came from a phone
  await send(s.mac.port, '/', { headers: { host: 'localhost' } });
  const stopped = t.mock.method(globalThis, 'clearInterval');
  await s.phones.turnOff();
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(stopped.mock.callCount(), 0);
  await s.mac.close();
  assert.ok(stopped.mock.callCount() > 0, 'the app\'s own server does stop them');
});

// ---- the connection (specs/iphone.md, task 12, F and D) ----
const MIN = { well: 40, wrong: 15 }; // milliseconds: how often the door asks, for the tests only
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(what) {
  for (let i = 0; i < 300 && !what(); i += 1) await sleep(10);
  assert.ok(what(), 'in time');
}
const saved = (s) => JSON.parse(readFileSync(join(s.temp.dataDir, 'ui-state', 'phones.json'), 'utf8'));
const named = (connection) => connection.calls.map((c) => c[0]);
const NEW = 'https://new-name.example';

test('turn on with a public name: asked first, and only that exact name goes on', async (t) => {
  const connection = createTestConnection({ publishesName: true });
  const s = await setup(t, { on: false, phone: { connection } });
  assert.equal(s.phones.offered(), null);
  for (const name of [undefined, '', 'https://other.example']) {
    assert.deepEqual(await s.phones.turnOn({ name }), { ok: false, code: 'name' });
  }
  assert.equal(s.phones.offered(), ORIGIN);
  assert.deepEqual(named(connection), ['check', 'check', 'check']);
  assert.equal(s.phones.status().state, 'none');
  connection.origin = NEW; // renamed between the question and the press
  assert.deepEqual(await s.phones.turnOn({ name: ORIGIN }), { ok: false, code: 'name' });
  assert.equal(s.phones.offered(), NEW);
  assert.equal((await s.phones.turnOn({ name: NEW })).ok, true);
  await s.phones.turnOff();
  assert.equal((await s.phones.turnOn()).ok, true, 'agreed for as long as the app runs');
});

test('the name question comes before "no certificate"', async (t) => {
  const connection = createTestConnection({ publishesName: true });
  const s = await setup(t, { on: false, phone: { connection } });
  connection.answers.check = 'no-certificate';
  assert.deepEqual(await s.phones.turnOn(), { ok: false, code: 'name' });
  assert.deepEqual(await s.phones.turnOn({ name: ORIGIN }), { ok: false, code: 'no-certificate' });
  assert.equal(named(connection).includes('open'), false);
});

test('an entry of ours is there already: its port is taken first, or it is not ours', async (t) => {
  const s = await setup(t, { on: false });
  s.connection.at = 3109;
  assert.equal((await s.phones.turnOn()).ok, true);
  assert.equal(s.port(), 3109);
  await s.phones.turnOff();
  const other = await listen((req, res) => res.end('other'), 3109);
  t.after(other.close);
  s.connection.calls.length = 0;
  assert.deepEqual(await s.phones.turnOn(), { ok: false, code: 'other' });
  assert.deepEqual(named(s.connection), ['check']);
  assert.equal(s.phones.status().listening, false);
});

test('an entry that could not be taken away at the first turn on is tried again', async (t) => {
  const s = await setup(t, { on: false });
  Object.assign(s.connection.answers, { open: 'failed', left: true, close: 'failed' });
  assert.deepEqual(await s.phones.turnOn(), { ok: false, code: 'failed' });
  assert.equal(s.phones.status().closing, true);
  assert.deepEqual([saved(s).on, saved(s).closing, saved(s).phones], [false, true, []]);
  const { port } = saved(s);
  s.connection.calls.length = 0;
  await s.phones.start();
  assert.deepEqual(s.connection.calls, [['close', port]]);
  assert.equal(saved(s).closing, true);
  s.connection.answers.close = null;
  await s.phones.start();
  assert.equal('closing' in saved(s), false);
  s.connection.calls.length = 0;
  await s.phones.start();
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: true });
  assert.deepEqual(s.connection.calls, [], 'off and nothing owed: nothing is run');
});

test('turn off that cannot close is remembered until it can', async (t) => {
  const s = await setup(t);
  const port = s.port();
  s.connection.answers.close = 'failed';
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: false });
  assert.equal(saved(s).closing, true);
  s.connection.answers.close = null;
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: true });
  assert.deepEqual(s.connection.calls.at(-1), ['close', port]);
  assert.equal(s.phones.status().closing, undefined);
});

test('a new name in the connection: "renamed", and "Check again" asks before it saves the new address', async (t) => {
  const connection = createTestConnection({ publishesName: true });
  const s = await setup(t, { on: false, phone: { connection } });
  await s.phones.turnOn();
  await s.phones.turnOn({ name: ORIGIN });
  const port = s.port();
  s.phones.close();
  connection.origin = NEW;
  await s.phones.start();
  assert.equal(s.phones.status().problem, 'renamed');
  connection.calls.length = 0;
  assert.deepEqual(await s.phones.checkAgain(), { ok: false, code: 'name' });
  assert.deepEqual([s.phones.offered(), s.phones.status().origin, s.phones.status().problem], [NEW, ORIGIN, 'renamed']);
  assert.deepEqual(named(connection), ['check']);
  assert.equal((await s.phones.checkAgain({ name: NEW })).ok, true);
  assert.deepEqual([s.phones.status().origin, s.phones.status().problem, s.port()], [NEW, null, port]);
});

test('the regular check: asked once more, then open requests are cut; it clears by itself', async (t) => {
  const s = await setup(t, { phone: { every: MIN } });
  const p = await pair(s);
  const port = s.port();
  s.connection.calls.length = 0;
  await until(() => s.connection.calls.length >= 1);
  assert.deepEqual(s.connection.calls[0], ['check', port]);
  assert.equal(s.phones.status().problem, null);
  const real = s.connection.check;
  let once = true; // one failed answer is not enough
  s.connection.check = async (at) => { if (once) { once = false; return { ok: false, code: 'off' }; } return real(at); };
  await until(() => !once);
  await sleep(20);
  assert.equal(s.phones.status().problem, null);
  s.connection.check = real;
  s.connection.answers.check = 'signed-out';
  const closed = halfPost(s, p);
  assert.equal(await closed, '');
  assert.equal(s.phones.status().problem, 'signed-out');
  assert.equal(s.phones.status().listening, true, 'the door keeps its port');
  untouched(s);
  s.connection.answers.check = null;
  await until(() => s.phones.status().problem === null);
});

test('found open to the whole internet: the door closes and our own entry is taken away', async (t) => {
  const s = await setup(t, { phone: { every: MIN } });
  const port = s.port();
  s.connection.calls.length = 0;
  s.connection.answers.check = 'public';
  await until(() => s.connection.calls.some((c) => c[0] === 'close'));
  assert.deepEqual(s.connection.calls.slice(0, 2), [['check', port], ['close', port]], 'not asked twice first');
  assert.equal(s.phones.status().listening, false);
  assert.equal(s.phones.status().problem, 'public');
});

test('the timer stops at turn off and close, and does not keep the program alive', async (t) => {
  const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
  const s = await setup(t, { on: false });
  const before = timers();
  await s.phones.turnOn(); // 5 minutes to the next check
  assert.equal(timers(), before);
  const quick = await setup(t, { phone: { every: MIN, firstPort: 3105 } });
  await quick.phones.turnOff();
  const made = quick.connection.calls.length;
  await sleep(100);
  assert.equal(quick.connection.calls.length, made);
  await quick.phones.turnOn();
  quick.phones.close();
  const after = quick.connection.calls.length;
  await sleep(100);
  assert.equal(quick.connection.calls.length, after);
});

// ---- after the security review of the connection ----
const closes = (s) => s.connection.calls.filter((c) => c[0] === 'close').map((c) => c[1]);

test('port taken while the connection is down: closing is tried again until it works', async (t) => {
  const s = await setup(t, { phone: { every: MIN } });
  const port = s.port();
  s.phones.close();
  const other = await listen((req, res) => res.end('other'), port);
  t.after(other.close);
  s.connection.answers.close = 'off';
  s.connection.calls.length = 0;
  await s.phones.start();
  await until(() => closes(s).length >= 3);
  s.connection.answers.close = null;
  const failed = closes(s).length;
  await until(() => closes(s).length > failed);
  const done = closes(s).length;
  await sleep(100);
  assert.equal(closes(s).length, done, 'closed once it worked, and no more');
  assert.deepEqual([...new Set(closes(s))], [port]);
  assert.equal(s.phones.status().problem, 'port');
});

// On at one port; another program takes it, so "Check again" moves to a new one.
async function moved(t, then) {
  const s = await setup(t);
  const first = s.port();
  s.phones.close();
  const other = await listen((req, res) => res.end('other'), first);
  t.after(other.close);
  await s.phones.start();
  then(s);
  s.connection.calls.length = 0;
  await s.phones.checkAgain();
  return { s, first, second: s.connection.calls.find((c) => c[0] === 'open')[1] };
}

test('moved to a new port and the entry could not be taken back: that port is saved and closed at turn off', async (t) => {
  const { s, first, second } = await moved(t, (x) => Object.assign(x.connection.answers, { open: 'failed', left: true }));
  assert.notEqual(second, first);
  assert.equal(saved(s).port, second);
  assert.equal(saved(s).origin, ORIGIN);
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: true });
  assert.ok(closes(s).includes(second));
});

test('moved to a new port that could not be written: turn off closes that one too', { skip: process.getuid?.() === 0 }, async (t) => {
  let dir;
  const { s, first, second } = await moved(t, (x) => { dir = join(x.temp.dataDir, 'ui-state'); chmodSync(dir, 0o500); });
  chmodSync(dir, 0o700);
  assert.equal(saved(s).port, first);
  s.connection.answers.close = 'failed';
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: false }, 'not said to be closed');
  assert.deepEqual(closes(s).slice(-2), [first, second]);
  s.connection.answers.close = null;
  assert.deepEqual(await s.phones.turnOff(), { ok: true, closed: true });
  assert.deepEqual(closes(s).slice(-2), [first, second]);
});

test('the connection is pointed only at the name that was agreed to', async (t) => {
  const s = await setup(t, { on: false });
  await s.phones.turnOn();
  assert.deepEqual(s.connection.calls.find((c) => c[0] === 'open').at(-1), ORIGIN);
});

test('while all is well it is asked at the long interval, and soon after the clock has jumped', async (t) => {
  const s = await setup(t, { phone: { every: { well: 60000, wrong: 15 } } });
  await sleep(80);
  const checks = () => s.connection.calls.filter((c) => c[0] === 'check' && c.length > 1).length;
  assert.equal(checks(), 1);
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 60 * 60 * 1000); // the Mac slept for an hour
  await until(() => checks() === 2);
});

// ---- after QA of 2 January ----
test('left somewhere that cannot be told: the old port stays in the file, both are closed and both may be taken over', async (t) => {
  const { s, first, second } = await moved(t, (x) => Object.assign(x.connection.answers, { open: 'failed', left: 'unknown' }));
  assert.equal(saved(s).port, first);
  s.connection.calls.length = 0;
  s.connection.answers.open = 'failed';
  await s.phones.checkAgain();
  assert.deepEqual([s.connection.calls[1][0], s.connection.calls[1][2]], ['open', [first, second]]);
  s.connection.calls.length = 0;
  await s.phones.turnOff();
  assert.deepEqual(closes(s).sort(), [first, second].sort());
});

test('found public: the words stay, also after the entry is gone, until "Check again"', async (t) => {
  let at = Date.parse('2026-12-28T10:00:00Z');
  const s = await setup(t, { phone: { now: () => new Date(at), every: MIN } });
  s.connection.answers.check = 'public';
  await until(() => s.phones.status().problem === 'public');
  s.connection.answers.check = 'failed'; // what it says once our own entry is gone
  at += 6000;
  await s.phones.refresh();
  await sleep(80);
  assert.equal(s.phones.status().problem, 'public');
  s.connection.answers.check = null;
  at += 6000;
  await s.phones.refresh();
  assert.deepEqual([s.phones.status().problem, s.phones.status().listening], ['public', false]);
  assert.equal((await s.phones.checkAgain()).ok, true);
  assert.equal(s.phones.status().problem, null);
});

test('a phone the door refuses gets one short page, the same for every reason', async (t) => {
  const s = await setup(t);
  const p = await pair(s);
  const pages = [];
  for (const headers of [{ 'tailscale-funnel-request': '?1' }, { 'x-test-public': '1' }, { host: 'localhost' }]) {
    for (const path of ['/', '/reminders', '/static/style.css']) {
      const r = await p.get(path, headers);
      assert.equal(r.status, 403);
      assert.match(r.headers['content-type'], /^text\/html/);
      pages.push(r.body);
    }
  }
  assert.equal(new Set(pages).size, 1);
  assert.match(pages[0], /This iPhone cannot open Ownbuddy right now\. On your Mac, open Settings, iPhone\./);
  assert.doesNotMatch(pages[0], new RegExp(`${SECRET}|made-up-mac|<link|<script|funnel|login`, 'i'));
});

// The same Ownbuddy started again: nothing of the ports is left in memory.
async function restarted(t, s) {
  s.phones.close();
  return setup(t, { on: false, temp: { ...s.temp, cleanup() {} } });
}

test('a port that cannot be told about is kept over a restart, for "Check again" and "Turn off"', async (t) => {
  const { s, first, second } = await moved(t, (x) => Object.assign(x.connection.answers, { open: 'failed', left: 'unknown' }));
  assert.deepEqual(saved(s).held, [second]);
  const next = await restarted(t, s);
  next.connection.answers.close = 'off';
  await next.phones.start();
  assert.deepEqual(closes(next), [first, second]);
  assert.deepEqual(saved(next).held, [second], 'kept while it cannot be closed');
  next.connection.answers.open = 'failed';
  next.connection.calls.length = 0;
  await next.phones.checkAgain();
  assert.deepEqual(next.connection.calls.find((c) => c[0] === 'open')[2], [first, second]);
  const last = await restarted(t, next);
  assert.deepEqual(await last.phones.turnOff(), { ok: true, closed: true });
  assert.ok(closes(last).includes(second));
  assert.equal('held' in saved(last), false, 'gone once a read back shows it');
  assert.equal('closing' in saved(last), false);
});

test('once "Check again" has opened, nothing else is held', async (t) => {
  const { s } = await moved(t, (x) => Object.assign(x.connection.answers, { open: 'failed', left: 'unknown' }));
  const next = await restarted(t, s);
  assert.equal((await next.phones.checkAgain()).ok, true);
  assert.equal('held' in saved(next), false);
});

test('turned off while "Check again" is still opening at a new port: that port is closed too', async (t) => {
  let reached;
  let go;
  const waiting = new Promise((ok) => { go = ok; });
  const asked = new Promise((ok) => { reached = ok; });
  const { s, first } = await (async () => {
    const x = await setup(t);
    const port = x.port();
    x.phones.close();
    const other = await listen((req, res) => res.end('other'), port);
    t.after(other.close);
    await x.phones.start();
    return { s: x, first: port };
  })();
  const open = s.connection.open;
  s.connection.open = async (port, ...more) => { reached(port); await waiting; return open(port, ...more); };
  const again = s.phones.checkAgain();
  const second = await asked;
  s.connection.calls.length = 0;
  const off = s.phones.turnOff();
  go();
  await again;
  await off;
  assert.deepEqual(closes(s).sort(), [first, second].sort());
});
