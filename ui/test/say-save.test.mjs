// "Say it in one sentence" from the Ask box to what is saved, through the running app with the real tracker script.
// Never a real AI: the run is a finished draft put in place, or started against a made-up program. Made-up data.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { chmodSync, cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';
import { Readable } from 'node:stream';
import { createTasksWiring } from '../src/tasks/wiring.mjs';
import { MAX_BYTES } from '../src/files.mjs';
import { createActionStack } from '../src/actions/registry.mjs';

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
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const count = (s, part) => s.split(part).length - 1;
const untouched = (w) => { assert.equal(w.tracker(), TRACKER); assert.equal(w.book(), ''); assert.deepEqual(w.list(), []); };

test('one press saves the interview, its reminder line and leads to the calendar file', async (t) => {
  const w = await world(t, { runs: [{ draft: { ...DRAFT, alert: 30 } }] });
  const [id] = w.ids;
  const seen = await w.page(`/tasks/confirm/${id}`);
  for (const words of ['Check and save', 'Add this interview?', 'Understood: Tuesday 29 December 2026, 15:00', 'Taken as 15:00, in the afternoon', 'Job: Example Co, Developer #1', 'from Applied to Interview']) assert.ok(text(seen.body).includes(words), words);
  untouched(w); // looking writes nothing
  const done = await w.press(id);
  assert.equal(done.status, 303, text(done.body));
  assert.match(done.to, new RegExp(`^/career/applications/1/calendar/saved\\?what=interview&on=[0-9a-f]{12}&f=[0-9a-f]{32}&said=${id}$`));
  assert.ok(w.tracker().includes('| Interview | ❌ | | hello; interview booked 2026-12-29 15:00 (round: Second round) |'), w.tracker());
  assert.equal(count(w.book(), 'Interview with Example Co at 15:00'), 1);
  const [record] = w.list();
  assert.deepEqual([record.place, record.alert, record.saved.alert, record.saved.time], [LINK, 30, 30, '15:00']);
  const saved = await w.page(done.to);
  assert.ok(text(saved.body).includes('Interview saved. Reminder added.'), text(saved.body).slice(0, 600));
  const file = await w.page(done.to.replace('/saved?', '/file?'));
  assert.match(file.body, /DTSTART[^\r\n]*20261229T14/);
  assert.match(file.body, /TRIGGER:-PT30M/);
  assert.equal(w.decisions()[id], 'applied');
  // the change log is the existing action's, without the link
  assert.ok(!readFileSync(join(w.state, 'action-log.jsonl'), 'utf8').includes('meet.example'));
  // a second press and a reload add nothing
  const again = await w.post(`/tasks/apply/${id}`, { seen: 'x', go: 'file' });
  assert.ok(text(again.body).includes('This is already saved.'));
  assert.ok(text((await w.page(`/tasks/confirm/${id}`)).body).includes('Open the job'));
  assert.equal(count(w.tracker(), 'interview booked 2026-12-29'), 1);
});

test('two presses at once share one save and get the same answer', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT }] });
  const fields = { ...(await w.form(w.ids[0])), go: 'file' };
  const [a, b] = await Promise.all([w.post(`/tasks/apply/${w.ids[0]}`, fields), w.post(`/tasks/apply/${w.ids[0]}`, fields)]);
  assert.equal(a.status, 303, text(a.body));
  assert.deepEqual([b.status, b.to], [303, a.to]);
  assert.equal(count(w.tracker(), 'interview booked 2026-12-29'), 1);
  assert.equal(count(w.book(), 'Interview with Example Co'), 1);
});

test('"Save only" goes to the job page with the green line and no file', async (t) => {
  const w = await world(t, { runs: [{ draft: { ...DRAFT, rest: 'send my papers' }, params: { text: 'Example Co Tuesday at 3 and send my papers', links: [] } }] });
  const done = await w.press(w.ids[0], { go: 'only' });
  assert.equal(done.to, `/career/applications/1?said=${w.ids[0]}#interview-date`);
  const job = await w.page(done.to.split('#')[0]);
  assert.ok(text(job.body).includes('Interview saved. Reminder added.'), text(job.body).slice(0, 900));
  assert.ok(text(job.body).includes('Still to say: “send my papers”'));
  assert.equal(w.list().every((r) => !r.saved), true);
});

test('wrong boxes, a changed job, a wrong origin or token: nothing is saved and the values stay', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT }] });
  const [id] = w.ids;
  const fields = await w.form(id);
  const bad = await w.post(`/tasks/apply/${id}`, { ...fields, date: '2026-12-23', time: '', where: 'www.example.com/room', alert: '60', go: 'file' });
  assert.equal(bad.status, 400);
  for (const words of ['Nothing was saved. Check the marked boxes.', '23 December 2026 has passed. Pick a day from today on.', 'That link does not start with', '“1 hour before” needs a time.']) assert.ok(text(bad.body).includes(words), words);
  assert.match(bad.body, /name="date"[^>]*value="2026-12-23"/);
  assert.ok(text((await w.post(`/tasks/apply/${id}`, { ...fields, date: '' })).body).includes('Choose a date.'));
  const stale = await w.post(`/tasks/apply/${id}`, { ...fields, seen: 'a'.repeat(64), round: 'Mine' });
  assert.equal(stale.status, 409);
  assert.ok(text(stale.body).includes('This changed while you were looking. Check it again.'));
  assert.match(stale.body, /value="Mine"/);
  assert.equal((await w.post(`/tasks/apply/${id}`, fields, { origin: 'http://elsewhere.example' })).status, 403);
  assert.equal((await w.post(`/tasks/apply/${id}`, { ...fields, csrf: 'b'.repeat(64) })).status, 403);
  untouched(w);
  // the job changed after the page was drawn
  writeFiles(w.temp.dataDir, { 'career/data/applications.md': TRACKER.replace('| Applied | ❌ | | hello |', '| Responded | ❌ | | hello |') });
  assert.ok(text((await w.post(`/tasks/apply/${id}`, fields)).body).includes('This changed while you were looking.'));
  assert.equal(w.book(), '');
});

test('a broken calendar list refuses a place, a time or an alert; the tracker script failing saves nothing', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT }] });
  const [id] = w.ids;
  writeFiles(w.temp.dataDir, { 'ui-state/calendar.json': '{not json' });
  const refused = await w.post(`/tasks/apply/${id}`, { ...(await w.form(id)), go: 'file' });
  assert.ok(text(refused.body).includes('Ownbuddy could not read calendar.json. Nothing was changed.'), text(refused.body));
  assert.equal(w.tracker(), TRACKER);
  writeFiles(w.temp.dataDir, { 'ui-state/calendar.json': '{"version":1,"events":[]}' });
  writeFileSync(join(w.temp.rootDir, 'job-search', 'set-status.mjs'), 'console.error("The made-up script failed."); process.exit(1);\n');
  const failed = await w.press(id);
  assert.equal(failed.status, 409);
  assert.ok(text(failed.body).includes('made-up script failed'), text(failed.body).slice(0, 700));
  untouched(w);
  assert.equal(w.decisions()[id], undefined, 'it can be pressed again');
});

test('the calendar file that cannot be made is said, and the interview stays saved', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Example Co', day: 'tue' }, params: { links: [] } }] });
  const [id] = w.ids;
  // The same wiring as the app's, with a calendar that cannot make a file.
  const fields = new URLSearchParams({ ...(await w.form(id)), go: 'file' }).toString();
  const runs = { get: () => JSON.parse(readFileSync(join(w.state, 'runs', id, 'meta.json'), 'utf8')), readFile: (run, name) => { try { return readFileSync(join(w.state, 'runs', run, name), 'utf8'); } catch { return null; } }, list: () => [] };
  const stack = createActionStack({ dataDir: w.temp.dataDir, rootDir: w.temp.rootDir });
  const wiring = createTasksWiring({ dataDir: w.temp.dataDir, stateDir: w.state, getRuns: () => runs, today: () => TODAY, getStack: () => stack, getCalendar: () => ({ makeFile: () => null }) });
  const req = Object.assign(Readable.from([Buffer.from(fields)]), { socket: { localPort: 1 }, headers: { origin: 'http://localhost:1', host: 'localhost:1', 'content-type': 'application/x-www-form-urlencoded', cookie: `lo_csrf=${TOKEN}` } });
  let to;
  await wiring.post(req, { writeHead: (status, h) => { to = h.Location ?? h.location; }, end() {}, setHeader() {} }, `/tasks/apply/${id}`, { csrf: TOKEN, headers: {}, send: (s, t) => { to = `${s} ${t}`; }, page: (s, p) => { to = `page ${s} ${String(p.body.__html).replace(/<[^>]+>/g, " ").slice(0, 900)}`; } });
  assert.equal(to, `/career/applications/1?said=${id}#interview-date`);
  const job = text((await w.page(to.split('#')[0])).body);
  assert.ok(job.includes('Interview saved. The calendar file could not be made. Press Add to calendar to try again.'), job.slice(0, 700));
  assert.ok(w.tracker().includes('interview booked 2026-12-29'));
});

test('the reminder line of an interview that cannot be written is not claimed', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT, params: { links: [] } }] });
  const fields = await w.form(w.ids[0]);
  writeFiles(w.temp.dataDir, { 'reminders.md': `# Reminders\n\n${'x'.repeat(5 * 1024 * 1024 - 40)}\n` });
  const done = await w.post(`/tasks/apply/${w.ids[0]}`, { ...fields, go: 'only' });
  assert.equal(done.status, 303, text(done.body).slice(0, 500));
  const job = text((await w.page(done.to.split('#')[0])).body);
  assert.ok(job.includes('Interview saved.') && !job.includes('Reminder added.'), job.slice(0, 700));
  assert.ok(w.tracker().includes('interview booked 2026-12-29'));
});

test('a time or an alert that cannot be kept is said', async (t) => {
  const w = await world(t, { runs: [
    { draft: { ...DRAFT, alert: 30 }, params: { links: [] } },
    { kind: 'reminder-draft', draft: { what: 'Call the dentist', day: 'tue', hour: 3, repeat: 'none', due: '2026-12-29' }, params: { links: [] } },
  ] });
  // A list that is as big as it may be: it can be read, and nothing more fits.
  const filler = { uid: 'filler', kind: 'interview', num: 9, company: 'Filler', key: 'filler', place: 'x'.repeat(MAX_BYTES - 250), saved: null };
  writeFiles(w.temp.dataDir, { 'ui-state/calendar.json': JSON.stringify({ version: 1, events: [filler] }) });
  for (const [id, words] of [[w.ids[0], 'Interview saved. Its alert could not be kept.'], [w.ids[1], 'Reminder added. Its time could not be kept.']]) {
    const done = await w.press(id, { go: 'only' });
    assert.equal(done.status, 303, text(done.body).slice(0, 500));
    const after = text((await w.page(done.to.split('#')[0])).body);
    assert.ok(after.includes(words), after.slice(0, 700));
  }
});

test('while another change is running nothing is saved, and it can be pressed again', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT, params: { links: [] } }, { draft: { company: 'Twin Works', role: 'Backend', day: 'tue', hour: 10 }, params: { links: [] } }] });
  const forms = [await w.form(w.ids[0]), await w.form(w.ids[1])];
  const both = await Promise.all(w.ids.map((id, i) => w.post(`/tasks/apply/${id}`, { ...forms[i], go: 'only' })));
  const busy = both.findIndex((r) => r.status === 409);
  assert.ok(busy >= 0, both.map((r) => r.status).join(' '));
  assert.ok(text(both[busy].body).includes('Another change is running'), text(both[busy].body).slice(0, 700));
  assert.equal(count(w.tracker(), 'interview booked 2026-12-29'), 1);
  assert.equal((await w.press(w.ids[busy], { go: 'only' })).status, 303);
  assert.equal(count(w.tracker(), 'interview booked 2026-12-29'), 2);
});

test('a press that was stopped half way can be continued: nothing twice, the file is made', async (t) => {
  const note = 'interview booked 2026-12-29 15:00 (round: Second round)';
  const w = await world(t, { runs: [{ draft: DRAFT, params: { links: [] } }] });
  writeFiles(w.temp.dataDir, {
    'career/data/applications.md': TRACKER.replace('| Applied | ❌ | | hello |', `| Interview | ❌ | | hello; ${note} |`),
    'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note |\n|---|---|---|---|---|---|\n| 2026-12-29 | Interview with Example Co at 15:00 (Second round) | career | interview:1:2026-12-29 15:00 | open |  |\n',
  });
  writeFiles(w.temp.dataDir, { 'ui-state/tasks.json': JSON.stringify({ [`${w.ids[0]}:int`]: note }) }); // its own press wrote it
  const before = [w.tracker(), w.book()];
  const done = await w.press(w.ids[0]);
  assert.match(done.to, /^\/career\/applications\/1\/calendar\/saved\?/);
  assert.deepEqual([w.tracker(), w.book()], before);
  assert.ok(text((await w.page(done.to)).body).includes('Interview saved. Reminder added.'));
});

test('two jobs: which one; another interview: change it or add one', async (t) => {
  const twin = { company: 'Twin Works', day: 'tue', hour: 10 };
  const w = await world(t, { runs: [{ draft: twin }, { draft: { company: 'Twin Works', role: 'Platform', hour: 10, day: '12-31', moved: true } }, { draft: { company: 'Exampel Ko', day: 'tue' } }] });
  const [two, moved, wrong] = w.ids;
  const which = await w.page(`/tasks/confirm/${two}`);
  assert.ok(text(which.body).includes('Which job is it for?'));
  assert.ok(which.body.includes(`href="/tasks/confirm/${two}?job=2"`));
  assert.ok(text((await w.page(`/tasks/confirm/${two}?job=2`)).body).includes('Job: Twin Works, Backend Developer #2'));
  assert.ok(text((await w.page(`/tasks/confirm/${two}?job=3`)).body).includes('This job already has an interview on 5 January 2027.'));
  assert.ok(text((await w.page(`/tasks/confirm/${two}?job=99`)).body).includes('Which job is it for?'));
  assert.ok(text((await w.page(`/tasks/confirm/${wrong}`)).body).includes('No open job called “Exampel Ko”'));
  const change = text((await w.page(`/tasks/confirm/${moved}`)).body);
  assert.ok(change.includes('Change this interview?') && change.includes('Before: 5 January 2027, 11:00, Final .'), change.slice(0, 500));
  untouched(w);
  const done = await w.press(moved, { go: 'only' });
  assert.equal(done.status, 303, text(done.body).slice(0, 700));
  assert.ok(w.tracker().includes('interview booked 2026-12-31 10:00 (round: Final) |'), w.tracker());
  assert.equal(count(w.tracker(), 'interview booked'), 1);
});

test('a missing day is asked about; an offered answer is only a day in the address', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Example Co', hour: 3 } }] });
  const [id] = w.ids;
  const asked = await w.page(`/tasks/confirm/${id}`);
  assert.ok(text(asked.body).includes('Which day is the interview?'));
  const answered = await w.post(`/tasks/answer/${id}`, { answer: 'Next Monday' });
  assert.equal(answered.to, `/tasks/confirm/${id}?day=2026-12-28`);
  assert.ok(text((await w.page(answered.to)).body).includes('Understood: Monday 28 December 2026, 15:00'));
  assert.ok(text((await w.page(`/tasks/confirm/${id}?day=2026-02-30`)).body).includes('Which day is the interview?'));
  untouched(w);
});

test('typed answer: one more run, with links still out; after three questions the page is filled in by hand', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Example Co' } }, { draft: { company: 'Example Co' }, params: { asked: 3 } }] });
  const [first, third] = w.ids;
  const next = await w.post(`/tasks/answer/${first}`, { answer: 'on Friday see https://other.example/x' });
  assert.match(next.to ?? '', /^\/tasks\/confirm\/[0-9a-f-]+$/, text(next.body));
  const meta = JSON.parse(readFileSync(join(w.state, 'runs', next.to.split('/').pop(), 'meta.json'), 'utf8'));
  assert.ok(!meta.params.text.includes('other.example'), meta.params.text);
  assert.deepEqual([meta.params.links.length, meta.params.asked, meta.params.at], [2, 1, AT]);
  assert.ok(text((await w.page(`/tasks/confirm/${third}`)).body).includes('Add this interview?'));
  untouched(w);
});

test('a reminder: saved with its time and alert, once; "instead of an interview" too', async (t) => {
  const draft = { what: 'Call the dentist', day: 'tue', hour: 3, repeat: 'weekly', alert: 60, due: '2026-12-29' };
  const w = await world(t, { runs: [
    { kind: 'reminder-draft', draft, params: { text: 'call the dentist Tuesday at 3', links: [] } },
    { kind: 'reminder-draft', draft, params: { text: 'call the dentist Tuesday at 3', links: [] } },
    { draft: { company: 'Exampel Ko', day: 'tue', hour: 3 } },
    { kind: 'reminder-draft', draft: { what: 'Old one', due: '2027-01-04', repeat: 'none' }, params: { text: 'old', at: undefined, links: undefined } },
  ] });
  const [a, twin, instead, old] = w.ids;
  const done = await w.press(a);
  assert.match(done.to, new RegExp(`^/reminders/[a-z0-9-]+/calendar/saved\\?f=[0-9a-f]{32}&said=${a}$`), text(done.body).slice(0, 600));
  assert.equal(count(w.book(), 'Call the dentist'), 1);
  const [record] = w.list();
  assert.deepEqual([record.time, record.alert], ['15:00', 60]);
  assert.ok(text((await w.page(done.to)).body).includes('Reminder added.'));
  await w.press(twin, { go: 'only' });
  assert.equal(count(w.book(), 'Call the dentist'), 1);
  const rem = await w.press(instead, { go: 'only' }, '?as=reminder');
  assert.equal(rem.to, `/reminders?said=${instead}`, text(rem.body).slice(0, 600));
  assert.ok(w.book().includes(`Interview with Exampel Ko ${LINK}`), w.book());
  assert.equal(w.tracker(), TRACKER);
  assert.ok(text((await w.page(rem.to)).body).includes('Reminder added.'));
  assert.equal((await w.press(old, { go: 'only' })).status, 303);
  assert.ok(w.book().includes('| 2027-01-04 | Old one |'), w.book());
});

test('a failed run keeps the words, can be filled in by hand, and can be cancelled', async (t) => {
  const w = await world(t, { runs: [{ status: 'failed', error: 'boom' }, { status: 'failed', error: 'boom', params: { n: 1 } }] });
  const [id, onJob] = w.ids;
  const failed = text((await w.page(`/tasks/confirm/${id}`)).body);
  assert.ok(failed.includes('Claude could not do it') && failed.includes('Fill it in myself'), failed.slice(0, 500));
  assert.equal((await w.post(`/tasks/apply/${id}`, {})).status, 409);
  const done = await w.press(onJob, { date: '2027-01-04', time: '09:30', go: 'only' }, '?by=hand');
  assert.equal(done.status, 303, text(done.body).slice(0, 600));
  assert.ok(w.tracker().includes('interview booked 2027-01-04 09:30'));
  assert.equal((await w.post(`/tasks/skip/${id}`)).status, 303);
  assert.ok(text((await w.page(`/tasks/confirm/${id}`)).body).includes('You did not add it.'));
});

test('the Ask box: links come out first; a draft starts also when Claude is not set up; Job hunt off refuses', async (t) => {
  const w = await world(t, { claude: '/nowhere/claude', claudeReady: false });
  assert.equal((await w.post('/tasks/ask', { tab: 'interview', n: '1', text: ' ' })).to, '/career/applications/1?ask=empty#interview-date');
  const sent = await w.post('/tasks/ask', { tab: 'interview', n: '1', text: `${'x'.repeat(980)} ${LINK}` });
  assert.match(sent.to ?? '', /^\/tasks\/confirm\//, text(sent.body));
  const id = sent.to.split('/').pop();
  const meta = JSON.parse(readFileSync(join(w.state, 'runs', id, 'meta.json'), 'utf8'));
  assert.deepEqual([meta.params.links, meta.params.n, meta.params.at], [[LINK], 1, { date: TODAY, time: '00:00' }]);
  assert.ok(!meta.params.text.includes('meet.example') && !meta.label.includes('meet.example'));
  setModule(w.temp.dataDir, 'career', false);
  const off = await w.post('/tasks/ask', { tab: 'interview', text: 'Example Co Tuesday' });
  assert.equal(off.status, 200);
  assert.ok(text(off.body).includes('turned off'), text(off.body));
  assert.ok(text((await w.page(`/tasks/confirm/${id}`)).body).includes('turned off'));
  untouched(w);
});

const medicine = (hour, more = {}) => ({ kind: 'reminder-draft', draft: { what: 'Take the medicine', day: '+1d', hour, repeat: 'none', ...more }, params: { text: 'x', links: [] } });
const lines = (book, words) => book.split('\n').filter((l) => l.includes(words));

test('a reminder for "in two hours", or less than an hour away, rings at its time; a spoken alert and a later one stay', async (t) => {
  const one = (draft) => ({ kind: 'reminder-draft', draft: { what: 'Call', repeat: 'none', due: TODAY, ...draft }, params: { links: [] } });
  const w = await world(t, { runs: [one({ day: '+2h' }), one({ day: '+0d', hour: 14, minute: 50 }), one({ day: '+2h', alert: 30 }), one({ day: '+0d', hour: 18 })] });
  const shown = [];
  for (const id of w.ids) { const f = await w.form(id); shown.push([f.time, f.alert]); }
  assert.deepEqual(shown, [['16:05', '0'], ['14:50', '0'], ['16:05', '30'], ['18:00', '']]);
  assert.equal((await w.press(w.ids[0], { go: 'only' })).status, 303);
  assert.deepEqual(w.list().map((r) => [r.time, r.alert]), [['16:05', 0]]);
});

test('the same words and day with another time, repeat or alert is another reminder; the first is not changed', async (t) => {
  const w = await world(t, { runs: [medicine(8), medicine(20), medicine(8, { repeat: 'daily' }), medicine(8, { alert: 60 }), medicine(20)] });
  for (const id of w.ids) assert.equal((await w.press(id, { go: 'only' })).status, 303);
  assert.equal(lines(w.book(), 'Take the medicine').length, 4, 'the last one is the second again');
  assert.deepEqual(w.list().map((r) => [r.time, r.alert]), [['08:00', undefined], ['20:00', undefined], ['08:00', undefined], ['08:00', 60]]);
  assert.equal(new Set(w.list().map((r) => r.key)).size, 4);
});

test('a press that was stopped after the reminder was added goes on with that one', async (t) => {
  const w = await world(t, { runs: [medicine(8)] });
  const [id] = w.ids;
  writeFiles(w.temp.dataDir, {
    'reminders.md': '# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id |\n|---|---|---|---|---|---|---|\n| 2026-12-27 | Take the medicine | reminders | Asked Claude | open |  | mine |\n',
    'ui-state/tasks.json': JSON.stringify({ [`${id}:rem`]: 'mine' }),
  });
  assert.equal((await w.press(id, { go: 'only' })).status, 303);
  assert.equal(lines(w.book(), 'Take the medicine').length, 1);
  assert.deepEqual(w.list().map((r) => [r.key, r.time]), [['mine', '08:00']]);
});

test('by hand after a failed run: every link and the job list keep it, to the end', async (t) => {
  const w = await world(t, { runs: [{ status: 'failed', error: 'boom' }] });
  const [id] = w.ids;
  const which = (await w.page(`/tasks/confirm/${id}?by=hand`)).body;
  const links = [...which.matchAll(/href="(\/tasks\/confirm\/[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  assert.ok(links.length > 1 && links.every((l) => l.includes('by=hand')), links.join(' '));
  assert.match(which, /<form class="action-form" method="get"[^>]*><input type="hidden" name="by" value="hand">/);
  for (const link of [links.find((l) => l.includes('job=1')), links.find((l) => l.includes('as=reminder'))]) assert.ok((await w.form(id, link.slice(link.indexOf('?')))).seen, link);
});

test('by hand, a reminder starts with the links of the sentence', async (t) => {
  const w = await world(t, { runs: [{ status: 'failed', error: 'boom' }] });
  assert.equal((await w.form(w.ids[0], '?as=reminder&by=hand')).what, LINK);
});

test('what the page did not show is kept: the link, the alert, private and the length of an interview', async (t) => {
  const first = { draft: { company: 'Example Co', day: '01-05', hour: 11, alert: 30 }, params: { n: 1, links: [LINK] } };
  const again = { status: 'failed', params: { n: 1, links: [], text: 'y' } };
  const w = await world(t, { runs: [first, again, again] });
  await w.press(w.ids[0], { private: 'on', minutes: '90' });
  const stored = () => w.list().map((r) => [r.place, r.alert, r.saved?.private, r.saved?.minutes]);
  assert.deepEqual(stored(), [[LINK, 30, true, 90]]);
  const byHand = await w.press(w.ids[1], { date: '2027-01-05', time: '11:00' }, '?by=hand');
  assert.equal(byHand.status, 303, text(byHand.body).slice(0, 600));
  assert.deepEqual(stored(), [[LINK, 30, true, 90]]);
  assert.equal(count(w.tracker(), 'interview booked 2027-01-05'), 2, 'one here, one of job 3: none added');
});

test('an empty box on a page that showed the link removes it', async (t) => {
  const first = { draft: { company: 'Example Co', day: '01-05', hour: 11 }, params: { n: 1, links: [LINK] } };
  const w = await world(t, { runs: [first, { draft: { company: 'Example Co', day: '01-05', hour: 11 }, params: { n: 1, links: [], text: 'y' } }] });
  await w.press(w.ids[0], { go: 'only' });
  assert.equal((await w.form(w.ids[1])).where, LINK);
  await w.press(w.ids[1], { where: '', go: 'only' });
  assert.deepEqual(w.list().map((r) => r.place).filter(Boolean), []);
});

test('a typed answer keeps the choices made before it', async (t) => {
  const w = await world(t, { runs: [{ draft: { company: 'Example Co', hour: 3 } }, { draft: { company: 'Example Co', hour: 3 } }] });
  const [job, instead] = w.ids;
  assert.match((await w.post(`/tasks/answer/${job}`, { answer: 'the day after that', job: '1' })).to, /^\/tasks\/confirm\/[0-9a-f-]+\?job=1$/);
  assert.match((await w.post(`/tasks/answer/${instead}`, { answer: 'the day after that', as: 'reminder' })).to, /^\/tasks\/confirm\/[0-9a-f-]+\?as=reminder$/);
});

test('a question asked before links were taken out: the old words go on without the link', async (t) => {
  const link = 'https://old.example.com/j/1?pwd=secretpart';
  const w = await world(t, { runs: [{ kind: 'reminder-draft', ask: { ask: `When is ${link}?`, choices: [] }, params: { text: `pay ${link}`, links: undefined, at: undefined } }] });
  const next = await w.post(`/tasks/answer/${w.ids[0]}`, { answer: 'Friday, see https://new.example.com/x' });
  assert.match(next.to ?? '', /^\/tasks\/confirm\//, text(next.body));
  const meta = JSON.parse(readFileSync(join(w.state, 'runs', next.to.split('/').pop().split('?')[0], 'meta.json'), 'utf8'));
  assert.ok(!/secretpart|example\.com/.test(meta.params.text), meta.params.text);
  assert.deepEqual(meta.params.links, [link, link, 'https://new.example.com/x']);
});

test('the "saved" line is only on the job, Reminders and calendar saved pages', async (t) => {
  const w = await world(t, { runs: [{ draft: DRAFT, params: { links: [] } }] });
  const done = await w.press(w.ids[0]);
  const said = `said=${w.ids[0]}`;
  for (const path of [done.to, `/career/applications/1?${said}`]) assert.ok((await w.page(path)).body.includes('Interview saved.'), path);
  for (const path of [`/?${said}`, `/career?${said}`, `/tasks?${said}`, `/expenses?${said}`, `/tasks/confirm/${w.ids[0]}?${said}`]) {
    assert.ok(!(await w.page(path)).body.includes('Interview saved.'), path);
  }
});

test('every Cancel ends on the page that says nothing was added', async (t) => {
  const { day, ...noDay } = DRAFT;
  const w = await world(t, { runs: [{ draft: DRAFT }, { draft: noDay }, { draft: { ...DRAFT, company: 'Nobody Ltd' } }] });
  for (const id of w.ids) {
    const { body } = await w.page(`/tasks/confirm/${id}`);
    assert.match(body, /name="stay" value="1"[^>]*>Cancel</);
    const done = await w.post(`/tasks/skip/${id}`, { stay: '1' });
    assert.equal(done.to, `/tasks/confirm/${id}`);
    assert.ok(text((await w.page(done.to)).body).includes('You did not add it.'));
  }
  untouched(w);
});

test('"The usual ones" chosen over a spoken alert is taken', async (t) => {
  const spoken = (alert) => ({ draft: { company: 'Example Co', day: '01-05', hour: 11, alert }, params: { n: 1, links: [] } });
  const w = await world(t, { runs: [spoken(60), spoken(120)] });
  await w.press(w.ids[0], { go: 'only' });
  assert.equal((await w.press(w.ids[1], { alert: '', go: 'only' })).status, 303);
  assert.deepEqual(w.list().map((x) => x.alert).filter((a) => a !== undefined), []);
});

test('two daily reminders with the same words: done and undone by their own ids, times and alerts stay', async (t) => {
  const daily = (hour, alert) => ({ kind: 'reminder-draft', draft: { what: 'Take the medicine', day: '+0d', hour, repeat: 'daily', alert }, params: { text: 'x', links: [] } });
  const w = await world(t, { runs: [daily(16, 10), daily(20, 60)] });
  for (const id of w.ids) await w.press(id, { go: 'only' });
  const [a, b] = w.list().map((x) => x.key);
  await w.post(`/reminders/done/${a}`);
  const nextA = w.list().map((x) => x.key).find((k) => k !== a && k !== b);
  await w.post(`/reminders/done/${b}`);
  await w.post(`/reminders/undo/${b}`);
  const openPart = w.book().split('## Done')[0];
  assert.ok(openPart.includes(`| ${nextA} |`) && openPart.includes(`| ${b} |`) && lines(openPart, 'Take the medicine').length === 2, openPart);
  const timing = Object.fromEntries(w.list().map((x) => [x.key, [x.time, x.alert]]));
  assert.deepEqual([timing[nextA], timing[b]], [['16:00', 10], ['20:00', 60]]);
});
