// Type in an interview date: the job page form, the confirm page, the tracker note, Reminders and the alert script.
// The real set-status script runs on a made-up data folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync, cpSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TOKEN = 'a'.repeat(64);
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function post(port, path, fields) {
  return new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `http://localhost:${port}`, Host: `localhost:${port}`, Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
}

test('an interview date is added, changed and removed, and follows everywhere', async () => {
  const t = makeTemp();
  cpSync(JOBS, join(t.rootDir, 'job-search'), { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p) }); // only temp programs run under tests
  symlinkSync(join(JOBS, 'node_modules'), join(t.rootDir, 'job-search', 'node_modules'));
  writeFiles(t.dataDir, {
    'ui-state/settings.json': '{"alerts":{"on":false}}',
    'career/data/applications.md': `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | ${day(-3)} | Examplia | Developer | 4.2/5 | Applied | ❌ | | hello |\n`,
  });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, today: day(0), claudeFind: { claudePath: join(t.dataDir, 'no-claude') } });
  const tracker = () => readFileSync(join(t.dataDir, 'career', 'data', 'applications.md'), 'utf8');
  const reminders = () => { try { return readFileSync(join(t.dataDir, 'reminders.md'), 'utf8').split('## History')[0]; } catch { return ''; } };
  const confirm = async (action, fields) => {
    const made = await post(app.port, `/career/do/${action}`, { n: '1', back: '/career/applications/1', ...fields });
    assert.equal(made.status, 303, made.body);
    const page = await get(app.port, made.to);
    assert.match(page.body, /Yes, do it/);
    const done = await post(app.port, made.to, {});
    assert.equal(done.status, 303, done.body);
    const result = (await get(app.port, done.to)).body;
    if (process.env.SHOW) console.log(result.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 900));
    return { page: page.body, result };
  };
  const script = () => spawnSync(process.execPath, [join(JOBS, 'local-jobs', 'interview-reminder.mjs'), '--list'], { encoding: 'utf8', env: { PATH: process.env.PATH, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '', OWNBUDDY_ALERTS: '0', OWNBUDDY_DATA_DIR: t.dataDir, JOB_SEARCH_DATA_DIR: join(t.dataDir, 'career') } }).stdout;
  try {
    assert.match((await get(app.port, '/career/applications/1')).body, /Add an interview date/);
    const bad = await post(app.port, '/career/do/interview-date', { n: '1', date: day(2), time: '25:99' });
    assert.notEqual(bad.status, 303);

    const past = await post(app.port, '/career/do/interview-date', { n: '1', date: day(-20) });
    assert.match((await get(app.port, past.to)).body, /is in the past\. Check the date\./);
    const added = await confirm('interview-date', { date: day(2), time: '14:00', round: 'Second; |round|' });
    assert.match(added.page, /The status changes from Applied to Interview/);
    assert.ok(tracker().includes(`| Interview | ❌ | | hello; interview booked ${day(2)} 14:00 (round: Second round) |`), tracker());
    assert.equal(reminders().split('Interview with Examplia').length - 1, 1);
    assert.match((await get(app.port, '/career/applications/1')).body, /Second round/);
    assert.match((await get(app.port, '/career')).body, new RegExp(`${day(2)}[\\s\\S]{0,400}14:00 · Second round`));
    assert.match((await get(app.port, '/')).body, /[Ii]nterview/);
    assert.match(script(), new RegExp(`${day(2)} 14:00 {2}#1 Examplia`));

    const old = `interview booked ${day(2)} 14:00 (round: Second round)`;
    await confirm('interview-date', { old, date: day(3), time: '', round: '' });
    assert.ok(tracker().includes(`hello; interview booked ${day(3)} |`), tracker());
    assert.equal(reminders().split('Interview with Examplia').length - 1, 1);
    assert.ok(reminders().includes(`| ${day(3)} | Interview with Examplia |`), reminders());

    await confirm('interview-remove', { old: `interview booked ${day(3)}` });
    assert.doesNotMatch(tracker(), /interview booked/);
    assert.doesNotMatch(reminders(), /Interview with Examplia/);
    assert.match(script(), /No interviews booked/);

    const status = await confirm('status', { status: 'Offer' });
    assert.doesNotMatch(status.result, /Add the interview date/);
    const back = await confirm('status', { status: 'Interview' });
    assert.match(back.result, /href="\/career\/applications\/1#interview-date">Add the interview date/);
  } finally { await app.close(); }
});

// ---- the meeting link or place, kept outside the tracker, and the delete question ----
const LINK = `https:${'//'}meet.example.com/j/123?pwd=made-up-code`;
const HALL = 'Example Street 1, second floor';

async function setUp(extra = {}, look = 'classic') {
  const t = makeTemp();
  cpSync(JOBS, join(t.rootDir, 'job-search'), { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p) });
  symlinkSync(join(JOBS, 'node_modules'), join(t.rootDir, 'job-search', 'node_modules'));
  writeFiles(t.dataDir, {
    'ui-state/settings.json': '{"alerts":{"on":false}}',
    'career/data/applications.md': `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | ${day(-3)} | Examplia | Developer | 4.2/5 | Applied | ❌ | | hello |\n`,
    ...extra,
  });
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, today: day(0), look, claudeFind: { claudePath: join(t.dataDir, 'no-claude') } });
  const file = (...parts) => { const p = join(t.dataDir, ...parts); return existsSync(p) ? readFileSync(p, 'utf8') : null; };
  const ask = (action, fields) => post(app.port, `/career/do/${action}`, { n: '1', back: '/career/applications/1', ...fields });
  const confirm = async (action, fields) => {
    const made = await ask(action, fields);
    assert.equal(made.status, 303, made.body);
    const page = (await get(app.port, made.to)).body;
    const done = await post(app.port, made.to, {});
    assert.equal(done.status, 303, done.body);
    return { page, to: done.to };
  };
  return {
    t, app, ask, confirm,
    tracker: () => file('career', 'data', 'applications.md'),
    reminders: () => file('reminders.md'),
    log: () => file('ui-state', 'action-log.jsonl') ?? '',
    list: () => file('ui-state', 'calendar.json'),
    events: () => JSON.parse(file('ui-state', 'calendar.json')).events,
  };
}
const noteFor = (n, time) => `interview booked ${day(n)}${time ? ` ${time}` : ''}`;
const savedFile = (n, time) => ({ on: day(0), seq: 1, stamp: '20260101T000000Z', print: 'x', date: day(n), time, round: '', place: '', minutes: time ? 60 : null, private: false });
const listOf = (...events) => JSON.stringify({ version: 1, events });
const record = (over) => ({ uid: 'made-up-uid', kind: 'interview', num: 1, company: 'Examplia', key: noteFor(2, '14:00'), place: '', saved: null, ...over });

test('the meeting link is kept beside the tracker, follows the date and never reaches a log', async () => {
  const s = await setUp();
  try {
    const added = await s.confirm('interview-date', { date: day(2), time: '14:00', where: `  ${LINK}  ` });
    assert.match(added.page, /Meeting link or place: https:[^<]*pwd=made-up-code/);
    const [first] = s.events();
    assert.equal(first.key, noteFor(2, '14:00'));
    assert.equal(first.place, LINK);
    assert.equal(first.saved, null);
    assert.match((await get(s.app.port, '/career/applications/1')).body, /name="where" maxlength="300" value="https:[^"]*made-up-code"/);

    await s.confirm('interview-date', { old: noteFor(2, '14:00'), date: day(3), time: '15:00', where: LINK });
    assert.deepEqual([s.events().length, s.events()[0].uid, s.events()[0].key], [1, first.uid, noteFor(3, '15:00')]);

    // A page opened before this field existed sends no "where": the place stays.
    await s.confirm('interview-date', { old: noteFor(3, '15:00'), date: day(4), time: '15:00' });
    assert.equal(s.events()[0].place, LINK);

    const before = [s.tracker(), s.reminders()];
    const moved = await s.confirm('interview-date', { old: noteFor(4, '15:00'), date: day(4), time: '15:00', where: HALL });
    assert.match(moved.page, /Change the meeting link or place/);
    assert.match(moved.page, new RegExp(`Meeting link or place: ${HALL}`));
    assert.doesNotMatch(moved.page, /status changes/);
    assert.equal(moved.to, '/career/applications/1#interview-date');
    assert.deepEqual([s.tracker(), s.reminders()], before);
    assert.deepEqual([s.events()[0].uid, s.events()[0].place], [first.uid, HALL]);

    assert.equal((await s.ask('interview-date', { old: noteFor(4, '15:00'), date: day(4), time: '15:00', where: HALL })).status, 400);

    const cleared = await s.confirm('interview-date', { old: noteFor(4, '15:00'), date: day(4), time: '15:00', where: '' });
    assert.match(cleared.page, /Remove the meeting link or place/);
    assert.doesNotMatch(cleared.page, /Meeting link or place:/);
    assert.equal(s.events()[0].place, '');
    assert.deepEqual([s.tracker(), s.reminders()], before);

    await s.confirm('interview-remove', { old: noteFor(4, '15:00') });
    assert.deepEqual(s.events(), []); // no file was ever made from it

    for (const text of [s.log(), s.tracker(), s.reminders()]) assert.doesNotMatch(text, /made-up-code|meet\.example|Example Street/);
    assert.match(s.log(), /interview-date/);
  } finally { await s.app.close(); }
});

test('a removed interview that a calendar file was made from keeps its record', async () => {
  const s = await setUp();
  try {
    await s.confirm('interview-date', { date: day(2), time: '14:00' });
    writeFiles(s.t.dataDir, { 'ui-state/calendar.json': listOf(record({ place: HALL, saved: savedFile(2, '14:00') })) });
    await s.confirm('interview-remove', { old: noteFor(2, '14:00') });
    assert.deepEqual(s.events().map((r) => [r.uid, r.saved.date]), [['made-up-uid', day(2)]]);
  } finally { await s.app.close(); }
});

test('without a meeting link or place no calendar list is made', async () => {
  const s = await setUp();
  try {
    const added = await s.confirm('interview-date', { date: day(2), time: '14:00', where: '' });
    assert.doesNotMatch(added.page, /Meeting link or place/);
    await s.confirm('interview-date', { old: noteFor(2, '14:00'), date: day(3), time: '', where: '' });
    await s.confirm('interview-remove', { old: noteFor(3, '') });
    assert.equal(s.list(), null);
  } finally { await s.app.close(); }
});

test('a bad link or a place that is too long saves nothing', async () => {
  const s = await setUp();
  try {
    const before = s.tracker();
    for (const [where, words] of [['www.example.com/made-up-code', /does not start with/], ['x'.repeat(301), /too long/]]) {
      const no = await s.ask('interview-date', { date: day(2), where });
      assert.equal(no.status, 400);
      assert.match(no.body, words);
      assert.doesNotMatch(no.body, /made-up-code|xxxxxxxxxx/);
    }
    assert.deepEqual([s.tracker(), s.list(), s.reminders()], [before, null, null]);
  } finally { await s.app.close(); }
});

test('a broken calendar list refuses a typed place and is never written over', async () => {
  const s = await setUp({ 'ui-state/calendar.json': 'not json' });
  try {
    const before = s.tracker();
    const no = await s.ask('interview-date', { date: day(2), where: HALL });
    assert.equal(no.status, 400);
    assert.match(no.body, /could not read calendar\.json\. Nothing was changed\./);
    assert.equal(s.tracker(), before);
    await s.confirm('interview-date', { date: day(2), time: '14:00', where: '' });
    await s.confirm('interview-remove', { old: noteFor(2, '14:00') });
    assert.equal(s.list(), 'not json');
  } finally { await s.app.close(); }
});

test('the delete question names the calendar entries that are still ahead', async () => {
  const check = { uid: 'made-up-2', kind: 'checkin', key: 'cycle 0', saved: savedFile(5, '') };
  const s = await setUp({ 'ui-state/calendar.json': listOf(record(check), record({ saved: savedFile(2, '14:00') }),
    record({ uid: 'old', key: noteFor(-4), saved: savedFile(-4, '') }), record({ uid: 'other', company: 'Other Co', saved: savedFile(6, '') })) });
  try {
    const page = async () => (await get(s.app.port, (await s.ask('delete', { n: '1' })).to)).body;
    const d = '\\d{1,2} [A-Z][a-z]+(?: \\d{4})?';
    assert.match(await page(), new RegExp(`Your calendar may still have: interview, ${d}, 14:00; follow-up, ${d}\\. Delete them there by hand\\.`));
    writeFiles(s.t.dataDir, { 'ui-state/calendar.json': listOf(record(check)) });
    assert.match(await page(), new RegExp(`may still have: follow-up, ${d}\\. Delete it there by hand\\.`));
    writeFiles(s.t.dataDir, { 'ui-state/calendar.json': listOf(record({ saved: savedFile(-4, '') })) });
    assert.doesNotMatch(await page(), /Your calendar/);
  } finally { await s.app.close(); }
});

test('the delete question says check-in in the new look', async () => {
  const check = { uid: 'made-up-2', kind: 'checkin', key: 'cycle 0', saved: savedFile(5, '') };
  const s = await setUp({ 'ui-state/calendar.json': listOf(record(check)) }, 'route');
  try {
    const body = (await get(s.app.port, (await s.ask('delete', { n: '1' })).to)).body;
    assert.match(body, /may still have: check-in, \d{1,2} [A-Z][a-z]+(?: \d{4})?\. Delete it there by hand\./);
    assert.doesNotMatch(body, /follow-up, /);
  } finally { await s.app.close(); }
});
