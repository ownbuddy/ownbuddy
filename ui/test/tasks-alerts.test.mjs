// Item C: the live Tasks count (/tasks/count and static/tasks-live.js) and the Mac alerts with their Settings switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { makeTemp, startApp, get } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { makeFakeClaude } from './fake-claude.mjs';
import { alertText, createAlerts, macAppFor, mayAlert, readAlerts, setAlerts } from '../src/tasks/alerts.mjs';
import { createAlertApp, SOURCE } from '../src/run/alert-app.mjs';
import { places, ROOT, sourceStamp } from '../../scripts/mac-app/place.mjs';
import { render as settings } from '../src/pages/settings.mjs';
import { actions } from '../src/actions/modules.mjs';
import { ALL_ON } from '../src/modules.mjs';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..');
const run = (o = {}) => ({ id: '20261218-100000-aaaaaaaa', kind: 'notes-ask', label: 'Notes: what did we decide', status: 'done', params: {}, ...o });

test('alertText: only needs-you and failed; done, stopped, chained, morning, assistant and Apply for me steps stay quiet', () => {
  assert.equal(alertText(run()), null);
  assert.equal(alertText(run({ kind: 'reminder-draft', label: 'Remind me' })), 'A Reminders task needs you. Open Tasks to answer.');
  assert.equal(alertText(run({ kind: 'reminder-draft' }), { '20261218-100000-aaaaaaaa': 'skipped' }), null);
  assert.equal(alertText(run({ kind: 'evaluate', status: 'failed' })), 'This task did not finish: a Job hunt task. Open Tasks to see why.');
  assert.equal(alertText(run({ status: 'cancelled' })), null);
  for (const kind of ['morning-brief', 'assistant', 'claude-check']) assert.equal(alertText(run({ kind, status: 'failed' })), null, kind);
  assert.equal(alertText(run({ kind: 'pdf', status: 'failed', params: { oneClick: 'x' } })), null);
  assert.equal(alertText(run({ kind: 'notes-transcribe', chained: true })), null); // the next step alerts
  assert.match(alertText(run({ kind: 'notes-transcribe', chained: true, status: 'failed' })), /did not finish/);
  assert.doesNotMatch(alertText(run({ status: 'failed', label: 'Letter from Example Bank about my account' })), /Example Bank/);
});

const pause = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const failed = (n) => run({ id: `20261218-10000${n}-aaaaaaaa`, status: 'failed' });

test('createAlerts: several become one, a run never alerts twice (also after a restart), the switch turns it off', async () => {
  const t = makeTemp();
  try {
    const sent = [];
    const make = () => createAlerts({ dataDir: t.dataDir, wait: 5, send: (a) => sent.push(a) });
    let alerts = make();
    assert.equal(readAlerts(t.dataDir), true); // on by default
    alerts.onSettled(failed(1)); alerts.onSettled(failed(2)); alerts.notify('paste-a', 'Your list is read.'); alerts.onSettled(failed(1));
    assert.equal(sent.length, 0); // waits for more first
    await pause();
    assert.deepEqual(sent.map((a) => [a.title, a.text, a.port]), [['Ownbuddy', '3 tasks need your attention. Open Tasks to see them.', 3100]]);
    alerts = make(); // the app restarted
    alerts.onSettled(failed(1)); alerts.notify('paste-a', 'Your list is read.');
    await pause();
    assert.equal(sent.length, 1);
    setAlerts(t.dataDir, false);
    alerts.onSettled(failed(3));
    await pause();
    assert.equal(sent.length, 1);
  } finally { t.cleanup(); }
});

test('createAlerts: nothing while a page is visible, and nothing for a task answered before the alert goes out', async () => {
  const t = makeTemp();
  try {
    const sent = [];
    let clock = 0;
    const decisions = {};
    const alerts = createAlerts({ dataDir: t.dataDir, wait: 5, now: () => clock, decisions: () => decisions, send: (a) => sent.push(a) });
    alerts.pageSeen();
    alerts.onSettled(failed(1));
    await pause();
    assert.equal(sent.length, 0);
    clock = 60000; // the page has not asked for a while
    alerts.onSettled(run({ kind: 'reminder-draft' }));
    decisions['20261218-100000-aaaaaaaa'] = 'applied';
    await pause();
    assert.equal(sent.length, 0);
    alerts.onSettled(failed(2));
    await pause();
    assert.equal(sent.length, 1);
  } finally { t.cleanup(); }
});

test('mayAlert: only on a Mac, never under node --test or with OWNBUDDY_ALERTS=0', () => {
  assert.equal(mayAlert('darwin', {}), true);
  assert.equal(mayAlert('linux', {}), false);
  assert.equal(mayAlert('darwin', { OWNBUDDY_ALERTS: '0' }), false);
  assert.equal(mayAlert('darwin', { NODE_TEST_CONTEXT: 'child' }), false);
});

test('alert app: built once in ui-state, the text goes through a file, a failed build sends nothing', async () => {
  const t = makeTemp();
  try {
    const calls = [];
    const fake = (fail) => async (file, args) => {
      calls.push([file, ...args]);
      if (file.endsWith(fail)) throw new Error('no');
      if (file.endsWith('osacompile')) mkdirSync(join(args[1], 'Contents'), { recursive: true });
    };
    const dir = join(t.dataDir, 'ui-state', 'alerts');
    const msg = { title: 'Ownbuddy', text: 'say "hi" & do shell script "x"', port: 3297 };
    assert.equal(await createAlertApp({ dataDir: t.dataDir, exec: fake('codesign') }).send(msg), false);
    assert.equal(calls.some(([f]) => f === '/usr/bin/open'), false);
    assert.equal(existsSync(join(dir, 'Ownbuddy.app')), false);
    calls.length = 0;
    const app = createAlertApp({ dataDir: t.dataDir, exec: fake('nothing') });
    assert.equal(await app.send(msg), true);
    assert.equal(readFileSync(join(dir, 'waiting.txt'), 'utf8'), 'Ownbuddy\nsay "hi" & do shell script "x"\n');
    assert.equal(readFileSync(join(dir, 'port.txt'), 'utf8'), '3297');
    assert.ok(calls.every((c) => c.every((a) => !a.includes('say "hi"')))); // never in the script source or arguments
    assert.equal(calls.filter(([f]) => f.endsWith('osacompile')).length, 1);
    await app.send(msg);
    assert.equal(calls.filter(([f]) => f.endsWith('osacompile')).length, 1); // made once
    assert.equal(calls.at(-1)[0], '/usr/bin/open');
  } finally { t.cleanup(); }
});

test('the alert carries the Mac app only when it is there and opens this folder', async () => {
  const t = makeTemp();
  try {
    const env = { OWNBUDDY_MAC_APP_DIR: join(t.dataDir, 'mac') };
    const where = places(env);
    const folder = ROOT;
    const settings = (value) => { mkdirSync(dirname(where.config), { recursive: true }); writeFileSync(where.config, JSON.stringify(value)); };
    assert.equal(macAppFor({ env, folder }), null); // no app
    mkdirSync(join(where.app, 'Contents'), { recursive: true });
    const plist = (id, stamp) => writeFileSync(join(where.app, 'Contents', 'Info.plist'), `<key>CFBundleIdentifier</key><string>${id}</string><key>OwnbuddyStamp</key><string>${stamp}</string>`);
    plist(where.bundleId, sourceStamp({ test: true }));
    assert.equal(macAppFor({ env, folder }), null); // nothing says which folder it opens
    settings({ folder });
    assert.equal(macAppFor({ env, folder }), where.app);
    plist(where.bundleId, 'older');
    assert.equal(macAppFor({ env, folder }), where.app);
    settings({ folder: t.dataDir }); // another copy
    assert.equal(macAppFor({ env, folder }), null);
    settings({ folder });
    plist('com.example.other', 'x');
    assert.equal(macAppFor({ env, folder }), null);
    assert.equal(macAppFor({ env: {}, folder }), null); // a test never looks at the real Applications

    const sent = [];
    const alerts = createAlerts({ dataDir: t.dataDir, wait: 5, send: (a) => sent.push(a), macApp: () => '/made/up/Ownbuddy.app' });
    alerts.onSettled(failed(4));
    await pause();
    assert.equal(sent[0].macApp, '/made/up/Ownbuddy.app');
  } finally { t.cleanup(); }
});

test('alert app: app.txt names the Mac app, and goes when there is none', async () => {
  const t = makeTemp();
  try {
    const exec = async (file, args) => { if (file.endsWith('osacompile')) mkdirSync(join(args[1], 'Contents'), { recursive: true }); };
    const app = createAlertApp({ dataDir: t.dataDir, exec });
    const file = join(t.dataDir, 'ui-state', 'alerts', 'app.txt');
    const msg = { title: 'Ownbuddy', text: 'x', port: 3297 };
    await app.send({ ...msg, macApp: '/made/up/Own büddy.app' });
    assert.equal(readFileSync(file, 'utf8'), '/made/up/Own büddy.app');
    await app.send(msg);
    assert.equal(existsSync(file), false);
  } finally { t.cleanup(); }
});

// A click on an alert, run for real with osascript: "open" is a made-up program and the browser line only notes the
// address, so nothing is opened and no notification is shown.
test('alert app, a click: opens the Mac app when app.txt names one, else the browser', { skip: process.platform !== 'darwin' }, () => {
  const t = makeTemp();
  try {
    const dir = join(t.dataDir, "alerts o'clock");
    mkdirSync(dir, { recursive: true });
    const log = join(dir, 'log');
    const open = join(t.dataDir, 'fake-open');
    writeFileSync(open, `#!/bin/sh\n[ -e "$2" ] || exit 1\nprintf '%s|' "$@" >> "$(dirname "$0")/opened"\n`);
    chmodSync(open, 0o755);
    const browser = /open location (.*)$/m;
    assert.match(SOURCE, browser);
    const script = join(dir, 'click.applescript');
    writeFileSync(script, SOURCE.replace('/usr/bin/open', open).replace(browser, `do shell script "printf %s " & quoted form of ($1) & " >> " & quoted form of ${JSON.stringify(log)}`));
    writeFileSync(join(dir, 'port.txt'), '3297');
    const click = () => { const r = spawnSync('/usr/bin/osascript', [script], { encoding: 'utf8', timeout: 20000 }); assert.equal(r.status, 0, r.stderr); };
    const read = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
    const opened = join(t.dataDir, 'opened');
    click();
    assert.equal(read(log), 'http://localhost:3297/tasks');
    assert.equal(read(opened), '');
    const there = join(dir, 'Own büddy.app');
    mkdirSync(there);
    writeFileSync(join(dir, 'app.txt'), there);
    click();
    assert.equal(read(opened), `-a|${there}|http://127.0.0.1:3297/tasks|`);
    assert.equal(read(log), 'http://localhost:3297/tasks'); // no browser as well
    writeFileSync(join(dir, 'app.txt'), join(dir, 'gone.app')); // removed since: open fails
    click();
    assert.equal(read(log), 'http://localhost:3297/taskshttp://localhost:3297/tasks');
  } finally { t.cleanup(); }
});

test('GET /tasks/count gives the header number as JSON, not cached; other hosts are refused', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/tasks/count');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /application\/json/);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(r.body), { n: 0 });
    assert.equal((await get(app.port, '/tasks/count', { host: 'evil.example' })).status, 403);
    const page = await get(app.port, '/');
    assert.match(page.body, /<script src="\/static\/tasks-live\.js" defer><\/script>/);
    assert.equal((await get(app.port, '/static/tasks-live.js')).status, 200);
  } finally { await app.close(); }
  const js = readFileSync(join(UI, 'static', 'tasks-live.js'), 'utf8');
  assert.doesNotMatch(js, /https?:\/\//);
  assert.match(js, /'\/tasks\/count'/);
  assert.doesNotMatch(js, /innerHTML/);
});

test('Settings: the Mac alerts switch saves on and off with a plain form', async () => {
  const t = makeTemp();
  try {
    const page = (q = '') => settings({ dataDir: t.dataDir, csrf: 'tok', modules: ALL_ON, query: new URLSearchParams(q) }).body.__html;
    assert.match(page(), /id="alerts"/);
    assert.match(page(), /action="\/career\/do\/alerts-set"/);
    assert.match(page(), /name="alerts" value="1" checked> Tell me on this Mac when a task needs me or did not finish/);
    const a = actions['alerts-set'];
    assert.deepEqual(a.validate(new URLSearchParams('')).args, { on: false }); // an unticked box sends nothing
    assert.deepEqual(await a.runDirect({ on: false }, { dataDir: t.dataDir }), { redirect: '/settings?saved=alerts#alerts' });
    assert.equal(readAlerts(t.dataDir), false);
    assert.match(page('saved=alerts'), /Saved\. Mac alerts are off\./);
    assert.doesNotMatch(page(), /value="1" checked> Tell me/);
    await a.runDirect(a.validate(new URLSearchParams('alerts=1')).args, { dataDir: t.dataDir });
    assert.equal(readAlerts(t.dataDir), true);
  } finally { t.cleanup(); }
});

test('through the app: a finished task that needs you sends one alert, and the Mac alerts switch works with Job hunt off', async () => {
  const f = makeFakeRoot();
  const reply = '{"what":"Call the dentist","due":"2026-12-19","repeat":"none"}';
  const fc = makeFakeClaude(f.root, { lines: [{ type: 'system', subtype: 'init', session_id: 'f' }, { type: 'result', subtype: 'success', result: reply, total_cost_usd: 0.01 }] });
  const sent = [];
  const TOKEN = 'c'.repeat(64);
  const alerts = createAlerts({ dataDir: f.dataDir, wait: 5, send: (a) => sent.push(a) });
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, runsOptions: { claudePath: fc.path }, alerts, modules: { ...ALL_ON, career: false } });
  const post = (path, body) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&${body}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => { res.resume(); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location })); });
    req.on('error', fail); req.end(data);
  });
  try {
    const r = await post('/tasks/ask', 'tab=reminders&preset=add-reminder&text=call+the+dentist+friday');
    assert.equal(r.status, 303);
    const t0 = Date.now();
    while (sent.length === 0 && Date.now() - t0 < 8000) await new Promise((ok) => setTimeout(ok, 50));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].text, 'A Reminders task needs you. Open Tasks to answer.');
    assert.equal(JSON.parse((await get(app.port, '/tasks/count')).body).n, 1);
    const off = await post('/career/do/alerts-set', '');
    assert.equal(off.location, '/settings?saved=alerts#alerts'); // saved even though Job hunt is off
    assert.equal(readAlerts(f.dataDir), false);
  } finally { await app.close(); }
});

test('a phone was connected: said at once, also with a page open, and not when Mac alerts are off', (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ob-alert-phone-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const sent = [];
  const alerts = createAlerts({ dataDir, send: (a) => sent.push(a.text), macApp: () => null });
  alerts.pageSeen();
  alerts.phoneConnected();
  assert.deepEqual(sent, ['A phone was connected to your Ownbuddy. If this was not you, remove it in Settings.']);
  setAlerts(dataDir, false);
  alerts.phoneConnected();
  assert.equal(sent.length, 1);
});
