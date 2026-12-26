// The Reminders tab: the file model (writer, ids, grouping, repeat) and the pages and forms end to end. TODAY is 2026-12-09.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { startApp, makeTemp, writeFiles, get, TODAY } from './helpers.mjs';
import { parseBook, serialize, addTo, markDone, snooze, undo, edit, remove, groupBook, nextDate, openRows } from '../src/data/reminders-book.mjs';
import { readReminders } from '../src/data/reminders.mjs';

const OLD = `# Reminders

Kept as written.

## Open

| Due | What | Module | Source | Status | Note |
|---|---|---|---|---|---|
| 2026-12-05 | Overdue thing | letters | manual | open | |
| 2026-12-09 | Today thing | career | manual | open | call first |
| 2026-12-15 | Soon thing | people | manual | open | |
| 2027-03-01 | Far thing | expenses | manual | open | |
| next spring | Worded thing | other | manual | open | |

## Done

| Due | What | Module | Done on | Note |
|---|---|---|---|---|
| 2026-12-01 | Finished thing | career | 2026-12-02 | |
`;

test('book: old file reads, ids are stable, text outside the tables is kept, old reader still works after a write', () => {
  const b = parseBook(OLD);
  assert.equal(b.open.length, 5);
  assert.equal(b.open[0].id, '2026-12-05-overdue-thing');
  assert.equal(parseBook(OLD).open[1].id, b.open[1].id);
  assert.ok(b.open[4].badDate);
  addTo(b, TODAY, { what: 'New | one', due: '2026-12-10' });
  const out = serialize(b);
  assert.match(out, /Kept as written\./);
  assert.match(out, /\| Due \| What \| Module \| Source \| Status \| Note \| Id \| Repeat \| Link \|/);
  assert.match(out, /\| 2026-12-10 \| New one \| other \| manual \| open \|/);
  assert.match(out, /## History[\s\S]*- 2026-12-09 2026-12-10-new-one created/);
  const again = parseBook(out);
  assert.deepEqual(again.open.map((r) => r.id), [...b.open.map((r) => r.id)]);
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': out });
    assert.equal(readReminders(t.dataDir).open.length, 6);
  } finally { t.cleanup(); }
});

test('book: groups, done, snooze, undo, edit, delete', () => {
  const b = parseBook(OLD);
  const g = groupBook(openRows(b), TODAY);
  assert.deepEqual(Object.fromEntries(Object.entries(g).map(([k, v]) => [k, v.map((r) => r.what)])), {
    overdue: ['Overdue thing'], today: ['Today thing'], upcoming: ['Soon thing'], later: ['Far thing'], undated: ['Worded thing'],
  });
  markDone(b, TODAY, '2026-12-05-overdue-thing');
  assert.equal(b.done.at(-1).doneOn, TODAY);
  snooze(b, TODAY, '2026-12-09-today-thing', '2026-12-16');
  assert.equal(b.open.find((r) => r.what === 'Today thing').due, '2026-12-16');
  assert.throws(() => snooze(b, TODAY, '2026-12-09-today-thing', '2026-12-01'), /bad date/);
  undo(b, TODAY, '2026-12-05-overdue-thing');
  assert.ok(b.open.some((r) => r.what === 'Overdue thing'));
  edit(b, TODAY, '2026-12-15-soon-thing', { what: 'Soon thing, edited', due: '', repeat: 'yearly', module: 'people', note: 'n' });
  assert.equal(b.open.find((r) => r.id === '2026-12-15-soon-thing').repeat, 'yearly');
  remove(b, TODAY, '2027-03-01-far-thing');
  assert.ok(!b.open.some((r) => r.what === 'Far thing'));
  assert.throws(() => remove(b, TODAY, 'nope'), /not found/);
  assert.deepEqual(b.history.filter((h) => h.id === '2026-12-05-overdue-thing').map((h) => h.text), ['done', 'undone, open again']);
});

test('repeat: next date for each kind, done makes the next one, undo takes it back', () => {
  assert.equal(nextDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(nextDate('2028-02-29', 'yearly'), '2029-02-28');
  assert.equal(nextDate('2026-12-30', 'weekly'), '2027-01-06');
  assert.equal(nextDate('2026-12-31', 'daily'), '2027-01-01');
  assert.equal(nextDate('', 'daily'), null);
  const b = parseBook('');
  const id = addTo(b, TODAY, { what: 'Pay rent', due: '2026-12-01', repeat: 'monthly' });
  assert.match(markDone(b, TODAY, id), /next one is on 2027-01-01/);
  assert.deepEqual(b.open.map((r) => [r.due, r.repeat]), [['2027-01-01', 'monthly']]);
  undo(b, TODAY, id);
  assert.deepEqual(b.open.map((r) => r.due), ['2026-12-01']);
});

async function setup(files = { 'reminders.md': OLD }, opts = {}) {
  const t = makeTemp();
  writeFiles(t.dataDir, files);
  const TOKEN = 'a'.repeat(64);
  const app = await startApp({ csrfToken: TOKEN, dataDir: t.dataDir, rootDir: t.rootDir, ...opts });
  const post = (path, body = '') => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}${body ? `&${body}` : ''}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let b = ''; res.setEncoding('utf8'); res.on('data', (c) => (b += c)); res.on('end', () => ok({ status: res.statusCode, location: res.headers.location, body: b }));
    });
    req.on('error', fail); req.end(data);
  });
  const file = () => readFileSync(join(t.dataDir, 'reminders.md'), 'utf8');
  return { app, post, file, page: async (p) => (await get(app.port, p)).body, close: async () => { await app.close(); t.cleanup(); } };
}

test('pages: tiles, groups, chips, search, done view and detail', async () => {
  const s = await setup();
  try {
    const list = await s.page('/reminders');
    assert.match(list, /Overdue<\/span><span class="stat-value">1</);
    for (const h of ['Overdue (1)', 'Today (1)', 'Upcoming, next 14 days (1)', 'Later (1)', 'No date (1)']) assert.ok(list.includes(h), h);
    assert.match(list, /next spring \(date not readable\)/);
    assert.match(list, /action="\/reminders\/new"/);
    assert.match(list, /action="\/tasks\/ask"/);
    const jobs = await s.page('/reminders?tab=career');
    assert.ok(jobs.includes('Today thing') && !jobs.includes('Soon thing'));
    const found = await s.page('/reminders?q=soon');
    assert.ok(found.includes('Soon thing') && !found.includes('Far thing'));
    const done = await s.page('/reminders?show=done');
    assert.match(done, /Finished thing[\s\S]*action="\/reminders\/undo\/2026-12-01-finished-thing"/);
    const one = await s.page('/reminders/2026-12-09-today-thing');
    assert.match(one, /Today thing[\s\S]*History[\s\S]*Edit/);
    assert.equal((await get(s.app.port, '/reminders/nope')).status, 404);
  } finally { await s.close(); }
});

test('forms: add, done, snooze, undo, edit, delete write the file and come back', async () => {
  const s = await setup();
  try {
    let r = await s.post('/reminders/new', 'what=Renew+passport&due=2026-12-20&repeat=yearly&module=letters&back=%2Freminders');
    assert.equal(r.status, 303);
    assert.equal(r.location, '/reminders?said=Added.');
    assert.match(s.file(), /\| 2026-12-20 \| Renew passport \| letters \| manual \| open \|  \| 2026-12-20-renew-passport \| yearly \|/);
    assert.match(await s.page(r.location), /notice-success[^>]*>Added\./);
    r = await s.post('/reminders/done/2026-12-20-renew-passport', 'back=%2Freminders');
    assert.equal(r.location, `/reminders?said=${encodeURIComponent('Done. The next one is on 2027-12-20.')}`);
    assert.match(s.file(), /\| 2027-12-20 \| Renew passport \|/);
    r = await s.post('/reminders/snooze/2026-12-15-soon-thing', 'when=week');
    assert.match(s.file(), /\| 2026-12-22 \| Soon thing \|/);
    r = await s.post('/reminders/snooze/2026-12-15-soon-thing', 'when=tomorrow&date=2026-12-24');
    assert.match(s.file(), /\| 2026-12-24 \| Soon thing \|/);
    r = await s.post('/reminders/undo/2026-12-01-finished-thing', '');
    assert.equal(r.location, '/reminders?show=done&said=Open%20again.');
    r = await s.post('/reminders/edit/2026-12-09-today-thing', 'what=Today+thing+changed&due=2026-12-11&repeat=none&module=career&note=x');
    assert.equal(r.location, '/reminders/2026-12-09-today-thing?said=Saved.');
    assert.match(s.file(), /\| 2026-12-11 \| Today thing changed \| career \|/);
    assert.match(await s.page('/reminders/2026-12-09-today-thing/delete'), /Yes, delete it/);
    r = await s.post('/reminders/delete/2026-12-09-today-thing', 'cancel=1');
    assert.equal(r.location, '/reminders/2026-12-09-today-thing');
    r = await s.post('/reminders/delete/2026-12-09-today-thing', '');
    assert.ok(!s.file().includes('Today thing changed |'));
    assert.equal((await s.post('/reminders/new', 'what=&due=2026-12-20')).status, 400);
    assert.equal((await s.post('/reminders/new', 'what=x&due=31.12.2026')).status, 400);
    assert.equal((await s.post('/reminders/done/nope', '')).status, 404);
    assert.equal((await s.post('/reminders/new', 'what=x&back=https%3A%2F%2Fevil.example')).location, '/reminders?said=Added.');
  } finally { await s.close(); }
});

test('forms: a missing file is created on the first add; empty list shows the friendly line; module off is gated', async () => {
  const s = await setup({});
  try {
    assert.match(await s.page('/reminders'), /No reminders file yet/);
    await s.post('/reminders/new', 'what=First+one');
    assert.match(s.file(), /# Reminders[\s\S]*\| {2}\| First one \| other \| manual \| open \|/);
  } finally { await s.close(); }
  const e = await setup({ 'reminders.md': '# Reminders\n\n## Open\n\n## Done\n' });
  try { assert.match(await e.page('/reminders'), /No reminders yet\. Nothing to remember/); } finally { await e.close(); }
  const off = await setup({ 'reminders.md': OLD }, { modules: { career: true } });
  try {
    await off.post('/reminders/new', 'what=x');
    assert.ok(!off.file().includes('| x |'));
  } finally { await off.close(); }
});

test('the same reminder twice is refused with the reason, and a passed date is said aloud', async () => {
  const s = await setup();
  try {
    assert.equal((await s.post('/reminders/new', 'what=Pay+rent&due=2026-12-20')).status, 303);
    const again = await s.post('/reminders/new', 'what=pay++RENT&due=2026-12-20');
    assert.equal(again.status, 409);
    assert.match(again.body, /already have this reminder/);
    assert.equal(s.file().match(/pay rent/gi).length, s.file().match(/Pay rent/g).length);
    assert.equal((await s.post('/reminders/new', 'what=Pay+rent&due=2026-12-21')).status, 303);
    const old = await s.post('/reminders/new', 'what=Old+bill&due=2026-01-05');
    assert.match(await s.page(old.location), /This date has passed, so it shows as overdue/);
    assert.match(await s.page('/reminders'), />Edit</);
  } finally { await s.close(); }
});

test('Done on the reminder of a bill says where to mark the bill paid', async () => {
  const s = await setup();
  try {
    const bill = 'name=Rent&amount=900&currency=EUR&every=month&next=2027-01-31';
    assert.equal((await s.post('/expenses/bills/new', bill)).status, 303);
    const again = await s.post('/expenses/bills/new', bill);
    assert.equal(again.status, 400);
    assert.match(again.body, /in your list already/);
    const id = /\/reminders\/done\/([a-z0-9-]*bill-rent)"/.exec(await s.page('/reminders'))[1];
    const r = await s.post(`/reminders/done/${id}`);
    assert.match(await s.page(r.location), /press Mark paid under Expenses, Bills/);
  } finally { await s.close(); }
});

const twins = (due, repeat = 'daily') => {
  const b = parseBook('');
  const add = (day) => addTo(b, '2026-12-05', { what: 'Take the medicine', due: day, repeat });
  return { b, ids: due.map(add) };
};
const open = (b) => b.open.map((r) => [r.id, r.due]);
const nextIds = (b, id) => b.history.filter((h) => h.id === id).map((h) => /\((\S+)\)$/.exec(h.text)?.[1]).filter(Boolean);

test('undo takes away its own next one, not one of another reminder with the same words', () => {
  const { b, ids: [a, c] } = twins(['2026-12-05', '2026-12-05']);
  markDone(b, '2026-12-05', a);
  markDone(b, '2026-12-05', c);
  const [nextA] = nextIds(b, a);
  undo(b, '2026-12-05', c);
  assert.deepEqual(open(b), [[nextA, '2026-12-06'], [c, '2026-12-05']]);
});

test('undo leaves the others alone when its own next one is gone or was changed', () => {
  for (const change of [(b, id) => remove(b, '2026-12-05', id), (b, id) => snooze(b, '2026-12-05', id, '2026-12-09')]) {
    const { b, ids: [a, c] } = twins(['2026-12-05', '2026-12-05']);
    markDone(b, '2026-12-05', c);
    change(b, nextIds(b, c)[0]);
    markDone(b, '2026-12-05', a);
    const kept = open(b);
    undo(b, '2026-12-05', c);
    assert.deepEqual(open(b), [...kept, [c, '2026-12-05']]);
  }
});

test('undo of a reminder with no line about its next one still finds it by words and date', () => {
  const b = parseBook('## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n| 2026-12-06 | Water | other | manual | open |  | n | daily |\n\n## Done\n\n| Due | What | Module | Done on | Note | Id | Repeat |\n|---|---|---|---|---|---|---|\n| 2026-12-05 | Water | other | 2026-12-05 |  | w | daily |\n');
  undo(b, '2026-12-05', 'w');
  assert.deepEqual(open(b), [['w', '2026-12-05']]);
});

test('the day of a month-end reminder is not taken from another reminder with the same words', () => {
  const { b, ids: [on31, on30] } = twins(['2026-12-31', '2027-04-30'], 'monthly');
  markDone(b, '2026-12-05', on31);
  markDone(b, '2026-12-05', on30);
  assert.equal(b.open.find((r) => r.id === nextIds(b, on30)[0]).due, '2027-05-30');
});
