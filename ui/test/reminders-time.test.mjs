// A reminder's time on the Reminders tab: shown, edited, cleared and kept, in both looks. All data is made up.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { parseBook } from '../src/data/reminders-book.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';

const TODAY = '2026-12-26';
const TOKEN = 'a'.repeat(64);
const HEAD = '| Due | What | Module | Source | Status | Note | Id | Repeat | Link |';
const line = ([due, what, id, repeat = '']) => `| ${due} | ${what} | other | manual | open |  | ${id} | ${repeat} |  |`;
const ROWS = [['2026-12-29', 'Call the bank', 'bank', 'weekly'], ['2027-01-05', 'Renew the passport', 'plain']];
const BOOK = `# Reminders\n\n## Open\n\n${HEAD}\n|---|---|---|---|---|---|---|---|---|\n${ROWS.map(line).join('\n')}\n`;
const timed = (key, more = {}) => ({ uid: `u-${key}`, kind: 'reminder', num: null, company: null, key, place: '', saved: null, time: '15:00', alert: 30, ...more });

async function world(t, look, { events = [timed('bank')] } = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, { 'reminders.md': BOOK, 'ui-state/calendar.json': JSON.stringify({ version: 1, events }) });
  for (const key of MODULE_KEYS) setModule(temp.dataDir, key, true);
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: TODAY, look, modules: null });
  const state = join(temp.dataDir, 'ui-state');
  t.after(async () => { chmodSync(state, 0o700); await app.close(); temp.cleanup(); });
  const page = async (path) => (await get(app.port, path)).body.replace(/[\uFDD0\uFDD1]/g, '');
  const post = (path, fields = {}) => new Promise((ok, fail) => {
    const data = `csrf=${TOKEN}&back=/reminders&${new URLSearchParams(fields)}`;
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http:${'//'}localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume();
      res.on('end', () => ok({ status: res.statusCode, said: res.headers.location ? new URL(res.headers.location, 'http://x').searchParams.get('said') : null }));
    });
    req.on('error', fail); req.end(data);
  });
  const records = () => JSON.parse(readFileSync(join(state, 'calendar.json'), 'utf8')).events;
  const timing = (id) => { const r = records().find((e) => e.key === id); return r ? [r.time, r.alert] : null; };
  const book = () => parseBook(readFileSync(join(temp.dataDir, 'reminders.md'), 'utf8'));
  const next = () => book().open.find((r) => r.what === 'Call the bank');
  const edit = (id, more) => post(`/reminders/edit/${id}`, { what: 'Call the bank', due: '2026-12-29', repeat: 'weekly', module: 'other', note: '', ...more });
  const text = () => readFileSync(join(temp.dataDir, 'reminders.md'), 'utf8');
  return { page, post, edit, records, timing, next, text, state };
}
const due = (body, what) => new RegExp(`<tr><td data-label="Due">((?:(?!</tr>)[\\s\\S])*?)</td><td data-label="What">(?:(?!</td>)[\\s\\S])*?${what}`).exec(body)[1];
const TIME_FIELD = /<label>Time \(optional\) <input name="time" type="time" value="15:00"><\/label>/;
const EMPTY_TIME = /<label>Time \(optional\) <input name="time" type="time" value=""><\/label>/;

for (const look of ['classic', 'route']) {
  test(`${look}: the time shows in the row and on the reminder's page; a reminder without one is as before`, async (t) => {
    const w = await world(t, look);
    const list = await w.page('/reminders');
    assert.match(due(list, 'Call the bank'), /<span>2026-12-29, 15:00<\/span><a class="rf-link"/);
    assert.match(due(list, 'Renew'), /<span>2027-01-05<\/span><a class="rf-link"/);
    const one = await w.page('/reminders/bank');
    assert.match(one, /2026-12-29, 15:00 \([^)]*29[^)]*\)/);
    assert.match(one, TIME_FIELD);
    const plain = await w.page('/reminders/plain');
    assert.match(plain, EMPTY_TIME);
    assert.doesNotMatch(plain, /2027-01-05,/);
  });

  test(`${look}: done, the Done list, undo and done again keep the time`, async (t) => {
    const w = await world(t, look);
    assert.equal((await w.post('/reminders/done/bank')).said, 'Done. The next one is on 2027-01-05.');
    const first = w.next();
    assert.notEqual(first.id, 'bank');
    assert.deepEqual(w.timing(first.id), ['15:00', 30]);
    assert.match(due(await w.page('/reminders'), 'Call the bank'), /2027-01-05, 15:00/);
    assert.match(due(await w.page('/reminders?show=done'), 'Call the bank'), /^2026-12-29, 15:00$/);
    assert.equal((await w.post('/reminders/undo/bank')).said, 'Open again.');
    assert.deepEqual(w.timing('bank'), ['15:00', 30]);
    assert.match(due(await w.page('/reminders'), 'Call the bank'), /2026-12-29, 15:00/);
    await w.post('/reminders/done/bank');
    assert.deepEqual(w.timing(w.next().id), ['15:00', 30]);
    assert.doesNotMatch(w.text(), /15:00/, 'reminders.md keeps its format');
  });
}

test('snooze and an edit without the time field keep the time', async (t) => {
  const w = await world(t, 'classic');
  await w.post('/reminders/snooze/bank', { when: 'week' });
  assert.match(due(await w.page('/reminders'), 'Call the bank'), /2027-01-05, 15:00/);
  await w.edit('bank', { what: 'Call the bank today' });
  assert.deepEqual(w.timing('bank'), ['15:00', 30]);
});

test('the Edit form changes and clears the time; a bad time changes nothing', async (t) => {
  const w = await world(t, 'classic');
  assert.equal((await w.edit('bank', { time: '09:30' })).said, 'Saved.');
  assert.deepEqual(w.timing('bank'), ['09:30', 30]);
  const before = w.text();
  assert.equal((await w.edit('bank', { what: 'Other words', time: '25:00' })).status, 400);
  assert.equal(w.text(), before);
  assert.equal((await w.edit('bank', { time: '' })).said, 'Saved.');
  assert.deepEqual(w.timing('bank'), [undefined, 30]);
  const cleared = await w.page('/reminders/bank');
  assert.match(cleared, EMPTY_TIME);
  assert.doesNotMatch(cleared, /2026-12-29,/);
  await w.edit('bank', { time: '10:15' }); // a cleared time can be set again
  assert.deepEqual(w.timing('bank'), ['10:15', 30]);
});

test('any reminder can get a time; an empty box changes nothing; a time needs a date; a broken list shows no box', async (t) => {
  const w = await world(t, 'classic');
  const plain = (more) => w.post('/reminders/edit/plain', { what: 'Renew the card', due: '2027-01-05', repeat: 'none', module: 'other', note: '', ...more });
  const list = () => readFileSync(join(w.state, 'calendar.json'), 'utf8');
  const before = list();
  assert.equal((await plain({ time: '' })).said, 'Saved.');
  assert.equal(list(), before);
  assert.equal((await plain({ due: '', time: '08:00' })).status, 400);
  await plain({ time: '08:00' });
  assert.equal(w.timing('plain')[0], '08:00');
  writeFileSync(join(w.state, 'calendar.json'), '{broken');
  assert.doesNotMatch(await w.page('/reminders/plain'), /name="time"/);
});

test('an edit that takes the date away takes the time with it', async (t) => {
  const w = await world(t, 'classic', { events: [timed('bank', { alert: undefined })] });
  await w.edit('bank', { due: '', repeat: 'none', time: '15:00' });
  assert.deepEqual(w.records(), []);
});

test('a new reminder that gets an old id starts without that time', async (t) => {
  const w = await world(t, 'classic', { events: [timed('2027-02-01-water-the-plants')] });
  await w.post('/reminders/new', { what: 'Water the plants', due: '2027-02-01' });
  assert.deepEqual(w.records(), []);
  assert.match(due(await w.page('/reminders'), 'Water the plants'), /<span>2027-02-01<\/span>/);
});

test('when the list cannot be written, Done and Edit say the time was not kept', async (t) => {
  const w = await world(t, 'classic');
  chmodSync(w.state, 0o500);
  assert.equal((await w.edit('bank', { time: '09:30' })).said, 'Saved. Its time could not be kept.');
  const { said } = await w.post('/reminders/done/bank');
  assert.equal(said, 'Done. The next one is on 2027-01-05. Its time could not be kept.');
  assert.match(await w.page(`/reminders?said=${encodeURIComponent(said)}`), /Its time could not be kept\./);
});

test('the line of an interview has no Time box: the interview holds the time', async (t) => {
  const w = await world(t, 'route');
  const file = join(w.state, '..', 'reminders.md');
  writeFileSync(file, `${BOOK}| 2027-01-01 | Interview with Example Co at 12:00 | career | interview:12:2027-01-01 12:00 | open |  | talk |  |  |\n`);
  assert.doesNotMatch(await w.page('/reminders/talk'), /name="time"/);
  assert.match(await w.page('/reminders/plain'), EMPTY_TIME);
});
