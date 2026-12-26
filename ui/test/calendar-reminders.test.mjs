// The "Add to calendar" link of reminder rows and of one reminder's page, and what Done and Delete say about a
// calendar file, in both looks. All data is made up, in temporary folders.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { onOf } from '../src/data/calendar-events.mjs';
import { change, remove, addTo, parseBook } from '../src/data/reminders-book.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';

const TODAY = '2026-12-26';
const LOOKS = ['classic', 'route'];
const TOKEN = 'a'.repeat(64);
const GONE = 'Your calendar may still have it. Delete it there by hand.';
const BOOKED = 'interview booked 2026-12-29 14:00';
const OVER = 'interview booked 2026-12-30 10:00';

const line = ([due, what, id, more = {}]) => `| ${due} | ${what} | other | ${more.source ?? 'manual'} | open |  | ${id} | ${more.repeat ?? ''} |  |`;
const book = (rows) => `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat | Link |\n|---|---|---|---|---|---|---|---|---|\n${rows.map(line).join('\n')}\n`;
const ROWS = [
  ['2027-01-05', 'Renew the passport', 'fresh'],
  ['2027-01-08', 'Send the form', 'added'],
  ['2027-01-15', 'Pay the invoice', 'moved', { repeat: 'monthly' }],
  ['2026-12-20', 'Old thing', 'overdue'],
  ['', 'Some day', 'undated'],
  ['next spring', 'Worded', 'worded'],
  ['2026-12-29', 'Interview: Example Co', 'talk', { source: 'interview:1:2026-12-29 14:00' }],
  ['2026-12-30', 'Interview: Ended Ltd', 'ended-talk', { source: 'interview:2:2026-12-30 10:00' }],
  ['2027-01-20', 'An id that is a command', 'done'],
];
const record = (key, date, more = {}) => ({ uid: `u-${key}`, kind: 'reminder', num: null, company: null, key, place: '',
  saved: { on: '2026-12-24', seq: 1, stamp: '20261224T100000Z', print: 'p', date, time: '', round: '', place: '', minutes: null, private: false }, ...more });
const EVENTS = [record('added', '2027-01-08'), record('moved', '2027-01-10')];
const TRACKER = `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n| 1 | 2026-12-01 | Example Co | Baker | 4.2/5 | Interview | ❌ | | ${BOOKED} |\n| 2 | 2026-12-01 | Ended Ltd | Cook | 4.2/5 | Rejected | ❌ | | ${OVER} |\n`;

async function world(t, look, { rows = ROWS, events = EVENTS } = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'reminders.md': book(rows), 'career/data/applications.md': TRACKER, 'ui-state/calendar.json': JSON.stringify({ version: 1, events }) });
  for (const key of MODULE_KEYS) setModule(temp.dataDir, key, true); // the calendar reads the saved choice
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: TODAY, look, modules: null });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const page = async (path) => { const r = await get(app.port, path); return r.body.replace(/[\uFDD0\uFDD1]/g, ''); };
  const post = (path, fields = {}) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&back=/reminders&${new URLSearchParams(fields)}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => { res.resume(); res.on('end', () => ok(res.headers.location)); });
    req.on('error', fail); req.end(data);
  });
  const listFile = join(temp.dataDir, 'ui-state', 'calendar.json');
  const keys = () => JSON.parse(readFileSync(listFile, 'utf8')).events.map((e) => e.key);
  const saveList = (list) => writeFileSync(listFile, JSON.stringify({ version: 1, events: list }));
  const ids = () => parseBook(readFileSync(join(temp.dataDir, 'reminders.md'), 'utf8')).open.map((r) => r.id);
  return { page, post, open: (path) => get(app.port, path), keys, saveList, ids, dataDir: temp.dataDir };
}

const textOf = (markup) => markup.replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, '').replace(/<(form|select)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const due = (body, what) => new RegExp(`<tr><td data-label="Due">((?:(?!</tr>)[\\s\\S])*?)</td><td data-label="What">(?:(?!</td>)[\\s\\S])*?${what}`).exec(body)[1];
const href = (id) => `/reminders/${id}/calendar`;
const saidOf = (location) => new URL(location, 'http://x').searchParams.get('said');

for (const look of LOOKS) {
  test(`${look}: rows can add, say added or moved; overdue, undated and unreadable have nothing`, async (t) => {
    const { page } = await world(t, look);
    const body = await page('/reminders');
    assert.ok(due(body, 'Renew').includes(`<div class="cal-due" id="rem-fresh"><span>2027-01-05</span><a class="rf-link" href="${href('fresh')}">Add to calendar<span class="visually-hidden">: Renew the passport, 5 January 2027</span></a></div>`), due(body, 'Renew'));
    assert.match(textOf(due(body, 'Send the form')), /2027-01-08 Added 24 December Save it again/);
    assert.match(textOf(due(body, 'Pay the invoice')), /Calendar may have the old date Get the updated file/);
    for (const [what, words] of [['Old thing', '2026-12-20'], ['Some day', 'No date'], ['Worded', 'next spring (date not readable)'], ['An id that is a command', '2027-01-20']]) assert.equal(due(body, what), words);
    assert.ok(due(body, 'Interview: Example Co').includes(`href="${href('talk')}"`));
    assert.equal(due(body, 'Interview: Ended Ltd'), '2026-12-30', 'an ended job gets no link');
  });

  test(`${look}: an interview's reminder opens the interview and shows its state`, async (t) => {
    const saved = { uid: 'u-i', kind: 'interview', num: 1, company: 'Example Co', key: BOOKED, place: '', saved: { ...record('x', '2026-12-29').saved, time: '14:00', minutes: 60 } };
    const { page, open } = await world(t, look, { events: [saved] });
    assert.match(textOf(due(await page('/reminders'), 'Interview: Example Co')), /Added 24 December Save it again/);
    const go = await open(href('talk'));
    assert.equal(go.status, 303);
    assert.equal(go.headers.location, `/career/applications/1/calendar?what=interview&on=${onOf(BOOKED)}&from=reminders&rem=talk`);
    assert.equal(saidOf(await (await world(t, look, { events: [saved] })).post('/reminders/done/talk')), 'Done.', 'the interview still stands');
  });

  test(`${look}: one reminder's page has the button under Done, Snooze and Edit`, async (t) => {
    const { page } = await world(t, look);
    const fresh = await page('/reminders/fresh');
    assert.ok(fresh.includes(`>Edit</a></div><p class="cal-line"><a class="btn btn-secondary" href="${href('fresh')}">Add to calendar<span class="visually-hidden">: Renew the passport, 5 January 2027</span></a></p>`), 'button');
    assert.match(textOf(await page('/reminders/added')), /Added to a calendar file on 24 December\. Save it again/);
    assert.match(textOf(await page('/reminders/moved')), /Calendar may have the old date Get the updated file/);
    assert.doesNotMatch(await page('/reminders/overdue'), /\/calendar"|cal-line/);
  });

  test(`${look}: done and delete say what a calendar may still have`, async (t) => {
    const { page, post } = await world(t, look);
    assert.ok(textOf(await page('/reminders/added/delete')).includes(GONE));
    assert.ok(!(await page('/reminders/fresh/delete')).includes(GONE));
    assert.equal(saidOf(await post('/reminders/done/fresh')), 'Done.');
    const done = await post('/reminders/done/added');
    assert.equal(saidOf(done), `Done. ${GONE}`);
    assert.ok(textOf(await page(done)).includes(`Done. ${GONE}`), 'SAID lets it through');
    const repeating = await post('/reminders/done/moved');
    assert.equal(saidOf(repeating), `Done. ${GONE} The next one is on 2027-02-15.`);
    assert.ok(textOf(await page(repeating)).includes(GONE));
    // the next one is a new event
    assert.doesNotMatch(await page('/reminders'), /Get the updated file/);
    // Undo: the same event again
    await post('/reminders/undo/added');
    assert.match(textOf(due(await page('/reminders'), 'Send the form')), /Added 24 December Save it again/);
  });

  test(`${look}: a passed saved date is said no more`, async (t) => {
    const { page, post } = await world(t, look, { events: [record('added', '2026-12-01')] });
    assert.ok(!(await page('/reminders/added/delete')).includes(GONE));
    assert.equal(saidOf(await post('/reminders/done/added')), 'Done.');
  });
}

// Ids are a cut-off slug of date and text, so a later reminder can get the id of one that is gone.
const LONG = 'Ask the landlord about the heating bill'; // with the date, longer than the 40 characters of an id
const SAME_START = [[`${LONG} for March`, `${LONG} for April`], ['Позвонить маме', 'Купить хлеб']];
for (const [first, second] of SAME_START) {
  test(`delete then add with the same id: nothing is said to be added (${second})`, async (t) => {
    const { page, post, keys, saveList, ids } = await world(t, 'classic', { rows: [], events: [] });
    await post('/reminders/new', { what: first, due: '2027-01-08' });
    const [id] = ids();
    saveList([record(id, '2027-01-08')]);
    await post(`/reminders/delete/${id}`);
    assert.deepEqual(keys(), [], 'the record goes with the reminder');
    saveList([record(id, '2027-01-08')]); // left over from another way of removing it
    await post('/reminders/new', { what: second, due: '2027-01-08' });
    assert.deepEqual(ids(), [id], 'the same id again');
    assert.deepEqual(keys(), []);
    assert.doesNotMatch(await page('/reminders'), /Save it again|Get the updated file/);
  });

  test(`the one that stays keeps its id and its record (${second})`, async (t) => {
    const { page, post, keys, saveList, ids } = await world(t, 'classic', { rows: [], events: [] });
    await post('/reminders/new', { what: first, due: '2027-01-08' });
    await post('/reminders/new', { what: second, due: '2027-01-08' });
    const [a, b] = ids();
    saveList([record(a, '2027-01-08'), record(b, '2027-01-08')]);
    await post(`/reminders/delete/${a}`);
    assert.deepEqual(ids(), [b]);
    assert.deepEqual(keys(), [b]);
    assert.match(await page('/reminders'), /Save it again/);
  });
}

test('a new reminder forgets an old record of its id however it was made; snooze and edit keep it', async (t) => {
  const { post, keys, saveList, dataDir } = await world(t, 'classic', { rows: [['2027-01-08', 'Water the plants', '2027-01-08-water-the-plants']], events: [] });
  const id = '2027-01-08-water-the-plants';
  saveList([record(id, '2027-01-08')]);
  await post(`/reminders/snooze/${id}`, { date: '2027-01-12' });
  await post(`/reminders/edit/${id}`, { what: 'Water all plants', due: '2027-01-13' });
  assert.deepEqual(keys(), [id]);
  // Removed and made again in one change (a bill that did not change): the same reminder.
  change(dataDir, TODAY, (b) => { remove(b, TODAY, id); addTo(b, TODAY, { what: 'Water the plants', due: '2027-01-08' }); });
  assert.deepEqual(keys(), [id]);
  change(dataDir, TODAY, (b) => remove(b, TODAY, id));
  change(dataDir, TODAY, (b) => addTo(b, TODAY, { what: 'Water the plants', due: '2027-01-08' }));
  assert.deepEqual(keys(), []);
});

for (const look of LOOKS) {
  test(`${look}: Undo says when the next one it removes may be in a calendar`, async (t) => {
    const { page, post, saveList, ids } = await world(t, look);
    await post('/reminders/done/fresh');
    assert.equal(saidOf(await post('/reminders/undo/fresh')), 'Open again.');
    await post('/reminders/done/moved');
    const next = ids().find((id) => id.startsWith('2027-02-15'));
    saveList([record(next, '2027-02-15')]);
    const undone = await post('/reminders/undo/moved');
    const words = 'Open again. Your calendar may still have the next one. Delete it there by hand.';
    assert.equal(saidOf(undone), words);
    assert.ok(textOf(await page(undone)).includes(words), 'SAID lets it through');
  });
}

test('a row without an id never takes the stored id of a row below it', () => {
  const id = '2026-12-30-send-the-signed-contract-to-the';
  const head = '| Due | What | Module | Source | Status | Note | Id |\n|---|---|---|---|---|---|---|\n';
  const row = (city, stored) => `| 2026-12-30 | Send the signed contract to the office in ${city} | other | | open | | ${stored} |\n`;
  const made = parseBook(`## Open\n\n${head}${row('Hamburg', '')}`).open[0].id;
  assert.ok(made.startsWith(id.slice(0, 30)));
  const { open } = parseBook(`## Open\n\n${head}${row('Hamburg', '')}${row('Berlin', made)}`);
  assert.deepEqual(open.map((r) => r.id), [`${made}-2`, made]);
});
