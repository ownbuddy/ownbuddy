// QA findings on "say it in one sentence". Made-up data, finished drafts put in place, never a real AI.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';

const JOBS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'job-search');
const TODAY = '2026-12-26'; // a Saturday
const AT = { date: TODAY, time: '14:05' };
const TOKEN = 'a'.repeat(64);
const SAID = 'interview with Example Co on Tuesday at 3, second round, at [link 1]';
const LINK = 'https://meet.example.com/j/1?pwd=placeholder';
const DRAFT = { company: 'Example Co', day: 'tue', hour: 3, round: 'Second round' };
const TRACKER = `# Applications Tracker

| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|------|---------|------|-------|--------|-----|--------|-------|
| 1 | 2026-12-01 | Example Co | Developer | 4.2/5 | Applied | ❌ | | hello |
| 2 | 2026-12-02 | Twin Works | Backend Developer | 4.0/5 | Applied | ❌ | | |
| 3 | 2026-12-03 | Twin Works | Platform Engineer | 4.0/5 | Interview | ❌ | | interview booked 2027-01-05 11:00 (round: Final) |
`;
let seq = 0;
const newId = () => `20261226-1405${String(10 + (seq += 1) % 80)}-${String(seq).padStart(8, '0')}`;

// The app on made-up data. put(kind, draft) places a finished run; everything is closed when the test ends.
async function world(t, { runs = [], claude, claudeReady = true } = {}) {
  const temp = makeTemp();
  cpSync(JOBS, join(temp.rootDir, 'job-search'), { recursive: true, filter: (p) => !/\/(node_modules|tests|test)(\/|$)/.test(p) }); // only temp programs run under tests
  symlinkSync(join(JOBS, 'node_modules'), join(temp.rootDir, 'job-search', 'node_modules'));
  writeFiles(temp.dataDir, { 'ui-state/settings.json': '{"alerts":{"on":false}}', 'career/data/applications.md': TRACKER });
  for (const key of MODULE_KEYS) setModule(temp.dataDir, key, true);
  const state = join(temp.dataDir, 'ui-state');
  const ids = runs.map(({ kind = 'interview-draft', draft, ask, status = 'done', params = {}, error }) => {
    const id = newId();
    const dir = join(state, 'runs', id);
    mkdirSync(dir, { recursive: true });
    const meta = { id, kind, lane: 'claude', label: 'x', status, ai: 'claude', error: error ?? null, createdAt: '2026-12-26T13:05:00.000Z', endedAt: '2026-12-26T13:05:09.000Z',
      params: { text: SAID, links: [LINK], at: AT, ...params } };
    writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta));
    if (draft) writeFileSync(join(dir, 'draft.json'), JSON.stringify(draft));
    if (ask) writeFileSync(join(dir, 'ask.json'), JSON.stringify(ask));
    return id;
  });
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, csrfToken: TOKEN, today: TODAY, modules: null, claudeReady: () => claudeReady,
    ...(claude ? { runsOptions: { claudePath: claude } } : {}) });
  t.after(async () => { chmodSync(state, 0o700); await app.close(); temp.cleanup(); });
  const page = async (path) => { const r = await get(app.port, path); return { status: r.status, body: r.body.replace(/[\uFDD0\uFDD1]/g, '') }; };
  const post = (path, fields = {}, { origin } = {}) => new Promise((ok, fail) => {
    const data = new URLSearchParams({ csrf: TOKEN, ...fields }).toString();
    const req = request({ host: '127.0.0.1', port: app.port, path, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: origin ?? `http:${'//'}localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${TOKEN}`, 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body: body.replace(/[\uFDD0\uFDD1]/g, '') }));
    });
    req.on('error', fail); req.end(data);
  });
  const read = (name) => { try { return readFileSync(join(temp.dataDir, name), 'utf8'); } catch { return ''; } };
  // What is in the check page's form, as the browser would send it.
  const form = async (id, query = '') => {
    const { body } = await page(`/tasks/confirm/${id}${query}`);
    const f = body.slice(body.indexOf(`action="/tasks/apply/${id}"`));
    assert.ok(body.includes(`action="/tasks/apply/${id}"`), body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 900));
    const inner = f.slice(0, f.indexOf('</form>'));
    const out = {};
    for (const [, attrs] of inner.matchAll(/<input ([^>]*)>/g)) {
      const name = /name="([^"]*)"/.exec(attrs)?.[1];
      const type = /type="([^"]*)"/.exec(attrs)?.[1];
      if (!name || (['radio', 'checkbox'].includes(type) && !/\bchecked\b/.test(attrs))) continue;
      out[name] = (/value="([^"]*)"/.exec(attrs)?.[1] ?? 'on').replace(/&amp;/g, '&');
    }
    for (const [, name, options] of inner.matchAll(/<select name="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)) out[name] = /<option value="([^"]*)" selected/.exec(options)?.[1] ?? '';
    return out;
  };
  const press = async (id, more = {}, query = '') => post(`/tasks/apply/${id}`, { ...(await form(id, query)), go: 'file', ...more });
  return { temp, app, state, ids, page, post, form, press, tracker: () => read('career/data/applications.md'), book: () => read('reminders.md').split('## History')[0],
    list: () => JSON.parse(read('ui-state/calendar.json') || '{"events":[]}').events, decisions: () => JSON.parse(read('ui-state/tasks.json') || '{}') };
}
test('changing one interview into the date, time and round of another never says saved while nothing changed', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Twin Works', role: 'Platform', day: '01-08', hour: 9, half: 'am' }, params: { links: [] } }] });
  const [id] = w.ids;
  const notes = 'interview booked 2027-01-05 11:00 (round: Final); interview booked 2027-01-07 09:00 (round: First)';
  writeFiles(w.temp.dataDir, { 'career/data/applications.md': TRACKER.replace('interview booked 2027-01-05 11:00 (round: Final)', notes) });
  const { body } = await w.page(`/tasks/confirm/${id}?job=3`);
  const on = /change=([0-9a-f]{12})/.exec(body)[1]; // the first one, "Final"
  const done = await w.press(id, { date: '2027-01-07', time: '09:00', round: 'First', go: 'only' }, `?job=3&change=${on}`);
  // Either the change is made, or the page says why it cannot be. A green "saved" with both notes as before is neither.
  const changed = !w.tracker().includes(notes);
  assert.ok(changed || done.status !== 303, 'the page reported a save, and nothing was changed');
});

test('a time that has passed today, typed on the check page, is asked about and not saved', async (t) => {
  const w = await world(t, { runs: [{ kind: 'reminder-draft', draft: { what: 'Dentist', day: 'fri' }, params: { links: [] } }] });
  const [id] = w.ids;
  // The test day starts at 00:00, so 00:00 today is already now.
  const done = await w.press(id, { date: TODAY, time: '00:00' });
  assert.equal(w.book(), '', `saved with a time that has passed, and sent to ${done.to}`);
});

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const twin = (over = {}) => ({ draft: { company: 'Twin Works', role: 'Platform', day: '01-05', hour: 11, round: 'Final', ...over }, params: { n: 3, links: [] } });
const after = async (w, done) => text((await w.page(done.to.split('#')[0])).body);

test('the refusal of a change onto another interview says why and keeps the boxes', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Twin Works', role: 'Platform', day: '01-08', hour: 9, half: 'am' }, params: { links: [] } }] });
  writeFiles(w.temp.dataDir, { 'career/data/applications.md': TRACKER.replace('(round: Final)', '(round: Final); interview booked 2027-01-07 09:00 (round: First)') });
  const before = w.tracker();
  const on = /change=([0-9a-f]{12})/.exec((await w.page(`/tasks/confirm/${w.ids[0]}?job=3`)).body)[1];
  const done = await w.press(w.ids[0], { date: '2027-01-07', time: '09:00', round: 'First', go: 'only' }, `?job=3&change=${on}`);
  assert.equal(done.status, 409);
  assert.ok(text(done.body).includes('You already have an interview for this job on that day and time. Nothing was changed.'));
  assert.match(done.body, /name="date"[^>]*value="2027-01-07"/);
  assert.deepEqual([w.tracker(), w.book(), w.list()], [before, '', []]);
});

test('an interview that is there already is said to be there; a new link or alert is stored and said', async (t) => {
  const w = await world(t, { runs: [twin(), twin({ place: 'Room 4', alert: 30 }), twin({ place: 'Room 4', alert: 30 })] });
  const [plain, more, again] = w.ids;
  const one = await w.press(plain, { go: 'only' });
  assert.equal(one.status, 303, text(one.body));
  let page = await after(w, one);
  assert.ok(page.includes('This interview is already there.') && !page.includes('Interview saved.'), page.slice(0, 600));
  page = await after(w, await w.press(more, { go: 'only' }));
  assert.ok(page.includes('This interview is already there. Its meeting link or place was saved. Its alert was saved.'), page.slice(0, 700));
  assert.deepEqual(w.list().map((r) => [r.place, r.alert]), [['Room 4', 30]]);
  const file = await w.press(again);
  assert.ok((await after(w, file)).includes('This interview is already there.'), file.to);
  assert.ok(!(await after(w, file)).includes('was saved.'));
});

test('a time of today that has passed is refused for both kinds; a whole day and a later time are not', async (t) => {
  const reminder = { kind: 'reminder-draft', draft: { what: 'Dentist', day: 'fri' }, params: { links: [] } };
  const w = await world(t, { runs: [{ draft: DRAFT, params: { links: [] } }, reminder] });
  for (const id of w.ids) {
    const done = await w.press(id, { date: TODAY, time: '00:00', go: 'only' });
    assert.equal(done.status, 400);
    assert.ok(text(done.body).includes('00:00 today has passed. Pick a later time, or a later day.'), text(done.body).slice(0, 900));
  }
  assert.deepEqual([w.tracker(), w.book()], [TRACKER, '']);
  assert.equal((await w.press(w.ids[0], { date: TODAY, time: '00:01', go: 'only' })).status, 303);
  assert.equal((await w.press(w.ids[1], { date: TODAY, time: '', go: 'only' })).status, 303);
});

test('"What" has its limit in the box, and a longer one is refused', async (t) => {
  const w = await world(t, { runs: [{ kind: 'reminder-draft', draft: { what: 'Dentist', day: '+2d' }, params: { links: [] } }] });
  assert.match((await w.page(`/tasks/confirm/${w.ids[0]}`)).body, /name="what"[^>]*maxlength="300"/);
  const done = await w.press(w.ids[0], { what: 'a'.repeat(301), go: 'only' });
  assert.equal(done.status, 400);
  assert.ok(text(done.body).includes('That is too long. Use 300 characters or fewer.'));
  assert.equal(w.book(), '');
  assert.equal((await w.press(w.ids[0], { what: 'a'.repeat(300), go: 'only' })).status, 303);
});

test('the hint in the Reminders box names the box only when there is one', async (t) => {
  const run = { kind: 'reminder-draft', draft: { what: 'Interview with Example Co', day: '+2d' }, params: { text: 'interview with Example Co', links: [] } };
  const w = await world(t, { runs: [run] });
  const page = async () => text((await w.page(`/tasks/confirm/${w.ids[0]}`)).body);
  assert.ok((await page()).includes('Use the box on Next up'));
  writeFiles(w.temp.dataDir, { 'career/data/applications.md': TRACKER.split('| 1 |')[0] });
  const none = await page();
  assert.ok(none.includes('Is this a job interview? Add the job first on Job hunt , so it is saved with the job.') && !none.includes('Use the box'), none.slice(0, 800));
});

test('with Reminders off, "as a reminder" is not offered and is refused', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Nobody Ltd', day: '+2d', hour: 10 }, params: { links: [] } }] });
  const [id] = w.ids;
  const fields = await w.form(id, '?as=reminder');
  setModule(w.temp.dataDir, 'reminders', false);
  assert.ok(!(await w.page(`/tasks/confirm/${id}`)).body.includes('as=reminder'));
  for (const answer of [await w.page(`/tasks/confirm/${id}?as=reminder`), await w.post(`/tasks/apply/${id}`, { ...fields, go: 'only' }), await w.post(`/tasks/answer/${id}`, { answer: 'x', as: 'reminder' })]) {
    assert.ok(text(answer.body).includes('Reminders is turned off.'), text(answer.body).slice(0, 500));
  }
  assert.equal(w.book(), '');
});

test('a failed run that was saved by hand is done on Tasks, with no "Try again"', async (t) => {
  const w = await world(t, { runs: [{ kind: 'reminder-draft', status: 'failed', error: 'boom', params: { links: [] } }] });
  const [id] = w.ids;
  assert.ok(text((await w.page('/tasks')).body).includes('Try again'));
  assert.equal((await w.press(id, { what: 'Dentist', date: '2027-01-04', go: 'only' }, '?by=hand')).status, 303);
  const tasks = text((await w.page('/tasks')).body);
  assert.ok(tasks.includes('Done by hand') && !tasks.includes('Try again') && !tasks.includes('boom'), tasks.slice(0, 900));
});
