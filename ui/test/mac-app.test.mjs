// The Mac app in the server: the Settings card (every state of the design), the Home line, the buttons and the one address
// the app asks. Everything is made up inside the temporary folder: the app, its settings and the maker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles } from './helpers.mjs';
import { get, mac } from './mac-app-world.mjs';
import { runMaker } from '../src/run/mac-app-exec.mjs';

const APP_AGENT = 'Mozilla/5.0 OwnbuddyApp/1 (abcdef12)';

// Runs the check with a made-up Mac and always closes it.
const onMac = (name, opts, check) => test(name, async () => {
  const m = await mac(opts);
  try { await check(m); } finally { await m.close(); }
});

const buttons = (card) => [...card.matchAll(/<(?:button|a)\b[^>]*class="btn[^"]*"[^>]*>([^<]*)</g)].map((x) => x[1].replace(/&#39;/g, "'"));
const words = (card) => card.replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

onMac('not made: the text, the note, one button, the link in On this page', {}, async (m) => {
  const page = await m.page();
  const card = await m.card();
  assert.match(page, /<a href="#mac-app">Mac app<\/a>/);
  assert.ok(page.indexOf('id="jobs"') < page.indexOf('id="mac-app"') && page.indexOf('id="mac-app"') < page.indexOf('id="look"'));
  assert.match(words(card), /Ownbuddy as a Mac app Open Ownbuddy from its own icon, in its own window\. No browser tab\. The app is made here on your Mac\. It costs nothing, nothing is downloaded, and your files stay where they are\./);
  assert.match(words(card), /This takes less than a minute\. You can still use your browser\./);
  assert.deepEqual(buttons(card), ['Make the app']);
});

for (const platform of ['linux', 'win32']) {
  onMac(`${platform}: no card, no link, no Home line, no address, no buttons`, { platform }, async (m) => {
    assert.doesNotMatch(await m.page(), /mac-app|Mac app/);
    assert.doesNotMatch(await m.page('/'), /mac-app|Mac app/);
    assert.equal((await get(m.app.port, '/mac-app/state', { headers: { 'X-Ownbuddy-App': 'x' } })).status, 404);
    for (const name of ['make', 'open', 'remove', 'tools', 'hide']) assert.equal((await m.press(`mac-app-${name}`)).status, 404, name);
    assert.deepEqual(m.words, []);
  });
}

onMac('being made: the info box, reload every 3 seconds, no button; then just made', {}, async (m) => {
  let finish;
  m.answer = () => new Promise((ok) => { finish = ok; });
  assert.deepEqual(await m.press('mac-app-make'), { status: 303, location: '/settings#mac-app' });
  const page = await m.page();
  const card = await m.card();
  assert.match(words(card), /Making the app\. You can leave this page\. This takes less than a minute\./);
  assert.match(card, /notice notice-info" role="status"/);
  assert.match(page, /http-equiv="refresh" content="3; url=\/settings"/);
  assert.deepEqual(buttons(card), []);
  await m.press('mac-app-make'); // a second press starts nothing
  assert.deepEqual(m.words, ['make']);
  m.put();
  finish({ ok: true, reason: '' });
  await new Promise((ok) => setImmediate(ok));
  const done = await m.card();
  assert.match(words(done), /The app is ready\. It is in the Applications folder inside your home folder\./);
  assert.equal(words(done).split('The app is ready.').length, 2, 'said once');
  assert.match(done, /notice notice-success" role="status"/);
});

onMac('a maker of another program is seen by its lock; a dead one is not', {}, async (m) => {
  const lock = join(m.where.support, 'making');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(process.pid));
  utimesSync(lock, new Date(), new Date()); // the checks also run this file with a later date
  assert.match(await m.card(), /Making the app\./);
  writeFileSync(join(lock, 'pid'), '999999999');
  assert.doesNotMatch(await m.card(), /Making the app\./);
});

onMac('ready, in the browser and in the app', {}, async (m) => {
  m.put();
  const card = await m.card();
  assert.match(words(card), /The app is ready\. It is in the Applications folder inside your home folder\. You can also find it with Spotlight, the magnifying glass at the top right of your screen\./);
  assert.match(words(card), /To keep it in the Dock, open it, hold Control and click its icon, then choose Options and Keep in Dock\./);
  assert.match(words(card), /Your Mac may ask again about the microphone and your folders\./);
  assert.deepEqual(buttons(card), ['Open the app', 'Make again', 'Remove the app']);
  const inApp = await m.card('/settings', { 'User-Agent': APP_AGENT });
  assert.match(words(inApp), /You are using the app now\./);
  assert.deepEqual(buttons(inApp), ['Make again', 'Remove the app']);
});

onMac('newer app: the tag, the text, the buttons', {}, async (m) => {
  m.put({ stamp: 'older' });
  const card = await m.card();
  assert.match(card, /<span class="tag tag-info">Newer app ready<\/span>/);
  assert.match(words(card), /An update brought a newer app\. Your Mac may ask again about the microphone and your folders\./);
  assert.deepEqual(buttons(card), ['Make the newer app', 'Open the app', 'Remove the app']);
  assert.deepEqual(buttons(await m.card('/settings', { 'User-Agent': APP_AGENT })), ['Make the newer app', 'Remove the app']);
});

onMac('made again while open: quit and open it again', {}, async (m) => {
  m.put({ stamp: 'older' });
  m.answer = async () => { m.put(); return { ok: true, reason: '' }; };
  await m.press('mac-app-make', { agent: APP_AGENT });
  assert.match(words(await m.card('/settings', { 'User-Agent': APP_AGENT })), /The new app is ready\. Quit Ownbuddy and open it again to use it\./);
});

onMac('opens another copy: the folder name and one button', {}, async (m) => {
  const other = join(m.t.base, 'Other <copy>');
  mkdirSync(other);
  m.put({ folder: other });
  const card = await m.card();
  assert.match(card, /opens a different copy of Ownbuddy, in the folder “[^”]*Other &lt;copy&gt;/);
  assert.ok(!card.includes(m.t.base), 'only the last part of the path');
  assert.deepEqual(buttons(card), ['Make it open this copy']);
});

const REASONS = {
  tools: "Your Mac does not have Apple's developer tools yet.",
  'old-macos': 'The app needs macOS 13 or newer.',
  disk: 'Your Mac does not have enough free space. Free some space, then try again.',
  'no-write': 'Ownbuddy may not save in the Applications folder inside your home folder.',
  'name-taken': 'Something else named Ownbuddy is already in your Applications folder. Rename it, then try again.',
  slow: 'It took too long and was stopped.',
  failed: 'Something went wrong while making it.',
};
for (const [reason, text] of Object.entries(REASONS)) {
  onMac(`could not be made: ${reason}`, { answer: async () => ({ ok: false, reason }) }, async (m) => {
    await m.press('mac-app-make');
    const card = await m.card();
    assert.match(card, /notice notice-danger" role="status"/);
    assert.ok(words(card).includes(`The app could not be made. ${text} You can go on using Ownbuddy in your browser.`), words(card));
    assert.deepEqual(buttons(card), reason === 'old-macos' ? [] : reason === 'tools' ? ['Try again', "Get Apple's tools"] : ['Try again']);
    assert.equal(words(card).includes("Click Install in Apple's window. When it has finished, press Try again."), reason === 'tools');
    assert.equal(/<a href="\/report[^"]*">Report a problem/.test(card), reason === 'failed');
    assert.doesNotMatch(card, /earlier app/);
    if (reason === 'tools') {
      m.answer = async () => ({ ok: true, reason: '' });
      await m.press('mac-app-tools');
      assert.deepEqual(m.words, ['make', 'tools']);
      assert.match(await m.card(), /developer tools yet/, 'the box stays for Try again');
    }
  });
}

onMac('could not be made with an earlier app: it is kept and said; macOS forbidding the change has its own words', {}, async (m) => {
  m.put({ stamp: 'older' });
  m.answer = async () => ({ ok: false, reason: 'disk' });
  await m.press('mac-app-make');
  let card = await m.card();
  assert.match(words(card), /Your earlier app still works\./);
  assert.deepEqual(buttons(card), ['Try again', 'Open the app', 'Remove the app']);
  m.answer = async () => ({ ok: false, reason: 'no-write' });
  await m.press('mac-app-make');
  card = await m.card();
  assert.match(words(card), /Your Mac did not allow Ownbuddy to change the app\. Open System Settings, then Privacy and Security, then App Management, and switch on the program you started Ownbuddy with\./);
});

onMac('the app did not open', { answer: async () => ({ ok: false, reason: 'not-opened' }) }, async (m) => {
  m.put();
  await m.press('mac-app-open');
  const card = await m.card();
  assert.match(words(card), /The app did not open\. The app is made, but your Mac did not open it\. Press Make again\./);
  assert.deepEqual(buttons(card), ['Open the app', 'Make again', 'Remove the app']);
  assert.deepEqual(m.words, ['open']);
});

onMac('remove: a confirm step, keep has the focus, then removed', {}, async (m) => {
  m.put();
  assert.match(await m.card(), /href="\/settings\?mac=remove">Remove the app</);
  const confirm = await m.card('/settings?mac=remove');
  assert.match(confirm, /class="warning" role="status"/);
  assert.match(words(confirm), /Remove the app\? Only the app is removed\. Your files, letters and jobs stay\. You can make it again at any time\./);
  assert.match(confirm, /class="btn btn-danger">Remove the app</);
  assert.match(confirm, /class="btn btn-secondary" href="\/settings#mac-app" autofocus>Keep the app</);
  assert.deepEqual(buttons(confirm), ['Remove the app', 'Keep the app']);
  assert.doesNotMatch(confirm, /This window stays open/);
  assert.match(words(await m.card('/settings?mac=remove', { 'User-Agent': APP_AGENT })), /This window stays open until you quit\./);
  m.answer = async () => { rmSync(m.where.app, { recursive: true }); rmSync(m.where.config); return { ok: true, reason: '' }; };
  await m.press('mac-app-remove');
  const card = await m.card();
  assert.match(words(card), /The app is removed\. Your files are all still here\./);
  assert.deepEqual(buttons(card), ['Make the app']);
  assert.doesNotMatch(await m.page('/'), /can now be a Mac app/);
});

onMac('a remove that did not work says so, and the app can still be used', {}, async (m) => {
  m.put();
  for (const reason of ['failed', 'disk']) {
    m.answer = async () => ({ ok: false, reason });
    await m.press('mac-app-remove');
    const card = await m.card();
    assert.match(card, /class="notice notice-danger" role="status"><div><p>The app could not be removed\. Try again\.<\/p>/, reason);
    assert.deepEqual(buttons(card), ['Open the app', 'Make again', 'Remove the app']);
  }
});

const LINE = /<div class="notice notice-info update-line" role="status"><span>Ownbuddy can now be a Mac app with its own icon\. <a href="\/settings#mac-app">See how<\/a><\/span>[\s\S]*?>No thanks<\/button>/;

onMac('Home line: for someone who used Ownbuddy before; No thanks ends it for good', {}, async (m) => {
  assert.match(await m.page('/'), LINE);
  assert.doesNotMatch(await m.page('/', { 'User-Agent': APP_AGENT }), LINE);
  assert.doesNotMatch(await m.page('/?probe=1'), LINE);
  assert.deepEqual(await m.press('mac-app-hide'), { status: 303, location: '/' });
  assert.doesNotMatch(await m.page('/'), LINE);
  assert.equal(JSON.parse(readFileSync(join(m.t.dataDir, 'ui-state', 'settings.json'), 'utf8')).macAppNotice, true);
});

onMac('Home line: not for a brand new person', { data: { 'ui-state/launcher.log': 'x' } }, async (m) => {
  assert.doesNotMatch(await m.page('/'), LINE);
});

onMac('Home line: not with an app, and making the app ends it', {}, async (m) => {
  m.put();
  assert.doesNotMatch(await m.page('/'), LINE);
  rmSync(m.where.app, { recursive: true }); // dragged to the Bin: its settings show there was one
  assert.doesNotMatch(await m.page('/'), LINE);
  assert.match(await m.card(), />Make the app</);
  rmSync(m.where.config);
  assert.match(await m.page('/'), LINE);
  await m.press('mac-app-make');
  await new Promise((ok) => setImmediate(ok));
  assert.doesNotMatch(await m.page('/'), LINE);
});

onMac('Home line: the update line goes first', {}, async (m) => {
  writeFiles(m.t.dataDir, { 'ui-state/update-check.json': JSON.stringify({ ok: true, head: 'a'.repeat(40), latest: 'b'.repeat(40), behind: 2, checkedAt: new Date().toISOString() }) });
  const home = await m.page('/');
  assert.match(home, /is ready, 2 changes\./);
  assert.doesNotMatch(home, LINE);
});

onMac('the buttons need the form token', {}, async (m) => {
  for (const name of ['make', 'open', 'remove', 'tools', 'hide']) assert.equal((await m.press(`mac-app-${name}`, { token: false })).status, 403, name);
  assert.deepEqual(m.words, []);
  assert.equal(existsSync(join(m.t.dataDir, 'ui-state', 'settings.json')), false);
});

onMac('the buttons work with Job hunt off', {}, async (m) => {
  writeFiles(m.t.dataDir, { 'ui-state/settings.json': JSON.stringify({ modules: { career: false } }) });
  const { worksAlways } = await import('../src/getting-ready-wiring.mjs');
  for (const name of ['make', 'open', 'remove', 'tools', 'hide']) assert.ok(worksAlways(`/career/do/mac-app-${name}`), name);
  assert.equal(worksAlways('/career/do/mac-appx'), false);
});

const RUNS = { list: () => [{ status: 'running', label: 'secret' }, { status: 'queued' }, { status: 'done' }], get: () => null };

onMac('/mac-app/state: only with the header, from the same site, mine only for the token', { env: { OWNBUDDY_APP_TOKEN: 'made-up-token' }, runs: RUNS }, async (m) => {
  const ask = (headers, opts = {}) => get(m.app.port, '/mac-app/state', { headers, ...opts });
  assert.equal((await ask({})).status, 404);
  assert.equal((await ask({ 'X-Ownbuddy-App': 'made-up-token', 'Sec-Fetch-Site': 'cross-site' })).status, 404);
  assert.equal((await ask({ 'X-Ownbuddy-App': 'made-up-token', 'Sec-Fetch-Site': 'same-site' })).status, 404);
  assert.equal((await ask({ 'X-Ownbuddy-App': 'made-up-token', Host: 'evil.example' })).status, 403);
  assert.equal((await ask({ 'X-Ownbuddy-App': 'made-up-token' }, { method: 'OPTIONS' })).status, 405);
  const mine = await ask({ 'X-Ownbuddy-App': 'made-up-token', 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(mine.status, 200);
  assert.equal(mine.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(mine.headers['access-control-allow-origin'], undefined);
  const body = JSON.parse(mine.body);
  assert.deepEqual(Object.keys(body), ['v', 'run', 'mine', 'tasks']);
  assert.deepEqual([body.v, body.mine, body.tasks], [1, true, 2]);
  const wrong = JSON.parse((await ask({ 'X-Ownbuddy-App': 'wrong' })).body);
  assert.deepEqual([wrong.mine, wrong.run], [false, body.run]);
});

onMac('/mac-app/state: nothing is mine when the server has no token; another run after a new start', {}, async (m) => {
  const ask = async (w) => JSON.parse((await get(w.app.port, '/mac-app/state', { headers: { 'X-Ownbuddy-App': '' } })).body);
  const a = await ask(m);
  assert.equal(a.mine, false);
  const second = await mac();
  try { assert.notEqual((await ask(second)).run, a.run); } finally { await second.close(); }
});

test('the maker is run with one fixed word only', async () => {
  assert.deepEqual(await runMaker('make; rm'), { ok: false, reason: 'failed' });
  const t = makeTemp();
  try { assert.deepEqual(await runMaker('remove', { env: { ...process.env, OWNBUDDY_MAC_APP_DIR: t.base } }), { ok: true, reason: '' }); } finally { t.cleanup(); }
});

test('the refused microphone has its own words in the app only', () => {
  for (const [file, button] of [['speak.js', 'Speak'], ['notes-record.js', 'Record']]) {
    const text = readFileSync(new URL(`../static/${file}`, import.meta.url), 'utf8');
    assert.ok(text.includes(`navigator.userAgent.includes('OwnbuddyApp/')`), file);
    assert.ok(text.includes(`'Ownbuddy may not use the microphone. Open System Settings, then Privacy and Security, then Microphone, and switch on Ownbuddy. Then press ${button} again.'`), file);
  }
});
