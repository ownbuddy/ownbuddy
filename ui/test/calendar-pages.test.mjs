// "Add to calendar" over HTTP: look, save, saved page, file, "I have deleted it" and every guard. All data is made up.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { onOf } from '../src/data/calendar-events.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';
import { hideHeadings } from '../src/safe-headings.mjs';
import { layout } from '../src/shell.mjs';
import { html } from '../src/html.mjs';
import { createServer } from 'node:http';
import { createCalendarWiring } from '../src/calendar-wiring.mjs';

const TODAY = '2026-12-26';
const TOKEN = 'b'.repeat(64);
const NOW = Date.parse('2026-12-26T10:54:00Z');
const LINK = `https:${'//'}meet.example.com/j/1?pwd=made-up`;
const note = (date, time = '14:00', round = 'Second round') => `interview booked ${date}${time ? ` ${time}` : ''}${round ? ` (round: ${round})` : ''}`;
const BOOKED = note('2026-12-29');
const ON = onOf(BOOKED);
const JOB = '/career/applications/12/calendar';
const ASK = `${JOB}?what=interview&on=${ON}`;
const REM = '/reminders/renew-the-passport/calendar';

const tracker = (notes = BOOKED, status = 'Interview') => `# Applications\n\n| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n| 12 | 2026-12-01 | Example Co | Baker | 4.0/5 | ${status} | ${notes} |\n| 14 | 2026-12-01 | Sample Ltd | Cook | 4.0/5 | Applied |  |\n`;
const row = (id, due, what, source = 'manual') => `| ${due} | ${what} | other | ${source} | open | secret note | ${id} | none |`;
const reminders = `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n${[
  row('renew-the-passport', '2027-01-05', 'Renew the passport'), row('calendar', '2027-01-05', 'Calendar'),
  row('talk', '2026-12-29', 'Interview with Example Co', 'interview:12:2026-12-29 14:00'), row('late', '2026-12-01', 'Old thing'),
].join('\n')}\n\n## Done\n\n| Due | What | Module | Done on | Note | Id |\n|---|---|---|---|---|---|\n`;

function send(port, path, { method = 'POST', fields = {}, origin, cookie = TOKEN, type = 'application/x-www-form-urlencoded' } = {}) {
  return new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const headers = { Host: `localhost:${port}`, 'Content-Type': type, Origin: origin ?? `http://localhost:${port}`, Cookie: `lo_csrf=${cookie}`, 'Content-Length': Buffer.byteLength(data) };
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, headers: res.headers, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

async function world(t, { look = 'classic', files = {}, reads, today = TODAY } = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'career/applications.md': tracker(), 'reminders.md': reminders, ...files });
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  const clock = { now: NOW };
  const scriptReads = { followupCadence: reads ?? (async () => ({ ok: true, data: { followupsEnabled: true, entries: [{ num: 14, company: 'Sample Ltd', role: 'Cook', status: 'Applied', urgency: 'waiting', nextFollowupDate: '2027-01-04', daysSinceApplication: 25, followupCount: 0 }] } })), clear() {} };
  const opts = { dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today, now: () => clock.now, look, modules: null, scriptReads };
  let app = await startApp(opts);
  t.after(async () => { await app.close(); temp.cleanup(); });
  const listFile = join(temp.dataDir, 'ui-state', 'calendar.json');
  const w = {
    temp, clock, listFile,
    get: (path, how) => get(app.port, path, how),
    send: (path, how) => send(app.port, path, how),
    events: () => (existsSync(listFile) ? JSON.parse(readFileSync(listFile, 'utf8')).events : []),
    restart: async () => { await app.close(); app = await startApp(opts); },
    // Look at the check page, then press the button. fields are added to the form's own.
    async save(address, fields = {}) {
      const page = await w.get(address);
      assert.equal(page.status, 200, page.body);
      const action = /class="card confirm cal-check" method="post" action="([^"]+)"/.exec(page.body)[1].replaceAll('&amp;', '&');
      const seen = /name="seen" value="([0-9a-f]+)"/.exec(page.body)[1];
      return w.send(action, { fields: { seen, ...fields } });
    },
  };
  return w;
}
const refreshOf = (body) => /<meta http-equiv="refresh" content="1; url=([^"]+)">/.exec(body)?.[1].replaceAll('&amp;', '&');
const unfold = (text) => text.replace(/\r\n /g, '');

for (const look of ['classic', 'route']) {
  test(`${look} look: check, save, saved page and file of an interview`, async (t) => {
    const w = await world(t, { look });
    const page = await w.get(ASK);
    assert.equal(page.status, 200);
    assert.match(page.body, /Interview: Example Co, Baker \(Second round\)/);
    assert.match(page.body, /<h1>Add to calendar<\/h1>/);
    assert.match(page.body, /href="\/career\/applications\/12#interview-date"/);
    assert.doesNotMatch(page.body, /detail-page|http-equiv="refresh"|[\uFDD0\uFDD1]/);
    assert.match(page.body, /private-page/);
    assert.equal(w.events().length, 0, 'looking writes nothing');

    const done = await w.save(ASK, { minutes: '90' });
    assert.equal(done.status, 303, done.body);
    assert.match(done.to, new RegExp(`^${JOB}/saved\\?what=interview&on=${ON}&f=[0-9a-f]{32}$`));
    const [record] = w.events();
    assert.equal(record.saved.minutes, 90);
    assert.equal(record.saved.date, '2026-12-29');

    const saved = await w.get(done.to);
    assert.equal(saved.status, 200);
    assert.match(saved.body, /<h1>Now open the file<\/h1>/);
    assert.match(saved.body, /<span class="private">interview-example-co-2026-12-29\.ics<\/span>/);
    const url = refreshOf(saved.body);
    assert.equal(url, done.to.replace('/saved?', '/file?'));
    assert.ok(saved.body.indexOf('http-equiv="refresh"') < saved.body.indexOf('</head>'));

    const file = await w.get(url);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'text/calendar; charset=utf-8');
    assert.equal(file.headers['content-disposition'], 'attachment; filename="interview-example-co-2026-12-29.ics"');
    assert.equal(file.headers['cache-control'], 'no-store');
    assert.equal(file.headers['x-content-type-options'], 'nosniff');
    assert.match(file.body, /^BEGIN:VCALENDAR\r\n/);
    assert.match(unfold(file.body), /DTSTART:20261229T130000Z\r\nDTEND:20261229T143000Z/);
    const head = await w.get(url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
  });
}

test('private: the file, its name and the choice on the next visit say nothing', async (t) => {
  const w = await world(t);
  const done = await w.save(ASK, { private: 'on' });
  const file = await w.get(refreshOf((await w.get(done.to)).body));
  assert.match(file.headers['content-disposition'], /filename="appointment-2026-12-29\.ics"/);
  assert.match(file.body, /SUMMARY:Appointment\r\n/);
  assert.doesNotMatch(file.body, /Example|Baker|Second/);
  assert.match((await w.get(ASK)).body, /name="private" checked/);
});

test('a second press gives the same file and version, and a second code', async (t) => {
  const w = await world(t);
  const first = await w.save(ASK);
  w.clock.now += 60000;
  const second = await w.save(ASK);
  assert.notEqual(first.to, second.to);
  const fileOf = async (to) => (await w.get(to.replace('/saved?', '/file?'))).body;
  assert.equal(await fileOf(first.to), await fileOf(second.to));
  assert.equal(w.events().length, 1);
  assert.equal(w.events()[0].saved.seq, 1);
  assert.match((await w.get(second.to)).body, /Many calendars replace the old entry/);
});

test('missing token, wrong cookie, wrong origin and wrong type are refused and write nothing', async (t) => {
  const w = await world(t);
  const gone = `${JOB}/gone?what=interview&on=${ON}`;
  for (const path of [ASK, gone, REM]) {
    for (const how of [{ fields: { csrf: '' } }, { fields: { csrf: 'x'.repeat(64) } }, { cookie: 'x' }, { origin: `http:${'//'}evil.example` }]) {
      const r = await w.send(path, how);
      assert.equal(r.status, 403, `${path} ${JSON.stringify(how)}`);
    }
    assert.equal((await w.send(path, { type: 'text/plain' })).status, 415);
  }
  assert.equal(existsSync(w.listFile), false);
});

test('a date that changed between looking and pressing: the check page again, choices kept, nothing written', async (t) => {
  const w = await world(t);
  const r = await w.send(ASK, { fields: { seen: 'old', minutes: '120', private: 'on' } });
  assert.equal(r.status, 409);
  assert.match(r.body, /This date changed while you were looking\. Check it again\./);
  assert.match(r.body, /value="120" checked/);
  assert.match(r.body, /name="private" checked/);
  assert.equal(existsSync(w.listFile), false);
});

test('an unknown, old, foreign or forgotten code goes back to the check page', async (t) => {
  const w = await world(t);
  const done = await w.save(ASK);
  const code = /f=([0-9a-f]+)/.exec(done.to)[1];
  for (const path of [`${JOB}/file?what=interview&on=${ON}&f=${'0'.repeat(32)}`, `${JOB}/saved?what=interview&on=${ON}`]) {
    const r = await w.get(path);
    assert.equal(r.status, 303);
    assert.equal(r.headers.location, ASK);
  }
  const other = await w.get(`${REM}/file?f=${code}`);
  assert.equal(other.status, 303, 'a code only works under its own address');
  assert.equal(other.headers.location, REM);
  w.clock.now += 3600000;
  assert.equal((await w.get(done.to)).status, 303, 'one hour');
  const again = await w.save(ASK);
  await w.restart();
  assert.equal((await w.get(again.to.replace('/saved?', '/file?'))).headers.location, ASK);
});

test('only the last 20 files are kept', async (t) => {
  const w = await world(t);
  const first = await w.save(ASK);
  for (let i = 0; i < 20; i += 1) await w.save(ASK);
  assert.equal((await w.get(first.to)).status, 303);
});

test('a kept file leaves memory after the hour, without anyone opening a page', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'reminders.md': reminders });
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  const clock = { now: NOW };
  const wiring = createCalendarWiring({ dataDir: temp.dataDir, today: () => TODAY, now: () => clock.now, modules: () => ({ reminders: true }) });
  const server = createServer((req, res) => {
    const life = { csrf: TOKEN, headers: {}, send: (status, type, text) => res.writeHead(status).end(text), page: (status, page) => res.writeHead(status).end(page.body.__html) };
    wiring.handle(req, res, req.url.split('?')[0], life);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(async () => { await new Promise((ok) => server.close(ok)); temp.cleanup(); });
  const { port } = server.address();
  const press = async () => {
    const seen = /name="seen" value="([0-9a-f]+)"/.exec((await get(port, REM)).body)[1];
    assert.equal((await send(port, REM, { fields: { seen } })).status, 303);
  };

  await press();
  assert.equal(wiring.held(), 1);
  clock.now += 3600000;
  await press();
  assert.equal(wiring.held(), 1, 'a new file pushes the old one out');
  clock.now += 3599999;
  t.mock.timers.tick(60000);
  assert.equal(wiring.held(), 1, 'not yet an hour');
  clock.now += 1;
  t.mock.timers.tick(60000);
  assert.equal(wiring.held(), 0, 'the timer alone');
});

test('module off: the usual note, and nothing is written', async (t) => {
  const w = await world(t);
  setModule(w.temp.dataDir, 'career', false);
  setModule(w.temp.dataDir, 'reminders', false);
  for (const path of [ASK, `${JOB}/file?f=a`, REM]) assert.match((await w.get(path)).body, /is turned off/);
  for (const path of [ASK, `${JOB}/gone`, REM]) assert.match((await w.send(path)).body, /is turned off/);
  assert.equal(existsSync(w.listFile), false);
});

test('a check-in: its own page, a whole-day file, and back to Follow-ups', async (t) => {
  const w = await world(t);
  const address = '/career/applications/14/calendar?what=checkin&from=list';
  const page = (await w.get(address)).body;
  assert.match(page, /Check in with Sample Ltd/);
  assert.match(page, /href="\/career\/follow-ups#checkin-14"/);
  const done = await w.save(address);
  assert.equal(done.status, 303, done.body);
  assert.match(done.to, /&from=list&f=/);
  const file = await w.get(done.to.replace('/saved?', '/file?'));
  assert.match(file.body, /DTSTART;VALUE=DATE:20270104/);
  assert.match(file.headers['content-disposition'], /check-in-sample-ltd-2027-01-04\.ics/);
});

test('the check-in dates cannot be read: not available, not "not there"', async (t) => {
  const w = await world(t, { reads: async () => ({ ok: false, message: 'x' }) });
  const r = await w.get('/career/applications/14/calendar?what=checkin');
  assert.equal(r.status, 200);
  assert.match(r.body, /Follow-up dates are not available right now\./);
  assert.doesNotMatch(r.body, /not there any more/);
});

test('a reminder, its note left out; an interview reminder opens the interview', async (t) => {
  const w = await world(t);
  const page = (await w.get(REM)).body;
  assert.match(page, /Renew the passport/);
  assert.match(page, /href="\/reminders#rem-renew-the-passport"/);
  assert.doesNotMatch(page, /detail-page|secret note/);
  const done = await w.save(REM);
  assert.match(done.to, /^\/reminders\/renew-the-passport\/calendar\/saved\?f=[0-9a-f]{32}$/);
  const saved = await w.get(done.to);
  assert.doesNotMatch(saved.body, /detail-page/);
  const file = await w.get(refreshOf(saved.body));
  assert.match(file.body, /SUMMARY:Renew the passport/);
  assert.doesNotMatch(file.body, /secret note/);
  assert.equal(file.headers['content-disposition'], 'attachment; filename="reminder-2027-01-05.ics"');

  const theirs = await w.get('/reminders/talk/calendar');
  assert.equal(theirs.status, 303);
  assert.equal(theirs.headers.location, `${ASK}&from=reminders&rem=talk`);
});

test('an interview reminder comes back to its own row, also from the saved page', async (t) => {
  const id = `talk-with-${'x'.repeat(28)}-2`; // as long as the book makes an id, with hyphens
  const w = await world(t, { files: { 'reminders.md': reminders.replace('| talk |', `| ${id} |`) } });
  const address = (await w.get(`/reminders/${id}/calendar`)).headers.location;
  assert.equal(address, `${ASK}&from=reminders&rem=${id}`);
  const row = new RegExp(`class="back" href="/reminders#rem-${id}"`);
  const check = (await w.get(address)).body;
  assert.match(check, row);
  assert.match(check, new RegExp(`href="/reminders#rem-${id}">Cancel<`));

  const done = await w.save(address);
  assert.equal(done.status, 303, done.body);
  const saved = (await w.get(done.to)).body;
  assert.match(saved, row);
  assert.equal((await w.get(refreshOf(saved))).status, 200, 'the page still loads the file by itself');
  assert.equal((await w.get(`${JOB}/file?what=interview&on=${ON}&from=reminders&rem=${id}&f=${'0'.repeat(32)}`)).headers.location, address);

  for (const bad of ['Bad', '../x', 'a"b', '-a', 'x'.repeat(72)]) {
    const page = (await w.get(`${ASK}&from=reminders&rem=${encodeURIComponent(bad)}`)).body;
    assert.match(page, /class="back" href="\/reminders"/, bad);
  }
  assert.doesNotMatch((await w.get(`${ASK}&rem=${id}`)).body, /#rem-/, 'only when the person came from Reminders');
});

test('dates that cannot be added: gone is 404, the others say why', async (t) => {
  const w = await world(t);
  for (const path of [`${JOB}?what=interview&on=000000000000`, JOB, '/career/applications/99/calendar?what=checkin', '/reminders/nothing/calendar']) {
    const r = await w.get(path);
    assert.equal(r.status, 404, path);
    assert.match(r.body, /This date is not there any more\. Nothing was saved\./);
  }
  const late = await w.send('/reminders/late/calendar', { fields: { seen: 'x' } });
  assert.match(late.body, /This date has passed, so there is nothing to add\./);
  assert.equal(existsSync(w.listFile), false);
});

test('/reminders/done/calendar still marks the reminder "calendar" as done', async (t) => {
  const w = await world(t);
  const r = await w.send('/reminders/done/calendar');
  assert.equal(r.status, 303);
  assert.match(r.to, /^\/reminders\?said=/);
  assert.match(readFileSync(join(w.temp.dataDir, 'reminders.md'), 'utf8').split('## Done')[1], /\| Calendar \|/);
});

test('a broken list: the page says so, the file is still made, the list is not touched', async (t) => {
  const w = await world(t, { files: { 'ui-state/calendar.json': 'not json' } });
  assert.match((await w.get(ASK)).body, /cannot read its list of calendar files/);
  const done = await w.save(ASK);
  assert.match((await w.get(done.to)).body, /could not note that you made this file/);
  assert.equal((await w.get(done.to.replace('/saved?', '/file?'))).status, 200);
  const gone = await w.send(`${JOB}/gone?what=interview&on=${ON}`);
  assert.match(gone.body, /Ownbuddy could not read <span class="private">calendar\.json<\/span>/);
  assert.equal(readFileSync(w.listFile, 'utf8'), 'not json');
});

const saved = (date, time = '14:00') => ({ on: TODAY, seq: 1, stamp: '20261226T100000Z', print: 'x', date, time, round: '', place: '', minutes: time ? 60 : null, private: false });
const record = (key, over = {}) => ({ uid: key, kind: 'interview', num: 12, company: 'Example Co', key, place: LINK, saved: saved('2026-12-30'), ...over });
const listOf = (...events) => ({ 'ui-state/calendar.json': JSON.stringify({ version: 1, events }) });
const REMOVED = note('2026-12-30');
const CHECK = record('cycle 0', { kind: 'checkin', saved: saved('2027-01-04', '') });

test('"I have deleted it": a removed interview goes, a booked one keeps its place, the rest stay', async (t) => {
  const w = await world(t, { files: listOf(record(REMOVED), record(BOOKED), CHECK) });
  const removed = await w.send(`${JOB}/gone?what=interview&on=${onOf(REMOVED)}`);
  assert.equal(removed.status, 303, removed.body);
  assert.equal(removed.to, '/career/applications/12#interview-date');
  assert.deepEqual(w.events().map((r) => r.key), [BOOKED, 'cycle 0']);
  await w.send(`${JOB}/gone?what=interview&on=${ON}`);
  assert.deepEqual([w.events()[0].saved, w.events()[0].place], [null, LINK]);
  for (const bad of ['', '&on=zzz', '&on=0123456789ab']) await w.send(`${JOB}/gone?what=checkin${bad}`);
  assert.deepEqual(w.events().map((r) => r.key), [BOOKED, 'cycle 0'], 'only a code that fits removes anything');
  const checkin = await w.send(`${JOB}/gone?what=checkin&on=${onOf('cycle 0')}`);
  assert.equal(checkin.to, '/career/applications/12#messages');
  assert.deepEqual(w.events().map((r) => r.key), [BOOKED]);
});

test('"I have deleted them" clears everything only for a job that has ended', async (t) => {
  const open = await world(t, { files: listOf(record(REMOVED), CHECK) });
  await open.send(`${JOB}/gone`);
  assert.equal(open.events().length, 2);
  const closed = await world(t, { files: { ...listOf(record(REMOVED), record(BOOKED), CHECK), 'career/applications.md': tracker(BOOKED, 'Rejected') } });
  assert.equal((await closed.send(`${JOB}/gone`)).to, '/career/applications/12');
  assert.deepEqual(closed.events().map((r) => [r.key, r.saved]), [[BOOKED, null]]);
});

test('when the list cannot be written, the file still works', async (t) => {
  const w = await world(t);
  const folder = join(w.temp.dataDir, 'ui-state');
  chmodSync(folder, 0o500);
  try {
    const done = await w.save(ASK);
    assert.equal(done.status, 303);
    assert.match((await w.get(done.to)).body, /could not note that you made this file/);
    assert.equal((await w.get(done.to.replace('/saved?', '/file?'))).status, 200);
  } finally { chmodSync(folder, 0o700); }
  assert.equal(existsSync(w.listFile), false);
});

test('Hide private details leaves the two titles readable', () => {
  for (const title of ['Add to calendar', 'Now open the file']) assert.equal(hideHeadings(`<h1>${title}</h1>`), `<h1>${title}</h1>`);
  assert.match(hideHeadings('<h1>Example Co</h1>'), /class="private"/);
});

test('only a calendar file address is loaded by itself, and only reminder calendar pages lose the detail blur', () => {
  const page = (path, refresh) => layout({ title: 't', body: html`<h1>t</h1>`, path, refresh, today: TODAY }).__html;
  for (const bad of [`https:${'//'}evil.example/calendar/file?f=a`, '/career/applications/1/calendar/file', '/settings', '/reminders/a/calendar/file?f=a"><x']) {
    assert.doesNotMatch(page('/', bad), /http-equiv="refresh"/, bad);
  }
  assert.match(page('/', '/reminders/a/calendar/file?f=ab'), /http-equiv="refresh"/);
  assert.doesNotMatch(page('/reminders/a/calendar/saved'), /detail-page/);
  for (const path of ['/notes/calendar', '/reminders/calendar', '/notes/a/calendar']) assert.match(page(path), /detail-page/, path);
});

// The live app has no test clock and no test day. So that the hour of the run does not matter, the test picks the zone
// in which it is about noon now: 09:00 has passed and 23:00 has not, also when midnight is near somewhere else.
test('without a test clock: an interview that ended today is refused, a later one is offered', async (t) => {
  const zone = process.env.TZ;
  t.after(() => { process.env.TZ = zone; });
  const ahead = 12 - new Date().getUTCHours();
  process.env.TZ = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`; // the sign of these names is the other way round
  assert.ok([12, 13].includes(new Date().getHours()), process.env.TZ);
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [ended, later] = [note(day, '09:00', ''), note(day, '23:00', '')];
  const temp = makeTemp();
  writeFiles(temp.dataDir, {
    'career/applications.md': tracker(`${ended}; ${later}`),
    'reminders.md': reminders.replace('2027-01-05 | Renew', `${day} | Renew`),
  });
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: undefined, modules: null });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const at = (key) => `${JOB}?what=interview&on=${onOf(key)}`;

  assert.match((await get(app.port, at(ended))).body, /This date has passed, so there is nothing to add\./);
  assert.match((await send(app.port, at(ended), { fields: { seen: 'x' } })).body, /This date has passed/);
  assert.match((await get(app.port, at(later))).body, /class="card confirm cal-check"/);
  assert.match((await get(app.port, REM)).body, /No alert: 9:00 today has passed\./);
  const card = (await get(app.port, '/career/applications/12')).body;
  assert.match(card, /This date has passed\./);
  assert.ok(card.includes(`on=${onOf(later)}`));
  assert.ok(!card.includes(`on=${onOf(ended)}`));
});
