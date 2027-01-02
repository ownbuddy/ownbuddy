// Phone access as it is shipped (specs/iphone.md, design of task 12, G and J 12.5): on for the Mac only, quiet while it is
// off, and the whole way through the real connection and the real gate. The Tailscale here is always the made-up
// program in a temp folder; the real one is never looked for, started or asked.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { PAGES } from '../src/pages-map.mjs';
import { shippedPhone } from '../src/phone/shipped.mjs';
import { createTailscale } from '../src/phone/tailscale.mjs';
import { HOST, LOGIN, OFF, ON, makeTailscale } from './fake-tailscale.mjs';
import { makeTemp, writeFiles, get, TODAY } from './helpers.mjs';

const TOKEN = 'ab'.repeat(32);
const PAGE = '/settings/iphone';
const FIRST = 3116;
const ORIGIN = `https://${HOST}`;
const NO_SHEBANG = process.platform === 'win32'; // the made-up program is a script that names its own node

const doors = () => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;

function ask(port, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, fail) => {
    const all = { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) };
    const req = request({ host: '127.0.0.1', port, path, method, headers: all, setHost: !headers.host, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', fail);
    req.end(body);
  });
}

// An Ownbuddy with made-up data. phone: what createApp gets; nothing is what Windows and Linux get.
async function setup(t, { phone, look = 'route', temp = makeTemp() } = {}) {
  writeFiles(temp.dataDir, { 'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-20 | Water the plants | other | manual | open | |\n\n## Done\n\n| Due | What | Module | Done on | Note |\n|---|---|---|---|---|\n' });
  const app = createApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, modules: ALL_ON, look, csrfToken: TOKEN, fetchRates: async () => '', alerts: { pageSeen() {}, onSettled() {}, notify() {} }, phone });
  const server = createServer(app);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  t.after(async () => { app.phones?.close(); app.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); temp.cleanup(); });
  const get_ = (path) => ask(port, path);
  const press = async (path, fields = {}) => {
    const r = await ask(port, path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${port}`, cookie: `lo_csrf=${TOKEN}` }, body: String(new URLSearchParams({ csrf: TOKEN, ...fields })) });
    assert.equal(r.status, 303, `${path}: ${r.body}`);
    return { to: r.headers.location, ...(await get_(r.headers.location)) };
  };
  return { app, temp, port, get: get_, press };
}

const madeUp = (fake, more = {}) => ({ connection: createTailscale({ path: fake.path }), firstPort: FIRST, ...more });

test('shipped: Tailscale on the Mac, nothing on Windows and Linux, and a switch that only turns it off', () => {
  assert.equal(shippedPhone('darwin', {}).connection.id, 'tailscale');
  for (const platform of ['win32', 'linux', 'freebsd']) assert.equal(shippedPhone(platform, {}), undefined, platform);
  assert.equal(shippedPhone('darwin', { OWNBUDDY_PHONE: '0' }), undefined);
  assert.equal(shippedPhone('linux', { OWNBUDDY_PHONE: '1' }), undefined);
  assert.match(readFileSync(new URL('../server.mjs', import.meta.url), 'utf8'), /createApp\(\{[^}]*phone: shippedPhone\(\)/);
});

// Every page but the set-up page is looked at; then the set-up page too, which asks nothing either.
test('off: starting and opening pages starts no program, opens no port and writes nothing', { skip: NO_SHEBANG }, async (t) => {
  const fake = makeTailscale(t);
  const before = doors();
  const s = await setup(t, { phone: madeUp(fake) });
  await s.app.phones.start({ retries: 1 });
  for (const path of [...Object.keys(PAGES), '/', '/settings', '/tasks/count']) await s.get(path);
  await s.get(PAGE);
  assert.deepEqual(fake.calls(), []);
  assert.equal(doors(), before + 1, 'only the app\'s own port');
  assert.equal(s.app.phones.status().listening, false);
  assert.equal(existsSync(join(s.temp.dataDir, 'ui-state', 'phones.json')), false);
});

test('off on a Mac: Settings gains the card, marked Beta, and its jump link; every other page is byte for byte the same', { skip: NO_SHEBANG }, async (t) => {
  for (const look of ['classic', 'route']) {
    const fake = makeTailscale(t);
    const plain = await setup(t, { look });
    const mac = await setup(t, { look, phone: madeUp(fake) });
    // Each has its own folders; what differs by itself (folder names, fresh ids) is made the same.
    const same = (s, body) => body.replaceAll(s.temp.dataDir, 'DATA').replaceAll(s.temp.rootDir, 'ROOT').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID');
    for (const path of [...Object.keys(PAGES), '/', '/nope'].filter((p) => p !== '/settings')) {
      const [a, b] = [await plain.get(path), await mac.get(path)];
      assert.equal(b.status, a.status, `${look} ${path}`);
      assert.equal(same(mac, b.body), same(plain, a.body), `${look} ${path}`);
    }
    const [a, b] = [same(plain, (await plain.get('/settings')).body), same(mac, (await mac.get('/settings')).body)];
    const card = /<section class="card" id="iphone">.*?<\/section>/s.exec(b)?.[0];
    assert.match(card, /<h2>Ownbuddy on your iPhone <span class="badge[^"]*">Beta<\/span>.*>Off</s);
    assert.doesNotMatch(a, /iphone/i);
    assert.equal(b.replace(card, '').replace(/<a href="#iphone">iPhone<\/a>/, '').replace(/\s+/g, ' '), a.replace(/\s+/g, ' '), look);
    assert.match((await mac.get(PAGE)).body, />Beta</);
    assert.deepEqual(fake.calls(), []);
  }
});

test('Windows and Linux: no card, no page, no door', async (t) => {
  const s = await setup(t, { phone: shippedPhone('win32', {}) });
  assert.equal(s.app.phones, null);
  assert.equal(s.app.phone, null);
  assert.doesNotMatch((await s.get('/settings')).body, /iphone/i);
  assert.equal((await s.get(PAGE)).status, 404);
});

// The real server.mjs, as it is shipped. NODE_TEST_CONTEXT goes with it, so it could not start the real program.
// NODE_OPTIONS too: the GitHub-like run says there that this is Linux.
async function server(t, extra) {
  const temp = makeTemp();
  const home = join(temp.dataDir, '..', 'home');
  mkdirSync(home, { recursive: true });
  const free = createServer();
  await new Promise((ok) => free.listen(0, '127.0.0.1', ok));
  const { port } = free.address();
  await new Promise((ok) => free.close(ok));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { PATH: process.env.PATH, HOME: home, TMPDIR: tmpdir(), NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT ?? 'child', ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}), PORT: String(port), OWNBUDDY_DATA_DIR: temp.dataDir, OWNBUDDY_ROOT: temp.rootDir, OWNBUDDY_BACKUP_DIR: join(home, 'backups'), OWNBUDDY_UPDATE_CHECK: '0', OWNBUDDY_JOBS: '0', OWNBUDDY_MAC_APP: '0', OWNBUDDY_ALERTS: '0', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ended = new Promise((ok) => child.once('exit', ok));
  t.after(async () => { child.kill('SIGKILL'); await ended; temp.cleanup(); });
  await new Promise((ok, no) => {
    child.stdout.on('data', (d) => { if (String(d).includes('http://localhost')) ok(); });
    child.once('exit', (code) => no(new Error(`server.mjs ended with ${code}`)));
  });
  return { temp, settings: (await get(port, '/settings')).body };
}

test('the real server: the card on a Mac only, none with OWNBUDDY_PHONE=0, and nothing is turned on', async (t) => {
  const shipped = await server(t, {});
  assert.equal(shipped.settings.includes('id="iphone"'), process.platform === 'darwin');
  assert.equal(existsSync(join(shipped.temp.dataDir, 'ui-state', 'phones.json')), false);
  assert.doesNotMatch((await server(t, { OWNBUDDY_PHONE: '0' })).settings, /id="iphone"/);
});

// A phone, as Tailscale hands its requests to the door.
function phoneAt(s, host) {
  const origin = `https://${host}`;
  const came = { host, 'tailscale-user-login': LOGIN };
  const cookies = (res) => Object.fromEntries([res.headers['set-cookie'] ?? []].flat().map((c) => c.split(';')[0].split(/=(.*)/s).slice(0, 2)));
  const door = () => s.app.phones.status().port;
  const send = (path, headers = {}) => ask(door(), path, { headers: { ...came, ...headers } });
  const post = (path, fields, cookie) => ask(door(), path, { method: 'POST', headers: { ...came, origin, cookie, accept: 'text/html', 'content-type': 'application/x-www-form-urlencoded' }, body: String(new URLSearchParams(fields)) });
  async function pair() {
    const first = await send('/pair');
    const csrf = cookies(first)['__Host-ob_csrf'];
    const { code } = s.app.phones.pairing.newCode();
    const typed = await post('/pair', { csrf, code }, `__Host-ob_csrf=${csrf}`);
    assert.equal(typed.status, 303, typed.body);
    const ticket = cookies(typed)['__Host-ob_try'];
    await s.press(`${PAGE}/answer`, { request: s.app.phones.pairing.mac().request, allow: 'yes' });
    const yes = await send('/pair/wait', { cookie: `__Host-ob_try=${ticket}` });
    const key = cookies(yes)['__Host-ob_phone'];
    assert.ok(key);
    return `__Host-ob_phone=${key}`;
  }
  return { send, pair, page: (path, cookie) => send(path, { cookie, accept: 'text/html' }) };
}

test('the whole way: turn on, name, pair, rename, public, turn off, restart', { skip: NO_SHEBANG }, async (t) => {
  const NEW = 'new-name.made-up.ts.net';
  const fake = makeTailscale(t);
  const s = await setup(t, { phone: madeUp(fake) });
  const did = () => fake.calls().filter((c) => c.kind === 'on' || c.kind === 'off').map((c) => c.argv);

  const named = await s.press(`${PAGE}/on`);
  assert.equal(named.to, `${PAGE}?ask=name`);
  assert.ok(named.body.includes(ORIGIN));
  assert.deepEqual(did(), [], 'nothing is shared before the name was agreed to');
  assert.equal((await s.press(`${PAGE}/on`, { name: ORIGIN })).to, PAGE);
  const { port } = s.app.phones.status();
  assert.deepEqual(did(), [ON(port)]);

  const old = phoneAt(s, HOST);
  const cookie = await old.pair();
  assert.match((await old.page('/reminders', cookie)).body, /Water the plants/);
  assert.equal((await ask(port, '/reminders', { headers: { host: HOST, cookie } })).status, 403, 'not the owner\'s login');

  // The Mac is renamed in Tailscale; found at the next start.
  fake.set({ host: NEW });
  s.app.phones.close();
  await s.app.phones.start();
  assert.match((await s.get(PAGE)).body, /Your Mac has a new name in Tailscale\./);
  assert.equal((await old.page('/reminders', cookie)).status, 403);
  assert.equal((await s.press(`${PAGE}/check`)).to, `${PAGE}?ask=name`);
  assert.equal((await s.press(`${PAGE}/check`, { name: `https://${NEW}` })).to, PAGE);
  assert.equal(s.app.phones.status().origin, `https://${NEW}`);
  assert.equal(s.app.phones.status().problem, null);
  const renamed = phoneAt(s, NEW);
  const again = await renamed.pair();
  assert.equal((await renamed.page('/reminders', again)).status, 200);

  // Somebody opens it to the whole internet: the door closes and our own entry goes.
  fake.set({ serve: { ...fake.serve(), AllowFunnel: { [`${NEW}:443`]: true } } });
  s.app.phones.close();
  await s.app.phones.start();
  assert.deepEqual([s.app.phones.status().listening, s.app.phones.status().problem], [false, 'public']);
  assert.deepEqual(did().at(-1), OFF);
  await assert.rejects(ask(port, '/'), { code: 'ECONNREFUSED' });
  assert.equal((await s.press(`${PAGE}/check`)).to, PAGE);
  assert.equal(s.app.phones.status().problem, null);

  assert.equal((await s.press(`${PAGE}/off`)).to, `${PAGE}?done=off`);
  assert.equal(fake.serve().Web?.[`${NEW}:443`], undefined);
  assert.equal(s.app.phones.status().closing, undefined);
  const calls = fake.calls().length;
  s.app.phones.close();
  await s.app.phones.start();
  await s.get('/settings');
  assert.equal(fake.calls().length, calls, 'off: a restart runs nothing');
  assert.equal(s.app.phones.status().listening, false);
});

// Another program holds the saved port, nothing could be closed at start, and then neither On nor Off works.
test('a failed move keeps the port the entry is really at: "Check again" works later and "Turn off" removes it', { skip: NO_SHEBANG }, async (t) => {
  const fake = makeTailscale(t);
  const s = await setup(t, { phone: madeUp(fake) });
  await s.press(`${PAGE}/on`, { name: ORIGIN });
  const first = s.app.phones.status().port;
  s.app.phones.close();
  const other = createServer((req, res) => res.end('other'));
  await new Promise((ok) => other.listen(first, '127.0.0.1', ok));
  t.after(() => { other.closeAllConnections(); other.close(); });
  fake.set({ down: true });
  await s.app.phones.start();
  assert.equal(s.app.phones.status().problem, 'port');

  fake.set({ down: false, noopOn: true, noopOff: true });
  await s.press(`${PAGE}/check`);
  await s.press(`${PAGE}/check`);
  assert.equal(s.app.phones.status().port, first, 'the entry is still at the old port');
  assert.match((await s.press(`${PAGE}/off`)).to, /done=off-open/, 'not said to be closed');
  assert.equal(s.app.phones.status().closing, true);

  // The same again, and this time the program works at the second try.
  fake.set({ noopOn: false, noopOff: false, serve: {} });
  await s.press(`${PAGE}/off`);
  await s.press(`${PAGE}/on`, { name: ORIGIN });
  const port = s.app.phones.status().port;
  s.app.phones.close();
  const second = createServer((req, res) => res.end('other'));
  await new Promise((ok) => second.listen(port, '127.0.0.1', ok));
  t.after(() => { second.closeAllConnections(); second.close(); });
  fake.set({ down: true });
  await s.app.phones.start();
  fake.set({ down: false, noopOn: true, noopOff: true });
  await s.press(`${PAGE}/check`);
  fake.set({ noopOn: false, noopOff: false });
  await s.press(`${PAGE}/check`);
  const moved = s.app.phones.status();
  assert.equal(moved.problem, null);
  assert.notEqual(moved.port, port);
  assert.equal(fake.serve().Web[`${HOST}:443`].Handlers['/'].Proxy, `http://127.0.0.1:${moved.port}`);
  assert.equal((await s.press(`${PAGE}/off`)).to, `${PAGE}?done=off`);
  assert.deepEqual(fake.serve(), {});
});

test('the entry is somewhere that cannot be read, then a restart: "Turn off" still removes it', { skip: NO_SHEBANG }, async (t) => {
  const fake = makeTailscale(t);
  const s = await setup(t, { phone: madeUp(fake) });
  await s.press(`${PAGE}/on`, { name: ORIGIN });
  const first = s.app.phones.status().port;
  s.app.phones.close();
  const other = createServer((req, res) => res.end('other'));
  await new Promise((ok) => other.listen(first, '127.0.0.1', ok));
  t.after(() => { other.closeAllConnections(); other.close(); });
  fake.set({ down: true });
  await s.app.phones.start();
  fake.set({ down: false, deaf: true, noopOff: true }); // On works, then nothing can be read and Off does nothing
  await s.press(`${PAGE}/check`);
  const at = Number(fake.serve().Web[`${HOST}:443`].Handlers['/'].Proxy.split(':').at(-1));
  assert.notEqual(at, first);
  assert.equal(s.app.phones.status().port, first);
  s.app.phones.close();

  fake.set({ deaf: false, noopOff: false });
  const next = await setup(t, { phone: madeUp(fake), temp: { ...s.temp, cleanup() {} } });
  assert.equal((await next.press(`${PAGE}/off`)).to, `${PAGE}?done=off`);
  assert.deepEqual(fake.serve(), {});
});
