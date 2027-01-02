// The Mac's side of "Ownbuddy on your iPhone": the Settings card and /settings/iphone (specs/iphone.md, "Settings card" to
// "Phone list, remove, turn off"). Everything runs on temp folders with the made-up connection.
import './guard-env.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../src/app.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { qrSvg } from '../src/phone/qr.mjs';
import { createTestConnection, ORIGIN } from './phone-connection.mjs';
import { makeTemp, TODAY } from './helpers.mjs';

const TOKEN = 'ab'.repeat(32);
const PAGE = '/settings/iphone';

async function setup(t, { connection = createTestConnection(), on = true, look = 'classic' } = {}) {
  const temp = makeTemp();
  let time = Date.parse('2026-12-28T12:00:00Z');
  const logged = [];
  t.mock.method(console, 'error', (...a) => logged.push(a.join(' ')));
  t.mock.method(console, 'log', (...a) => logged.push(a.join(' ')));
  const app = createApp({
    dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, modules: ALL_ON, look, csrfToken: TOKEN, fetchRates: async () => '',
    alerts: { pageSeen() {}, onSettled() {}, notify() {} }, phone: connection ? { connection, firstPort: 3111, now: () => new Date(time) } : undefined,
  });
  const server = createServer(app);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  t.after(async () => { app.phones?.close(); app.close(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); temp.cleanup(); });
  if (on && connection) assert.equal((await app.phones.turnOn()).ok, true);

  const send = (method, path, body, headers = {}) => new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: text }));
    });
    req.on('error', fail);
    req.end(body);
  });
  const get = (path = PAGE) => send('GET', path);
  const post = (path, fields = {}, headers = {}) => send('POST', path, String(new URLSearchParams({ csrf: TOKEN, ...fields })), {
    'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${port}`, cookie: `lo_csrf=${TOKEN}`, ...headers,
  });
  // Press, then follow to the page it leads to.
  const press = async (path, fields) => {
    const r = await post(path, fields);
    assert.equal(r.status, 303, `${path}: ${r.body}`);
    return { to: r.headers.location, ...(await get(r.headers.location)) };
  };
  // A phone types the code the Mac shows; returns what that phone keeps.
  const typeCode = () => app.phones.pairing.submit(app.phones.pairing.mac().code);
  const addPhone = () => {
    app.phones.pairing.newCode();
    const { ticket } = typeCode();
    app.phones.pairing.answer(app.phones.pairing.mac().request, true);
    const yes = app.phones.pairing.wait(ticket);
    assert.equal(yes.state, 'yes');
    return { ...app.phones.status().phones.at(-1), key: yes.key };
  };
  return { app, temp, connection, get, post, press, send, logged, typeCode, addPhone, later: (ms) => { time += ms; } };
}

// The page itself, without the menu before it and the keyboard help after it.
const main = (body) => body.slice(body.indexOf('id="main"'), body.indexOf('</main>'));
const buttons = (body) => [...main(body).matchAll(/<(?:button[^>]*type="submit"|a class="btn[^"]*")[^>]*>([^<]*)</g)].map((m) => m[1].trim());
const REFRESH = /<meta http-equiv="refresh" content="(\d+)/;

test('without a connection: no card, no jump link, no page, and no action', async (t) => {
  const s = await setup(t, { connection: null });
  const settings = await s.get('/settings');
  assert.equal(settings.status, 200);
  assert.doesNotMatch(settings.body, /iphone/i);
  assert.equal((await s.get()).status, 404);
  for (const what of ['on', 'code', 'off']) assert.notEqual((await s.post(`${PAGE}/${what}`)).status, 303, what);
});

test('Settings card: off, no phone, phones, needs a fix', async (t) => {
  const s = await setup(t, { on: false });
  const card = async () => /<section class="card" id="iphone">.*?<\/section>/s.exec((await s.get('/settings')).body)[0];
  assert.match((await s.get('/settings')).body, /<a href="#iphone">iPhone<\/a>/);
  assert.match(await card(), />Off<.*Your files stay on this Mac.*Your Mac must be switched on and awake.*href="\/settings\/iphone">Set it up</s);
  await s.app.phones.turnOn();
  assert.match(await card(), />On<.*No phone is connected yet\..*action="\/settings\/iphone\/code".*>Connect a phone</s);
  s.addPhone();
  assert.match(await card(), /1 phone is connected\..*>Manage phones</s);
  s.addPhone();
  assert.match(await card(), /2 phones are connected\./);
  s.connection.answers.open = 'signed-out';
  await s.app.phones.checkAgain();
  assert.match(await card(), />Needs a fix<.*Your iPhone cannot reach this Mac right now\..*>See what is wrong</s);
});

test('set up asks first, then turns on; a GET never does', async (t) => {
  const s = await setup(t, { on: false });
  const first = await s.get();
  assert.match(first.body, /<h1>Set up your iPhone<\/h1>/);
  assert.match(first.body, /1\. Know what you need.*2\. Connect your Mac and iPhone.*3\. Turn it on/s);
  assert.match(first.body, /Made-up Link/); // the words come from the connection
  assert.deepEqual(buttons(first.body), ['Turn on', 'Not now']);
  assert.equal(s.app.phones.status().on, false);
  const on = await s.press(`${PAGE}/on`);
  assert.equal(s.app.phones.status().on, true);
  assert.match(on.body, /No phone is connected yet\..*Have your iPhone next to you\./s);
  assert.deepEqual(buttons(on.body), ['Connect a phone', 'Turn off']);
});

// The door is opened while a page of the new look is being answered: what it says later must still be plain.
test('turned on from the page in the new look, the phone pages carry no hidden mark', async (t) => {
  const s = await setup(t, { on: false, look: 'route' });
  await s.press(`${PAGE}/on`);
  const { port } = s.app.phones.status();
  const phone = await new Promise((ok, fail) => {
    request({ host: '127.0.0.1', port, path: '/pair', headers: { host: new URL(ORIGIN).host }, setHost: false, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (text += c));
      res.on('end', () => ok({ status: res.statusCode, body: text }));
    }).on('error', fail).end();
  });
  assert.equal(phone.status, 200);
  assert.doesNotMatch(phone.body, /[\uFDD0-\uFDEF]/);
});

test('every failure of turning on has its words and Check again', async (t) => {
  const s = await setup(t, { on: false });
  for (const code of ['missing', 'signed-out', 'off', 'no-certificate', 'public']) {
    s.connection.answers.check = code;
    const r = await s.press(`${PAGE}/on`);
    assert.match(r.body, new RegExp(`<strong>${s.connection.words.failures[code][0].replace(/\./g, '\\.')}</strong>`), code);
    assert.deepEqual(buttons(r.body), ['Check again', 'Back'], code);
  }
  s.connection.answers.check = 'failed';
  const r = await s.press(`${PAGE}/on`);
  assert.match(r.body, /Phone access could not be turned on\.<\/strong> Nothing was changed\. Try again\..*Report a problem/s);
  assert.deepEqual(buttons(r.body), ['Try again', 'Back']);
  assert.equal(s.app.phones.status().on, false);
  // A code nobody knows shows nothing of its own.
  assert.doesNotMatch((await s.get(`${PAGE}?failed=%3Cb%3Ex`)).body, /<b>x|could not be turned on/);
});

test('broken later: the same words above the list, and Check again', async (t) => {
  const s = await setup(t);
  s.addPhone();
  s.connection.answers.open = 'no-certificate';
  const r = await s.press(`${PAGE}/check`);
  assert.ok(r.body.indexOf('One setting is missing.') < r.body.indexOf('class="list-card"'));
  assert.ok(buttons(r.body).includes('Check again'));
  s.connection.answers.open = null;
  assert.doesNotMatch((await s.press(`${PAGE}/check`)).body, /One setting is missing/);
});

test('a damaged list of phones says so and can be turned on again', async (t) => {
  const s = await setup(t);
  writeFileSync(join(s.temp.dataDir, 'ui-state', 'phones.json'), 'not json');
  assert.match((await s.get('/settings')).body, /Needs a fix/);
  const r = await s.get();
  assert.match(r.body, /The list of phones could not be read\./);
  // The door that was open for the damaged list is closed first, not left behind.
  const doors = () => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;
  const before = doors();
  assert.match((await s.press(`${PAGE}/on`)).body, /No phone is connected yet\./);
  assert.equal(doors(), before);
});

test('connect: the code, the square, the yes and the list; the code is nowhere else', async (t) => {
  const s = await setup(t);
  const r = await s.press(`${PAGE}/code`);
  assert.equal(r.to, PAGE);
  const { code } = s.app.phones.pairing.mac();
  assert.match(r.body, /<title>Connect a phone - Ownbuddy<\/title>/);
  assert.ok(r.body.includes(qrSvg(`${ORIGIN}/pair?code=${code}`)));
  assert.match(r.body, new RegExp(`class="code-big">${code.slice(0, 3)} ${code.slice(3)}<`));
  assert.match(r.body, new RegExp(`class="addr"><span class="sens">.*${ORIGIN}`, 's'));
  assert.match(r.body, /Works once\. Use it before \d\d:\d\d\./);
  assert.equal(REFRESH.exec(r.body)[1], '5');
  assert.deepEqual(buttons(r.body), ['Cancel']);

  const { number } = s.typeCode();
  const ask = await s.get();
  assert.match(ask.body, /Allow this phone\?/);
  assert.match(ask.body, new RegExp(`class="code-big">${number}<`));
  assert.deepEqual(buttons(ask.body), ['No, do not allow', 'Yes, allow this phone']);
  assert.match(ask.body, /<button type="submit" class="btn btn-secondary" autofocus>No, do not allow/);
  assert.doesNotMatch(ask.body, /autofocus>Yes/);
  // The page reloads once, when the two minutes are over, so a press is never lost; a reload answers nothing.
  assert.equal(REFRESH.exec(ask.body)[1], '121');
  assert.equal(s.app.phones.pairing.mac().state, 'ask');

  const id = s.app.phones.pairing.mac().request;
  for (const fields of [{}, { request: id }, { request: id, allow: 'YES' }, { request: 'nope', allow: 'yes' }]) await s.post(`${PAGE}/answer`, fields);
  assert.notEqual(s.app.phones.pairing.mac().state, 'allowed', 'only a press on yes, for the request shown, is a yes');
  assert.equal(s.app.phones.status().phones.length, 0);
  assert.equal(s.logged.join('\n').includes(code), false);
});

test('yes, then the phone fetches its key; no; too late; too many tries; cancel', async (t) => {
  const s = await setup(t);
  await s.press(`${PAGE}/code`);
  let { ticket } = s.typeCode();
  const yes = await s.press(`${PAGE}/answer`, { request: s.app.phones.pairing.mac().request, allow: 'yes' });
  assert.match(yes.body, /Waiting for your iPhone\./);
  assert.equal(REFRESH.exec(yes.body)[1], '5');
  assert.equal(s.app.phones.pairing.wait(ticket).state, 'yes');
  const done = await s.get();
  assert.match(done.body, /Your iPhone is connected\.<\/strong> One step is left: put the icon on your iPhone\. The iPhone shows how\./);
  assert.match(done.body, /class="list-card"/);
  assert.equal(REFRESH.exec(done.body), null);
  s.later(11 * 60000);
  assert.doesNotMatch((await s.get()).body, /Your iPhone is connected/);

  await s.press(`${PAGE}/code`);
  ({ ticket } = s.typeCode());
  const no = await s.press(`${PAGE}/answer`, { request: s.app.phones.pairing.mac().request, allow: 'no' });
  assert.match(no.body, /That phone was not allowed\.<\/strong> It can see nothing\./);
  assert.ok(buttons(no.body).includes('Make a new code'));

  await s.press(`${PAGE}/code`);
  s.later(10 * 60000);
  assert.match((await s.get()).body, /The code is too old\.<\/strong> Nothing was connected\./);

  await s.press(`${PAGE}/code`);
  for (let i = 0; i < 5; i += 1) s.app.phones.pairing.submit('000000x');
  const locked = await s.get();
  assert.match(locked.body, /Someone typed a wrong code 5 times\./);
  assert.ok(buttons(locked.body).includes('Make a new code') && buttons(locked.body).includes('Turn off'));
  assert.match((await s.press(`${PAGE}/code`)).body, /Wait a minute/);
  s.later(61000);
  assert.match((await s.press(`${PAGE}/code`)).body, /class="code-big"/);
  assert.doesNotMatch((await s.press(`${PAGE}/cancel`)).body, /class="code-big"/);
  assert.equal(s.app.phones.pairing.mac().state, 'none');
});

test('remove: asks first, then the phone is gone', async (t) => {
  const s = await setup(t);
  const a = s.addPhone();
  s.addPhone();
  s.app.phones.pairing.end();
  const list = await s.get();
  assert.match(list.body, /<strong>iPhone<\/strong>.*Connected 28 December\. Not used yet\..*<strong>iPhone 2<\/strong>/s);
  assert.match(list.body, /Lost a phone\? Remove it here\./);
  const ask = await s.get(`${PAGE}?remove=${a.id}`);
  assert.match(ask.body, /Remove iPhone\?<\/strong> It loses access at once\./);
  assert.match(ask.body, /autofocus>Keep the phone<\/a>/);
  assert.equal(s.app.phones.status().phones.length, 2);
  const gone = await s.press(`${PAGE}/remove`, { id: a.id });
  assert.match(gone.body, /iPhone is removed\. It can no longer open your Ownbuddy\./);
  assert.equal(s.app.phones.status().phones.length, 1);
});

test('turn off: asks first, then off', async (t) => {
  const s = await setup(t);
  s.addPhone();
  const ask = await s.get(`${PAGE}?ask=off`);
  assert.match(ask.body, /Turn off Ownbuddy on your iPhone\?<\/strong> All phones lose access at once/);
  assert.match(ask.body, /autofocus>Keep it on<\/a>/);
  assert.equal(s.app.phones.status().on, true);
  const off = await s.press(`${PAGE}/off`);
  assert.match(off.body, /Phone access is off\. No phone can open your Ownbuddy\./);
  assert.match(off.body, /You can also switch off Made-up Link/);
  assert.deepEqual([s.app.phones.status().on, s.app.phones.status().phones.length], [false, 0]);
});

test('a save that fails is told as a failure, for remove and for turn off', { skip: process.getuid?.() === 0 }, async (t) => {
  const s = await setup(t);
  const phone = s.addPhone();
  const dir = join(s.temp.dataDir, 'ui-state');
  const before = readFileSync(join(dir, 'phones.json'), 'utf8');
  chmodSync(dir, 0o500);
  try {
    const removed = await s.press(`${PAGE}/remove`, { id: phone.id });
    assert.match(removed.body, /The phone was not removed\.<\/strong> Try again\. If it still fails, press Turn off\./);
    assert.doesNotMatch(removed.body, /is removed\./);
    assert.ok(buttons(removed.body).includes('Turn off'));
    assert.match(removed.body, new RegExp(`remove=${phone.id}`), 'the phone is still there to remove again');
    const off = await s.press(`${PAGE}/off`);
    assert.match(off.body, /Phone access is still on\.<\/strong> It could not be turned off\. Quit Ownbuddy to stop all access/);
    assert.doesNotMatch(off.body, /Phone access is off\./);
    assert.equal(readFileSync(join(dir, 'phones.json'), 'utf8'), before);
  } finally { chmodSync(dir, 0o700); }
  assert.match((await s.press(`${PAGE}/off`)).body, /Phone access is off\./);
});

test('every change needs this server\'s own form and address', async (t) => {
  const s = await setup(t);
  for (const what of ['on', 'check', 'off', 'code', 'cancel', 'answer', 'remove', 'seen']) {
    assert.equal((await s.post(`${PAGE}/${what}`, {}, { origin: 'https://elsewhere.example' })).status, 403, what);
    assert.equal((await s.post(`${PAGE}/${what}`, { csrf: 'cd'.repeat(32) })).status, 403, what);
    assert.equal((await s.get(`${PAGE}/${what}`)).status, 404, what);
  }
  assert.equal(s.app.phones.status().on, true);
  assert.equal(s.app.phones.pairing.mac().state, 'none');
});

test('a connected phone is refused every address of this page, and nothing changes', async (t) => {
  const s = await setup(t);
  const phone = s.addPhone();
  s.app.phones.pairing.newCode();
  s.typeCode();
  const { request: id } = s.app.phones.pairing.mac();
  const { port } = s.app.phones.status();
  const ask = (method, path, body = '') => new Promise((ok, fail) => {
    const headers = { host: new URL(ORIGIN).host, origin: ORIGIN, accept: 'text/html', cookie: `__Host-ob_phone=${phone.key}`, 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) };
    request({ host: '127.0.0.1', port, path, method, headers, setHost: false, agent: false }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); }).on('error', fail).end(body);
  });
  assert.equal(await ask('GET', PAGE), 403);
  assert.equal(await ask('GET', `${PAGE}?ask=off`), 403);
  for (const what of ['on', 'check', 'off', 'code', 'cancel', 'answer', 'remove', 'seen']) {
    assert.equal(await ask('POST', `${PAGE}/${what}`, `request=${id}&allow=yes&id=${phone.id}`), 403, what);
  }
  assert.deepEqual([s.app.phones.status().on, s.app.phones.status().phones.length, s.app.phones.pairing.mac().state], [true, 1, 'ask']);
});

test('turn off when the connection cannot be closed: it says so, and can be tried again', async (t) => {
  const s = await setup(t);
  s.connection.answers.close = 'failed';
  const off = await s.press(`${PAGE}/off`);
  assert.equal(off.to, `${PAGE}?done=off-open`);
  assert.match(off.body, /Phone access is off, but the connection to your iPhone could not be closed\./);
  assert.ok(buttons(off.body).includes('Close the connection'));
  s.connection.answers.close = null;
  assert.equal((await s.press(`${PAGE}/off`)).to, `${PAGE}?done=off`);
});

for (const look of ['classic', 'route']) {
  test(`${look}: Home says a phone was connected until the person has seen it`, async (t) => {
    const s = await setup(t, { look });
    const home = async () => (await s.get('/')).body;
    assert.doesNotMatch(await home(), /was connected to your Ownbuddy/);
    s.addPhone();
    for (let i = 0; i < 2; i += 1) assert.match(await home(), /A phone was connected to your Ownbuddy\.<\/strong> If this was not you, remove it\..*href="\/settings\/iphone">See your phones<.*action="\/settings\/iphone\/seen".*>I saw this</s);
    s.addPhone();
    assert.match(await home(), /2 phones were connected to your Ownbuddy\./);
    const r = await s.post(`${PAGE}/seen`);
    assert.deepEqual([r.status, r.headers.location], [303, '/']);
    assert.doesNotMatch(await home(), /connected to your Ownbuddy/);
  });
}

test('each key handed out tells the app, for the Mac alert', async (t) => {
  const temp = makeTemp();
  const told = [];
  const app = createApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, phone: { firstPort: 3111, connection: createTestConnection() },
    alerts: { pageSeen() {}, onSettled() {}, notify() {}, phoneConnected: () => told.push(1) } });
  t.after(() => { app.phones.close(); app.close(); temp.cleanup(); });
  await app.phones.turnOn();
  app.phones.pairing.newCode();
  const { ticket } = app.phones.pairing.submit(app.phones.pairing.mac().code);
  app.phones.pairing.answer(app.phones.pairing.mac().request, true);
  assert.equal(told.length, 0);
  app.phones.pairing.wait(ticket);
  assert.equal(told.length, 1);
});

test('after 5 wrong codes there is one Turn off', async (t) => {
  const s = await setup(t);
  s.app.phones.pairing.newCode();
  const wrong = s.app.phones.pairing.mac().code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) s.app.phones.pairing.submit(wrong);
  assert.equal(s.app.phones.pairing.mac().state, 'locked');
  assert.equal(main((await s.get()).body).split('>Turn off<').length, 2);
});

test('after Remove only the removed message shows', async (t) => {
  const s = await setup(t);
  const { id } = s.addPhone();
  s.addPhone(); // the one just connected stays, so "connected" would still be true of it
  assert.match((await s.get()).body, /Your iPhone is connected\./);
  const r = await s.press(`${PAGE}/remove`, { id });
  assert.match(r.body, /is removed\./);
  assert.doesNotMatch(r.body, /Your iPhone is connected/);
});

// ---- Tailscale's words and the name question (specs/iphone.md, task 12, D and E) ----
// Like the real connection: no words of its own, and it asks before the name goes public.
const tailscaleLike = () => { const c = createTestConnection({ publishesName: true }); delete c.words; return c; };
const LINKS = ['tailscale.com/download/mac', 'login.tailscale.com/admin/machines', 'login.tailscale.com/admin/dns'];
const outside = (body) => [...main(body).matchAll(/<a\s[^>]*href="(https:[^"]*)"[^>]*>/g)].map((m) => {
  assert.match(m[0], /target="_blank" rel="noopener noreferrer"/);
  return m[1].slice('https:'.length + 2);
});
// The address is only ever read on screen inside a private mark.
const shownBare = (body) => main(body).replace(/<input[^>]*>/g, '').replace(/<span class="sens">.*?<\/span>/gs, '').includes(ORIGIN);

for (const look of ['classic', 'route']) {
  test(`${look}: set up warns about the public name, then asks about that exact name`, async (t) => {
    const connection = tailscaleLike();
    const s = await setup(t, { on: false, look, connection });
    const first = await s.get();
    assert.match(main(first.body), /This uses Tailscale, a free program from another company\./);
    assert.match(main(first.body), /Standalone/);
    assert.match(main(first.body), /class="warning".*public list of certificates.*change it first/s);
    assert.ok(main(first.body).indexOf('class="warning"') < main(first.body).indexOf('Turn it on'));
    assert.deepEqual(outside(first.body), [LINKS[0], LINKS[2]]);
    // Nothing was offered yet: the address bar alone shows no question and no name.
    const early = await s.get(`${PAGE}?ask=name&name=https://evil.example`);
    assert.doesNotMatch(early.body, /evil\.example|This name becomes public/);
    await s.get('/settings');
    await s.get(`${PAGE}?failed=other`);
    assert.deepEqual(connection.calls, [], 'a page load runs nothing');

    const ask = await s.press(`${PAGE}/on`);
    assert.equal(ask.to, `${PAGE}?ask=name`);
    assert.match(ask.body, /<h1[^>]*>(?:<[^>]*>)*Set up your iPhone/);
    assert.match(main(ask.body), /This name becomes public\..*Your iPhone will open this address:.*cannot be taken off again\. Your files do not\./s);
    assert.match(main(ask.body), /If it holds your own name, change it first\..*Edit machine name.*home-mac.*It cannot be freely chosen\./s);
    assert.deepEqual(buttons(ask.body), ['Look again', 'Use this name', 'Back', 'Open Machines in Tailscale']);
    assert.match(ask.body, /autofocus>Look again</);
    assert.deepEqual(outside(ask.body), [LINKS[1]]);
    assert.equal(shownBare(ask.body), false);
    assert.match(main(ask.body), /class="sens"><span>https:/);
    const calls = connection.calls.length;
    const spoofed = await s.get(`${PAGE}?ask=name&name=https://evil.example`);
    assert.doesNotMatch(spoofed.body, /evil\.example/);
    assert.equal(connection.calls.length, calls);

    assert.equal((await s.press(`${PAGE}/on`)).to, `${PAGE}?ask=name`, 'Look again asks again');
    const on = await s.press(`${PAGE}/on`, { name: ORIGIN });
    assert.equal(on.to, PAGE);
    assert.match(on.body, /No phone is connected yet\./);
    assert.equal(s.app.phones.status().on, true);
  });

  test(`${look}: every failure of Tailscale has its words and its link`, async (t) => {
    const connection = tailscaleLike();
    connection.publishesName = false;
    const s = await setup(t, { on: false, look, connection });
    const words = {
      missing: [/Tailscale is not on this Mac yet\./, [LINKS[0]]],
      'signed-out': [/Tailscale is signed out\./, []],
      off: [/Tailscale is switched off\./, []],
      'no-certificate': [/One setting is missing\..*Turn on MagicDNS if it is off, then press Enable HTTPS\./s, [LINKS[2]]],
      public: [/Funnel is on for something on this Mac\..*open to the whole internet.*Turn Funnel off.*If you turned it on in Terminal, turn it off there the same way\./s, []],
      old: [/Tailscale is too old\..*Update it on this Mac/s, []],
      other: [/Tailscale already shares something else from this Mac\..*Ownbuddy does not change that\..*If you turned it on in Terminal, turn it off there the same way\./s, []],
      renamed: [/Your Mac has a new name in Tailscale\..*connect your phones again\./s, []],
    };
    for (const [code, [said, links]] of Object.entries(words)) {
      connection.answers.check = code;
      const r = await s.press(`${PAGE}/on`);
      assert.equal(r.to, `${PAGE}?failed=${code}`);
      assert.match(main(r.body), said, code);
      assert.deepEqual(outside(r.body), links, code);
      assert.deepEqual(buttons(r.body).filter((b) => !/Tailscale/.test(b)), ['Check again', 'Back'], code);
    }
  });

  test(`${look}: a renamed Mac is said above the list, and Check again asks about the new name`, async (t) => {
    const connection = tailscaleLike();
    const s = await setup(t, { on: false, look, connection });
    await s.app.phones.turnOn();
    await s.app.phones.turnOn({ name: ORIGIN });
    s.addPhone();
    s.app.phones.pairing.end();
    connection.origin = 'https://new-name.example';
    await s.app.phones.checkAgain(); // finds the new name
    s.later(6000);
    const page = await s.get();
    assert.match(main(page.body), /Your Mac has a new name in Tailscale\./);
    const ask = await s.press(`${PAGE}/check`);
    assert.equal(ask.to, `${PAGE}?ask=name`);
    assert.match(main(ask.body), /new-name\.example/);
    assert.match(main(ask.body), /action="\/settings\/iphone\/check"/);
    assert.match(main(ask.body), /<a class="btn[^"]*" href="\/settings\/iphone">Back</);
    const done = await s.press(`${PAGE}/check`, { name: 'https://new-name.example' });
    assert.equal(done.to, PAGE);
    assert.doesNotMatch(done.body, /new name in Tailscale/);
    assert.match(main(done.body), /Your Mac has a new name, so a phone marked below must be connected again\./);
    assert.match(main(done.body), /<strong>iPhone<\/strong>.*Connected 28 December\. Needs to connect again\./s);
    assert.match((await s.get('/settings')).body, /No phone is connected yet\./);
    assert.equal(s.app.phones.status().origin, 'https://new-name.example');
  });
}

test('"Close the connection" stays for as long as the connection is not closed, also on a later visit', async (t) => {
  const s = await setup(t);
  s.connection.answers.close = 'failed';
  await s.press(`${PAGE}/off`);
  const later = await s.get();
  assert.match(later.body, /the connection to your iPhone could not be closed\./);
  assert.ok(buttons(later.body).includes('Close the connection'));
  s.connection.answers.close = null;
  await s.press(`${PAGE}/off`);
  assert.doesNotMatch((await s.get()).body, /could not be closed/);
});

test('a page load while phone access works asks the connection nothing', async (t) => {
  const s = await setup(t);
  const calls = s.connection.calls.length;
  for (const path of [PAGE, '/settings', '/', `${PAGE}?ask=off`, `${PAGE}?ask=name`]) await s.get(path);
  assert.equal(s.connection.calls.length, calls);
});

test('set up and turn off say that the connection stays on when Ownbuddy is closed', async (t) => {
  const stays = /The connection stays on when Ownbuddy is closed\. If other people have an account on this Mac, or before you delete Ownbuddy, turn phone access off first\./;
  const s = await setup(t, { on: false });
  assert.match(main((await s.get()).body), stays);
  await s.app.phones.turnOn();
  assert.match(main((await s.get(`${PAGE}?ask=off`)).body), stays);
  assert.match(readFileSync(new URL('../README.md', import.meta.url), 'utf8').replace(/\s+/g, ' '), stays);
});
