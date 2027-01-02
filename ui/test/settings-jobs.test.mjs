// Settings, "Runs by itself": the page, the job-set action, the card on Settings and the Scan page's schedule box.
// A made-up computer in memory and temp folders: the real launchctl, crontab, installers and LaunchAgents folder are
// never touched.
import './guard-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { get, makeTemp, startApp, writeFiles } from './helpers.mjs';
import { makeFakeRoot } from './fake-job-search.mjs';
import { render } from '../src/pages/settings-jobs.mjs';
import { render as settings } from '../src/pages/settings.mjs';
import { createJobs } from '../src/jobs-wiring.mjs';
import { DEFINITIONS } from '../src/actions/registry.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { JOB_IDS, labelsOf } from '../src/data/own-jobs.mjs';

const [REM, SCAN, WORK] = JOB_IDS;
const NAME = { [REM]: 'Interview reminder', [SCAN]: 'Saved job searches', [WORK]: 'New Berlin jobs from Workable' };
const NOW = Date.parse('2026-12-26T10:07:00Z'); // Saturday, 11:07 in Berlin
const at = (iso) => Date.parse(iso);
const EVIL = '<script>alert(1)</script>';

const state = (id, over = {}) => {
  const s = { id, shown: true, supported: true, on: true, owner: 'mine', oldName: false, lastRun: { state: 'ok', at: at('2026-12-26T08:00:00Z'), code: 0, reason: '' }, next: at('2026-12-26T17:00:00Z'), reasons: [], ...over };
  const free = s.supported && s.on !== null && s.owner !== 'other' && s.owner !== 'unknown';
  return { ...s, controls: over.controls ?? { turnOn: free && !s.on && s.owner !== 'moved', turnOff: free && s.on === true, fix: free && s.owner === 'moved' } };
};
const run = (name, atMs = null, reason = '') => ({ state: name, at: atMs, code: null, reason });
const context = (states, { look = 'classic', query = '', platform = 'darwin' } = {}) => ({ look, csrf: 'tok123', query: new URLSearchParams(query), jobs: { read: async () => states, platform, zone: 'Europe/Berlin', now: () => NOW } });
const page = async (states, opts) => (await render(context(states, opts))).body.__html;
const rowOf = (body, id) => new RegExp(`<li class="mod-row mod-row-wrap" id="job-${id}">.*?</li>`, 's').exec(body)?.[0] ?? '';
const count = (s, re) => (s.match(re) ?? []).length;

test('the page: title, back link, each job with what, when, internet, last run and its switch', async () => {
  for (const look of ['classic', 'route']) {
    const out = await render(context([state(REM), state(SCAN, { on: false, owner: 'none', lastRun: run('never'), next: null }), state(WORK)], { look }));
    assert.equal(out.title, 'Runs by itself');
    assert.equal(out.lights, '/settings');
    const body = out.body.__html;
    assert.match(body, /href="\/settings">.*Back to Settings<\/a>.*<h1>Runs by itself<\/h1>.*Jobs that work even when Ownbuddy is closed\./s);
    assert.match(rowOf(body, REM), /Interview reminder.*Shows a Mac alert about an interview that is tomorrow\..*Every day at 9:00 and 18:00\. Uses the internet: no\..*Last run: Today, 26 December, 09:00\./s);
    assert.match(rowOf(body, SCAN), /Looks every 15 minutes whether a search is due\. Uses the internet: yes, public job sites\..*Last run: never\./s);
    assert.ok(rowOf(body, WORK).includes(`from Workable, a job site, to ${look === 'route' ? 'Fresh for you' : 'your Inbox'}.`));
    assert.match(body, /While your computer is asleep or off, nothing runs\. Jobs start again after it wakes or you log in\./);
    assert.match(body, /Turning a job off keeps your files\. The <a href="\/settings#morning">Morning card<\/a> and <a href="\/settings\/backups">weekly backup<\/a> have their own settings\./);
    assert.doesNotMatch(body, /<script|style=/i);
  }
});

test('the switch: on or off, a plain form that posts the other value, named and described by its row', async () => {
  for (const look of ['classic', 'route']) {
    for (const on of [true, false]) {
      const body = await page(JOB_IDS.map((id) => state(id, { on, owner: on ? 'mine' : 'none' })), { look });
      for (const id of JOB_IDS) {
        const row = rowOf(body, id);
        assert.match(row, new RegExp(`<form method="post" action="/career/do/job-set" class="switch-form"><input type="hidden" name="csrf" value="tok123"><input type="hidden" name="job" value="${id}"><input type="hidden" name="on" value="${on ? 0 : 1}"><button type="submit" class="switch" role="switch" aria-checked="${on}" aria-labelledby="job-${id}-name" aria-describedby="job-${id}-what job-${id}-when">`));
        assert.match(row, new RegExp(`class="switch-word" aria-hidden="true">${on ? 'On' : 'Off'}<`));
      }
    }
  }
});

const CASES = [
  ['old name', REM, { oldName: true, reasons: ['old-name'] }, /Set up under the old name, life-ops\. Turning it off removes it\. Turning it on again uses the new name\./],
  ['folder moved', REM, { owner: 'moved', reasons: ['moved'] }, /Needs a fix.*The Ownbuddy folder was moved or renamed, so this job cannot find it\..*name="on" value="1"><button type="submit" class="btn btn-secondary">Fix this job</s],
  ['failed, no reason', REM, { lastRun: run('failed', at('2026-12-26T08:00:00Z')), reasons: ['last-run-failed'] }, /Did not work.*Today, 26 December, 09:00: it stopped with a problem\.( It tries again at 18:00\.)?/s],
  ['failed, time unknown', REM, { lastRun: run('failed'), reasons: ['last-run-failed'] }, /The last run stopped with a problem\./],
  ['never ran', REM, { lastRun: run('never'), reasons: ['never-ran'] }, /Last run: (never\.|not yet\. The first one is today at 18:00\.)/],
  ['running', SCAN, { lastRun: run('running', NOW) }, /Running now\./],
  ['alerts off', REM, { reasons: ['alerts-off'] }, /Mac alerts are off, so no alert will show\. <a href="\/settings#alerts">Turn on Mac alerts<\/a>/],
  ['job hunt off', SCAN, { reasons: ['job-hunt-off'] }, /<strong>Job hunt is off, this still runs\.<\/strong>/],
  ['no saved searches', SCAN, { reasons: ['no-saved-searches'], next: null }, /Nothing to run.*You have no saved searches, so nothing will run\. <a href="\/career\/scan\?tab=scheduled">Open (Automatic searches|Scheduled scans)<\/a>/s],
  ['all paused', SCAN, { reasons: ['all-paused'], next: null }, /Nothing to run.*All your saved searches are paused, so nothing will run\./s],
  ['could not be read', SCAN, { on: null, owner: 'unknown', reasons: ['unreadable'] }, /This job could not be read, so there is no switch\./],
];
test('every state of a row, in both looks, on and off', async () => {
  for (const [what, id, over, words] of CASES) {
    for (const look of ['classic', 'route']) {
      for (const on of over.on === null ? [null] : [true, false]) {
        const s = state(id, { ...over, on: on ?? (over.on === null ? null : on), next: on ? (over.next === undefined ? at('2026-12-26T17:00:00Z') : over.next) : null });
        const row = rowOf(await page([s], { look }), id);
        assert.match(row, words, `${what}, ${look}, ${on}`);
        assert.equal(count(row, /role="switch"/g), s.controls.turnOn || s.controls.turnOff ? 1 : 0, `${what}: switch, on ${on}`);
      }
    }
  }
});

test('failed and never run say the next time only while the job is on', async () => {
  const failed = (next, on = true) => page([state(REM, { on, next, lastRun: run('failed', at('2026-12-25T08:00:00Z')), reasons: on ? ['last-run-failed'] : [] })]);
  assert.match(await failed(at('2026-12-26T17:00:00Z')), /Friday 25 December, 09:00: it stopped with a problem\. It tries again at 18:00\./);
  assert.match(await failed(at('2026-12-27T08:00:00Z')), /It tries again tomorrow at 09:00\./);
  assert.match(await failed(at('2026-12-29T08:00:00Z')), /It tries again on Tuesday 29 December at 09:00\./);
  assert.doesNotMatch(await failed(null, false), /tries again/);
  assert.match(await page([state(REM, { lastRun: run('never'), next: at('2026-12-27T08:00:00Z') })]), /Last run: not yet\. The first one is tomorrow at 09:00\./);
});

test('a failed saved search says its date and a plain reason, from fixed words only', async () => {
  const words = {
    timeout: 'the search took too long and was stopped', stopped: 'the search was stopped before it ended', 'no-words': 'the search has no job title words to look for',
    network: 'the job sites could not be reached', 'disk-full': 'the disk is full', 'not-allowed': 'Ownbuddy was not allowed to read or write a file',
    'no-settings': 'the search settings file of Job hunt is missing', 'bad-settings': 'the search settings file of Job hunt could not be read',
  };
  for (const [code, say] of Object.entries(words)) {
    const body = await page([state(SCAN, { lastRun: run('failed', NOW, code), reasons: ['last-run-failed'] })]);
    assert.ok(body.includes(`Today, 26 December, 11:07: ${say}.`), code);
  }
  for (const odd of [`${EVIL} at Example Co.`, 'constructor']) {
    const body = await page([state(SCAN, { lastRun: run('failed', NOW, odd), reasons: ['last-run-failed'] })]);
    assert.match(body, /11:07: it stopped with a problem\./);
    assert.doesNotMatch(body, /alert\(1\)|Example Co|function/);
  }
});

test('not a Mac: the Mac jobs say so and have no switch, the saved searches keep theirs', async () => {
  const off = { supported: false, on: false, owner: 'none', reasons: ['mac-only'], next: null };
  const body = await page([state(REM, off), state(SCAN), state(WORK, { ...off, shown: false })], { platform: 'linux' });
  assert.match(rowOf(body, REM), /Mac only.*It works on a Mac only\./s);
  assert.doesNotMatch(rowOf(body, REM), /role="switch"|Every day|Last run/);
  assert.match(rowOf(body, SCAN), /role="switch"/);
  assert.equal(rowOf(body, WORK), '');
  const win = await page([state(SCAN, { ...off, reasons: ['unsupported'] })], { platform: 'win32' });
  assert.match(win, /Not on this system.*It works on a Mac or Linux only\./s);
});

test('another copy has no switch; a test copy says so on top, in both looks', async () => {
  const theirs = (reasons) => JOB_IDS.map((id) => state(id, { owner: 'other', reasons, lastRun: run('unknown'), next: null }));
  for (const look of ['classic', 'route']) {
    const test_ = await page(theirs(['test-copy']), { look });
    assert.match(test_, /This is a test copy with its own files\. It cannot change the jobs of your real Ownbuddy\./);
    assert.equal(count(test_, /Belongs to your other copy/g), 3);
    assert.doesNotMatch(test_, /role="switch"|<form|Last run/);
    assert.doesNotMatch(await page(theirs(['other-copy']), { look }), /test copy/);
  }
});

test('the Workable row shows only where the job is or was, but stays for the line about it', async () => {
  const gone = state(WORK, { shown: false, on: false, owner: 'none' });
  assert.equal(rowOf(await page([gone]), WORK), '');
  assert.match(rowOf(await page([gone], { query: `done=off&job=${WORK}` }), WORK), /New Berlin jobs from Workable is off\./);
});

test('the line after a press stands above the row it is about, from fixed words only', async () => {
  const words = {
    on: /notice-success" role="status"><div><p>NAME is on\. The other jobs did not change\./,
    off: /NAME is off\. Your files are kept\. The other jobs did not change\./,
    busy: /notice-info.*This job is already being changed\. Wait a moment\./s,
    'refused-on': /notice-danger.*Your Mac did not let Ownbuddy turn this on\. It is still off\. Open System Settings, General, Login Items, allow it, then try again\./s,
    'refused-off': /Your Mac did not let Ownbuddy turn this off\. It is still on\./,
    'failed-on': /NAME could not be turned on\./,
    'failed-off': /NAME could not be turned off\./,
    blocked: /NAME cannot be changed from here\./,
  };
  for (const look of ['classic', 'route']) {
    for (const [code, expect] of Object.entries(words)) {
      for (const id of JOB_IDS) {
        const on = !['off', 'refused-on', 'failed-on'].includes(code); // the state the line is about
        const body = await page(JOB_IDS.map((j) => state(j, { on, owner: on ? 'mine' : 'none' })), { look, query: `done=${code}&job=${id}` });
        assert.match(rowOf(body, id), new RegExp(expect.source.replace('NAME', NAME[id]), expect.flags), `${code} ${id}`);
        assert.ok(rowOf(body, id).indexOf('role="status"') < rowOf(body, id).indexOf('mod-text'), 'above the row');
        assert.equal(count(body, /role="status"/g), 1);
      }
    }
  }
  for (const query of [`done=${encodeURIComponent(EVIL)}&job=${REM}`, `done=on&job=${encodeURIComponent(EVIL)}`, `done=constructor&job=${REM}`, 'done=on']) {
    const body = await page([state(REM)], { query });
    assert.doesNotMatch(body, /role="status"|<script>|alert\(1\)/, query);
  }
  assert.doesNotMatch(await page([state(REM)], { platform: 'linux', query: `done=refused-off&job=${REM}` }), /Mac did not|Login Items/);
});

test('the line after a press is left out when the job is no longer like that', async () => {
  const said = async (code, over) => /role="status"/.test(await page([state(REM, over)], { query: `done=${code}&job=${REM}` }));
  const off = { on: false, owner: 'none', next: null };
  assert.equal(await said('on', off), false);
  assert.equal(await said('off', {}), false);
  assert.equal(await said('on', { on: null, owner: 'unknown' }), false);
  assert.equal(await said('refused-on', {}), false);
  assert.equal(await said('failed-on', {}), false);
  assert.equal(await said('refused-off', off), false);
  assert.equal(await said('failed-off', off), false);
  assert.match(await page([state(REM, { owner: 'moved' })], { query: `done=failed-on&job=${REM}` }), /could not be turned on/); // a fix that failed
});

test('the Mac refused: said on the row, and only once after a press', async () => {
  const s = state(REM, { on: false, owner: 'none', reasons: ['refused'], next: null });
  assert.equal(count(await page([s]), /did not let Ownbuddy turn this on/g), 1);
  assert.equal(count(await page([s], { query: `done=refused-on&job=${REM}` }), /did not let Ownbuddy turn this on/g), 1);
});

test('the state cannot be read: a plain page with the way back', async () => {
  const body = await page(null);
  assert.match(body, /The jobs could not be read right now/);
  assert.match(body, /Back to Settings/);
});

// ---- the card on Settings ----
const card = (jobStates) => /<section class="card" id="jobs">.*?<\/section>/s.exec(settings({ modules: ALL_ON, dataDir: '/no-such-folder', csrf: 't', query: new URLSearchParams(), jobStates }).body.__html)[0];
test('the card: how many are on, with a tag for a broken one', () => {
  const three = (over = {}) => [state(REM, over), state(SCAN, { on: false, owner: 'none' }), state(WORK)];
  assert.match(card(three()), /<h2>Runs by itself<\/h2><p>2 of 3 jobs are on\. <\/p>\s*<p class="note">Jobs that work on this computer even when Ownbuddy is closed\.<\/p>\s*<p><a class="btn btn-secondary" href="\/settings\/jobs">See and change<\/a>/);
  assert.match(card(three({ owner: 'moved', reasons: ['moved'] })), /Needs a fix/);
  assert.match(card(three({ reasons: ['last-run-failed'] })), /Did not work/);
  const linux = [state(REM, { supported: false, on: false }), state(SCAN), state(WORK, { supported: false, shown: false, on: false })];
  assert.match(card(linux), /1 of 1 job is on\./);
  for (const states of [null, undefined, three({ on: null, owner: 'unknown' }), three({ owner: 'other' })]) {
    assert.doesNotMatch(card(states), / jobs? (is|are) on/);
    assert.match(card(states), /See and change/);
  }
});

test('the links on top jump to cards that are on the page', () => {
  const body = settings({ modules: ALL_ON, dataDir: '/no-such-folder', csrf: 't', query: new URLSearchParams() }).body.__html;
  const nav = /<nav class="subnav rt-places" aria-label="On this page">.*?<\/nav>/s.exec(body)[0];
  assert.deepEqual([...nav.matchAll(/href="#(\w+)">([^<]+)</g)].map((m) => m[2]), ['Parts', 'AI', 'Morning card', 'Runs by itself', 'Backups', 'Check', 'Updates']);
  for (const id of ['parts', 'ai', 'morning', 'jobs', 'backups', 'check']) assert.match(body, new RegExp(`id="${id}"`)); // updates: settings-updates has it
});

// ---- through the app, with a made-up computer ----
const TOKEN = 'd'.repeat(64);
const OK = { code: 0, stdout: '', stderr: '', failed: false };
const PROGRAM = { [REM]: 'local-jobs/interview-reminder.mjs', [SCAN]: 'scheduled-scans-runner.mjs', [WORK]: 'local-jobs/workable-watch.sh' };
const never = () => new Promise(() => {});

function computer(rootDir, dataDir, home, platform = 'darwin') {
  const moduleDir = join(rootDir, 'job-search');
  const agents = join(home, 'Library', 'LaunchAgents');
  mkdirSync(agents, { recursive: true });
  mkdirSync(join(dataDir, 'career', 'data'), { recursive: true });
  writeFiles(moduleDir, Object.fromEntries(Object.values(PROGRAM).map((p) => [p, ''])));
  const command = `cd '${moduleDir}' && JOB_SEARCH_DATA_DIR='${dataDir}/career' '/opt/node' '${PROGRAM[SCAN]}'`;
  const loaded = new Set();
  const made = { cron: '', installs: [], installer: null };
  const turn = (id, want) => {
    if (platform === 'linux') { made.cron = want ? `*/15 * * * * ${command} # ownbuddy recurring scan\n` : ''; return; }
    const label = labelsOf(id)[0];
    const args = id === SCAN ? ['/bin/sh', '-c', command] : ['/opt/node', `${moduleDir}/${PROGRAM[id]}`];
    const file = join(agents, `${label}.plist`);
    if (!want) { loaded.delete(label); rmSync(file, { force: true }); return; }
    loaded.add(label);
    writeFileSync(file, `<plist><dict><key>ProgramArguments</key><array>${args.map((a) => `<string>${a.replaceAll('&', '&amp;')}</string>`).join('')}</array><key>JOB_SEARCH_DATA_DIR</key> <string>${dataDir}/career</string></dict></plist>`);
  };
  const exec = async (program, args) => {
    if (program === '/bin/launchctl' && args[0] === 'print') return loaded.has(args[1].split('/').pop()) ? OK : { ...OK, code: 113 };
    if (program === '/bin/launchctl') return OK;
    if (program === '/usr/bin/crontab') return made.cron ? { ...OK, stdout: made.cron } : { ...OK, code: 1, stderr: 'no crontab for sam' };
    const id = program === '/bin/sh' ? SCAN : args.at(-1);
    const want = !args.includes('remove') && !args.includes('--remove');
    made.installs.push(`${id} ${want ? 'on' : 'off'}`);
    if (made.installer) await made.installer();
    turn(id, want);
    return OK;
  };
  const jobs = { exec, home, platform, uid: 501, env: {}, now: () => NOW, zone: 'Europe/Berlin', alive: () => false, runScript: async () => ({ ok: false, stdout: '' }), waitMs: 60000 };
  return { jobs, turn, made };
}

async function rig({ platform, modules, jobs: over = {}, on = [] } = {}) {
  const temp = makeTemp();
  const c = computer(temp.rootDir, temp.dataDir, join(temp.base, 'home'), platform);
  for (const id of on) c.turn(id, true);
  const app = await startApp({ csrfToken: TOKEN, dataDir: temp.dataDir, rootDir: temp.rootDir, jobs: { ...c.jobs, ...over }, ...(modules ? { modules } : {}) });
  return { ...c, app, temp, close: async () => { await app.close(); temp.cleanup(); } };
}

function post(port, path, body, { token = TOKEN, origin } = {}) {
  return new Promise((ok, fail) => {
    const b = `${token ? `csrf=${token}&` : ''}${body}`;
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', setHost: false, headers: { Host: `localhost:${port}`, Origin: origin ?? `http://localhost:${port}`,
      'Content-Type': 'application/x-www-form-urlencoded', Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(b) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => (t += c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: t }));
    });
    req.on('error', fail); req.end(b);
  });
}

test('turn one on and off: one installer run, back to the row, the others unchanged, also with Job hunt off', async () => {
  for (const modules of [undefined, { ...ALL_ON, career: false }]) {
    const t = await rig({ modules });
    try {
      for (const [on, words] of [[1, 'Interview reminder is on.'], [0, 'Interview reminder is off.']]) {
        const r = await post(t.app.port, '/career/do/job-set', `job=${REM}&on=${on}`);
        assert.equal(r.status, 303, r.body);
        assert.equal(r.headers.location, `/settings/jobs?done=${on ? 'on' : 'off'}&job=${REM}#job-${REM}`);
        const page_ = await get(t.app.port, r.headers.location.split('#')[0]);
        assert.equal(page_.status, 200);
        assert.match(rowOf(page_.body, REM), new RegExp(`${words}.*aria-checked="${!!on}"`, 's'));
        assert.match(rowOf(page_.body, SCAN), /aria-checked="false"/);
      }
      assert.deepEqual(t.made.installs, [`${REM} on`, `${REM} off`]);
    } finally { await t.close(); }
  }
});

test('with the career disk not plugged in, the page still offers Off and the press reaches the installer', async () => {
  const t = await rig({ on: [REM] });
  try {
    const disk = join(realpathSync(t.temp.base), 'unplugged'); // the job file names where the link led
    const file = join(t.temp.base, 'home', 'Library', 'LaunchAgents', `${labelsOf(REM)[0]}.plist`);
    writeFileSync(file, readFileSync(file, 'utf8').replace(`${t.temp.dataDir}/career</string>`, `${disk}/career</string>`));
    rmSync(join(t.temp.dataDir, 'career'), { recursive: true });
    symlinkSync(join(disk, 'career'), join(t.temp.dataDir, 'career'));
    const page_ = await get(t.app.port, '/settings/jobs');
    assert.match(rowOf(page_.body, REM), /role="switch" aria-checked="true"/);
    const r = await post(t.app.port, '/career/do/job-set', `job=${REM}&on=0`);
    assert.equal(r.headers.location, `/settings/jobs?done=off&job=${REM}#job-${REM}`, r.body);
    assert.deepEqual(t.made.installs, [`${REM} off`]);
  } finally { await t.close(); }
});

test('the page and the card work in both looks through the app', async () => {
  for (const look of ['classic', 'route']) {
    const temp = makeTemp();
    const c = computer(temp.rootDir, temp.dataDir, join(temp.base, 'home'));
    c.turn(REM, true);
    const app = await startApp({ csrfToken: TOKEN, dataDir: temp.dataDir, rootDir: temp.rootDir, jobs: c.jobs, look });
    try {
      const jobs = await get(app.port, '/settings/jobs');
      assert.match(jobs.body, /<h1>Runs by itself<\/h1>/);
      assert.match(jobs.body, /Back to Settings/);
      assert.match(/<section class="card" id="jobs">.*?<\/section>/s.exec((await get(app.port, '/settings')).body)[0], /1 of 2 jobs are on\./);
      assert.match((await get(app.port, '/report?from=%2Fsettings%2Fjobs')).body, /\/settings\/jobs/);
    } finally { await app.close(); temp.cleanup(); }
  }
});

test('a press without the token or from another site, an unknown job or value: refused, nothing runs', async () => {
  const t = await rig();
  try {
    assert.equal((await post(t.app.port, '/career/do/job-set', `job=${REM}&on=1`, { token: '' })).status, 403);
    assert.equal((await post(t.app.port, '/career/do/job-set', `job=${REM}&on=1`, { token: 'e'.repeat(64) })).status, 403);
    assert.equal((await post(t.app.port, '/career/do/job-set', `job=${REM}&on=1`, { origin: 'http://evil.example' })).status, 403);
    for (const body of [`job=../x&on=1`, `job=constructor&on=1`, `job=${REM}&on=yes`, `job=${REM}`]) {
      assert.equal((await post(t.app.port, '/career/do/job-set', body)).status, 400, body);
    }
    assert.deepEqual(t.made.installs, []);
  } finally { await t.close(); }
});

test('a second press while the first is working is told to wait, and the schedule buttons refuse', async () => {
  const t = await rig();
  try {
    let go;
    let started;
    const running = new Promise((ok) => { started = ok; });
    t.made.installer = () => new Promise((ok) => { go = ok; started(); });
    const before = await post(t.app.port, '/career/do/setup-start', 'what=schedule'); // a confirm page opened before the switch
    assert.equal(before.status, 303);
    const first = post(t.app.port, '/career/do/job-set', `job=${SCAN}&on=1`);
    await running;
    const second = await post(t.app.port, '/career/do/job-set', `job=${SCAN}&on=1`);
    assert.equal(second.headers.location, `/settings/jobs?done=busy&job=${SCAN}#job-${SCAN}`);
    for (const what of ['schedule', 'schedule-remove']) {
      const r = await post(t.app.port, '/career/do/setup-start', `what=${what}`);
      assert.equal(r.status, 409);
      assert.match(r.body, /already being changed/);
    }
    const yes = await post(t.app.port, before.headers.location);
    assert.equal(yes.status, 303);
    assert.match((await get(t.app.port, yes.headers.location)).body, /The scan schedule is already being changed/);
    go();
    assert.match((await first).headers.location, /done=on&/);
    assert.deepEqual(t.made.installs, [`${SCAN} on`]);
  } finally { await t.close(); }
});

test('the switch of the saved searches waits while a set-up run of the schedule is queued or running', async () => {
  const temp = makeTemp();
  try {
    const c = computer(temp.rootDir, temp.dataDir, join(temp.base, 'home'));
    let list = [];
    const jobs = createJobs({ rootDir: temp.rootDir, dataDir: temp.dataDir, getRuns: () => ({ list: () => list }), options: c.jobs });
    for (const [kind, status] of [['setup-schedule', 'queued'], ['setup-schedule-remove', 'running']]) {
      list = [{ kind, status }];
      assert.equal((await jobs.set(SCAN, true)).reason, 'busy');
    }
    assert.deepEqual(c.made.installs, []);
    list = [{ kind: 'setup-schedule', status: 'done' }];
    assert.equal((await jobs.set(SCAN, true)).ok, true);
  } finally { temp.cleanup(); }
});

test('Settings opens when a command never answers, with the card and no numbers', async () => {
  const t = await rig({ jobs: { exec: never, waitMs: 1 } });
  try {
    const r = await get(t.app.port, '/settings');
    assert.equal(r.status, 200);
    assert.match(r.body, /id="jobs".*See and change/s);
    assert.doesNotMatch(r.body, / jobs? (is|are) on/);
  } finally { await t.close(); }
});

test('Settings and the jobs page open when the computer cannot be asked at all', async () => {
  const temp = makeTemp();
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir }); // no made-up commands: reading refuses
  try {
    assert.match((await get(app.port, '/settings')).body, /id="jobs".*See and change/s);
    assert.match((await get(app.port, '/settings/jobs')).body, /The jobs could not be read right now/);
  } finally { await app.close(); temp.cleanup(); }
});

// ---- the Scan page's schedule box ----
async function scanPage({ platform = 'darwin', on = false, installed = false, exec, waitMs } = {}) {
  const f = makeFakeRoot();
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify({ ok: true, jobs: [], runs: [], scheduler: { installed, lastTick: null } }));
  mkdirSync(join(f.dataDir, 'career', 'data'), { recursive: true });
  const c = computer(f.root, f.dataDir, join(f.root, 'home'), platform);
  if (on) c.turn(SCAN, true);
  const app = await startApp({ dataDir: f.dataDir, rootDir: f.root, jobs: { ...c.jobs, ...(exec ? { exec, waitMs } : {}) } });
  try {
    const r = await get(app.port, '/career/scan?tab=scheduled');
    assert.equal(r.status, 200);
    return /<h3>Schedule on this computer<\/h3>.*?<\/section>/s.exec(r.body)[0];
  } finally { await app.close(); rmSync(f.root, { recursive: true, force: true }); }
}
test('the Scan page shows what the computer runs, on a Mac and on Linux', async () => {
  for (const platform of ['darwin', 'linux']) {
    assert.match(await scanPage({ platform, on: true }), /The schedule is installed\..*value="schedule-remove".*Remove the schedule/s, platform);
    assert.match(await scanPage({ platform, on: false, installed: true }), /not installed.*value="schedule".*Turn on the schedule/s, platform);
  }
});
test('the Scan page keeps the saved answer when the state cannot be read', async () => {
  for (const installed of [true, false]) {
    for (const exec of [never, async () => ({ code: null, stdout: '', stderr: '', failed: true })]) {
      const box = await scanPage({ installed, exec, waitMs: exec === never ? 1 : 60000 });
      assert.match(box, installed ? /Remove the schedule/ : /Turn on the schedule/);
    }
  }
});

// ---- the schedule buttons of a test copy, or when the schedule is another copy's ----
const TEST_WORDS = /This is a test copy with its own files\. It cannot change the jobs of your real Ownbuddy\./;
const OTHER_WORDS = /The scan schedule belongs to your other copy, so it cannot be changed from here\./;

// The schedule as another folder of Ownbuddy set it up.
function otherSchedule(t, platform) {
  const dir = join(t.temp.base, 'other-copy');
  writeFiles(dir, { [PROGRAM[SCAN]]: '' });
  const command = `cd '${dir}' && JOB_SEARCH_DATA_DIR='${dir}/data/career' '/opt/node' '${PROGRAM[SCAN]}'`;
  if (platform === 'linux') { t.made.cron = `*/15 * * * * ${command} # ownbuddy recurring scan\n`; return; }
  t.turn(SCAN, true); // loaded, then its file is the other one's
  writeFileSync(join(t.temp.base, 'home', 'Library', 'LaunchAgents', `${labelsOf(SCAN)[0]}.plist`), `<plist><dict><key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>${command.replaceAll('&', '&amp;')}</string></array></dict></plist>`);
}

async function scanRig({ platform = 'darwin', env = {} } = {}) {
  const f = makeFakeRoot();
  writeFileSync(join(f.jobSearchDir, 'answer-ui-read.mjs.json'), JSON.stringify({ ok: true, jobs: [], runs: [], scheduler: { installed: false, lastTick: null } }));
  const c = computer(f.root, f.dataDir, join(f.root, 'home'), platform);
  const app = await startApp({ csrfToken: TOKEN, dataDir: f.dataDir, rootDir: f.root, jobs: { ...c.jobs, env } });
  const box = async () => /<h3>Schedule on this computer<\/h3>.*?<\/section>/s.exec((await get(app.port, '/career/scan?tab=scheduled')).body)[0];
  return { ...c, app, box, temp: { base: f.root }, close: async () => { await app.close(); rmSync(f.root, { recursive: true, force: true }); } };
}

async function refused(t, words) {
  const box = await t.box();
  assert.match(box, words);
  assert.doesNotMatch(box, /<form|<button|setup-start/);
  for (const what of ['schedule', 'schedule-remove']) {
    const r = await post(t.app.port, '/career/do/setup-start', `what=${what}`);
    assert.equal(r.status, 409);
    assert.match(r.body, words);
  }
  assert.deepEqual(t.made.installs, []);
}

test('a test copy has its sentence in place of the schedule buttons, and a press is refused', async () => {
  for (const platform of ['darwin', 'linux']) {
    const t = await scanRig({ platform, env: { OWNBUDDY_JOBS: '0' } });
    try { await refused(t, TEST_WORDS); } finally { await t.close(); }
  }
});

test('a schedule of another copy: no buttons, and a press is refused', async () => {
  for (const platform of ['darwin', 'linux']) {
    const t = await scanRig({ platform });
    try {
      otherSchedule(t, platform);
      await refused(t, OTHER_WORDS);
    } finally { await t.close(); }
  }
});

test('the yes on an older confirm page is refused when the schedule is another copy\'s by then, or in a test copy', async () => {
  const t = await scanRig();
  try {
    const asked = await post(t.app.port, '/career/do/setup-start', 'what=schedule');
    assert.equal(asked.status, 303);
    otherSchedule(t, 'darwin');
    const yes = await post(t.app.port, asked.headers.location);
    assert.equal(yes.status, 303);
    assert.match((await get(t.app.port, yes.headers.location)).body, OTHER_WORDS);
  } finally { await t.close(); }
  const jobs = createJobs({ rootDir: '/x', dataDir: '/x', getRuns: () => null, options: { env: { OWNBUDDY_JOBS: '0' } } });
  assert.match(await DEFINITIONS['setup-start'].recheck({ args: { what: 'schedule' } }, {}, { jobs }), TEST_WORDS);
});
