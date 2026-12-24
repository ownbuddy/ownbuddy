// Friends & family tab: the people book (format, ids, keep in touch, gifts), the timeline, and the people wiring
// (add, edit, delete, log, snooze, gifts, birthday reminders, Claude's change, ideas and question back). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parsePeopleBook, serializePeople, enrich, checkPerson, addPerson, parseGifts, giftsCell, readTimeline, addToTimeline, slugOf,
} from '../src/data/people-book.mjs';
import { parsePeopleResult } from '../src/run/run-kinds/people-ask.mjs';
import { createPeopleWiring } from '../src/people-wiring.mjs';
import { render as renderList } from '../src/pages/people.mjs';
import { renderPerson } from '../src/pages/person.mjs';
import { ALL_ON } from '../src/modules.mjs';

const TODAY = '2026-12-19';
const RUN = '20261219-100000-abcdef01';
const RUN2 = '20261219-100100-abcdef02';
const tmp = () => mkdtempSync(join(tmpdir(), 'people-'));
const OLD = '| Name | Relation | Birthday | Notes | Gift ideas | Last contact |\n|---|---|---|---|---|---|\n';
const html = (x) => (x && x.__html !== undefined ? x.__html : String(x));

function fakeRuns(list = []) {
  const files = {};
  return {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, files, started: [],
    readFile: (id, name) => files[`${id}/${name}`] ?? null,
    start(kind, params) { const r = { id: RUN2, kind, params, status: 'queued' }; list.push(r); this.started.push(r); return { ok: true, run: r }; },
  };
}
function setup({ runs = fakeRuns(), ready = true, people = OLD } = {}) {
  const d = tmp();
  mkdirSync(join(d, 'people'), { recursive: true });
  if (people !== null) writeFileSync(join(d, 'people', 'people.md'), people);
  const w = createPeopleWiring({ dataDir: d, getRuns: () => runs, today: () => TODAY, modules: () => ALL_ON, claudeReady: () => ready });
  return { d, w, runs };
}
async function post(w, path, fields) {
  const body = new URLSearchParams({ csrf: 'tok', ...fields }).toString().replace(/idea=%5B(\d)%5D/g, 'idea=$1');
  const buf = Buffer.from(body);
  const req = Readable.from([buf]);
  req.method = 'POST';
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(buf.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  const out = {};
  const res = { writeHead: (s, h) => { out.status = s; out.location = h?.Location; }, end: () => {} };
  await w.handle(req, res, path, { csrf: 'tok', headers: {}, send: (s, type, text) => { out.status = s; out.text = text; }, page: (s, p) => { out.status = s; out.page = html(p.body); } });
  return out;
}
const book = (d) => parsePeopleBook(readFileSync(join(d, 'people', 'people.md'), 'utf8'));
const reminders = (d) => (existsSync(join(d, 'reminders.md')) ? readFileSync(join(d, 'reminders.md'), 'utf8') : '');
const ctxOf = (d, runs, extra = {}) => ({ dataDir: d, today: TODAY, csrf: 'tok', runs, query: new URLSearchParams(extra.query ?? ''), params: extra.params ?? {}, modules: ALL_ON });

test('people book: the old six-column table reads, gets stable ids, and writes back in the new format', () => {
  const b = parsePeopleBook(OLD + '| Ann Example | friend | 14 December | likes tea | book; scarf (given 2026-01-02) | 2026-11-01 |\n| Ann Example | family | | | | |\n');
  assert.deepEqual(b.rows.map((r) => r.id), ['ann-example', 'ann-example-2']);
  assert.equal(b.rows[0].last, '2026-11-01');
  const again = parsePeopleBook(serializePeople(b));
  assert.deepEqual(again.rows.map((r) => [r.id, r.name, r.birthday, r.gifts]), b.rows.map((r) => [r.id, r.name, r.birthday, r.gifts]));
  assert.deepEqual(parseGifts('book; scarf (given 2026-01-02)'), [{ text: 'book', given: '' }, { text: 'scarf', given: '2026-01-02' }]);
  assert.equal(giftsCell(parseGifts('book; scarf (given 2026-01-02)')), 'book; scarf (given 2026-01-02)');
  assert.equal(slugOf('Zoë Müller'), 'zoe-muller');
});

test('people book: keep in touch is due from the last contact, never contacted is due today, a snooze hides it', () => {
  const base = { name: 'Sam', birthday: '', keep: 'every month', last: '2026-11-01', snoozed: '', gifts: '' };
  assert.equal(enrich(base, TODAY).overdue, 18);
  assert.equal(enrich({ ...base, last: '2026-12-10' }, TODAY).overdue, null);
  assert.equal(enrich({ ...base, last: '' }, TODAY).overdue, 0);
  assert.equal(enrich({ ...base, keep: 'none' }, TODAY).overdue, null);
  assert.equal(enrich({ ...base, snoozed: '2026-12-26' }, TODAY).overdue, null);
  assert.equal(enrich({ ...base, snoozed: '2026-12-01' }, TODAY).overdue, 18);
});

test('checkPerson: name needed, real dates only, no double names, unknown keep falls back to none', () => {
  const b = parsePeopleBook(OLD + '| Ann Example | friend | | | | |\n');
  assert.throws(() => checkPerson({ name: '' }, b), /Add a name/);
  assert.throws(() => checkPerson({ name: 'Bo', day: '31', month: '2' }, b), /not a real date/);
  assert.throws(() => checkPerson({ name: 'ann example' }, b), /already in your list/);
  const v = checkPerson({ name: 'Bo Sample', day: '29', month: '2', year: '2000', keep: 'hourly' }, b);
  assert.equal(v.keep, 'none');
  assert.match(v.birthday, /29 February 2000/);
  assert.equal(addPerson(b, v), 'bo-sample');
});

test('timeline: newest first, odd lines skipped, bad ids refused', () => {
  const d = tmp();
  addToTimeline(d, 'sam', 'Sam', { date: '2026-12-01', how: 'call', text: 'Talked about the trip' });
  addToTimeline(d, 'sam', 'Sam', { date: '2026-12-10', how: 'met', text: 'Coffee | in town' });
  writeFileSync(join(d, 'people', 'sam.md'), readFileSync(join(d, 'people', 'sam.md'), 'utf8') + 'not a line\n');
  assert.deepEqual(readTimeline(d, 'sam').map((x) => x.date), ['2026-12-10', '2026-12-01']);
  assert.throws(() => addToTimeline(d, '../x', 'X', { date: '2026-12-01', how: 'call', text: '' }));
  assert.deepEqual(readTimeline(d, '../x'), []);
});

test('people-ask result: a change, ideas and a question back; unknown ids and fields are dropped', () => {
  const ids = ['sam'];
  const c = parsePeopleResult('{"person":"sam","birthday":"12 January","keep":"every month","log":{"how":"call","text":"Called","date":"2026-12-18"},"relation":"Boss"}', ids);
  assert.equal(c.change.birthday, '12 January');
  assert.equal(c.change.relation, '');
  assert.equal(c.change.log.how, 'call');
  assert.equal(parsePeopleResult('{"person":"nobody","birthday":"31 February"}', ids).error, 'Claude could not tell who this is about. Please say the name.');
  assert.deepEqual(parsePeopleResult('{"person":"sam","ideas":["Climbing chalk; 10 EUR","Book"]}', ids).ideas, ['Climbing chalk, 10 EUR', 'Book']);
  assert.equal(parsePeopleResult('{"ask":"Which Sam?","choices":["Sam Lee","Sam Ray"]}', ids).ask, 'Which Sam?');
  assert.match(parsePeopleResult('not json', ids).error, /expected shape/);
});

test('add a person: saved, opens the person page, adds a yearly birthday reminder; a bad date shows the form again', async () => {
  const { d, w } = setup();
  let r = await post(w, '/people/new', { name: 'Mia Chen', relation: 'Friend', day: '5', month: '3', keep: 'every month', notes: 'likes board games', remind: '1' });
  assert.equal(r.status, 303);
  assert.match(r.location, /^\/people\/mia-chen\?said=Added%20Mia%20Chen\./);
  assert.equal(book(d).rows[0].keep, 'every month');
  assert.match(reminders(d), /Birthday: Mia Chen on 5 March/);
  assert.match(reminders(d), /2027-03-02/);
  r = await post(w, '/people/new', { name: 'Bo', day: '31', month: '2' });
  assert.equal(r.status, 400);
  assert.match(r.page, /is not a real date/);
  assert.match(r.page, /value="Bo"/);
  assert.equal(book(d).rows.length, 1);
});

test('edit, log a contact, snooze and delete: the file, the timeline and the reminder follow', async () => {
  const { d, w } = setup({ people: `${OLD}| Sam Lee | friend | 12 January | | | 2026-10-01 |\n` });
  let r = await post(w, '/people/edit/sam-lee', { name: 'Sam Lee', relation: 'Family', day: '12', month: '1', keep: 'every 2 weeks', remind: '1' });
  assert.equal(r.status, 303);
  assert.equal(book(d).rows[0].relation, 'Family');
  assert.equal((reminders(d).match(/Birthday: Sam Lee/g) ?? []).length, 1);
  r = await post(w, '/people/edit/sam-lee', { name: 'Sam Lee', relation: 'Family', day: '12', month: '1', keep: 'every 2 weeks', remind: '1' });
  assert.equal((reminders(d).match(/Birthday: Sam Lee/g) ?? []).length, 1, 'saving again keeps one reminder');
  r = await post(w, '/people/log/sam-lee', { date: '2027-01-01', how: 'call', text: 'x' });
  assert.equal(r.status, 400, 'a future date is refused');
  r = await post(w, '/people/log/sam-lee', { date: '2026-12-18', how: 'met', text: 'Coffee in town' });
  assert.equal(book(d).rows[0].last, '2026-12-18');
  assert.equal(readTimeline(d, 'sam-lee')[0].text, 'Coffee in town');
  r = await post(w, '/people/snooze/sam-lee', {});
  assert.equal(book(d).rows[0].snoozed, '2026-12-26');
  r = await post(w, '/people/delete/sam-lee', {});
  assert.match(r.location, /Deleted%20Sam%20Lee/);
  assert.equal(book(d).rows.length, 0);
  assert.equal(existsSync(join(d, 'people', 'sam-lee.md')), false);
  assert.doesNotMatch(reminders(d).split('## Done')[0], /Birthday: Sam Lee/);
  assert.equal((await post(w, '/people/snooze/sam-lee', {})).status, 404);
});

test('gift ideas: add, mark given, remove; an empty idea is refused', async () => {
  const { d, w } = setup({ people: `${OLD}| Sam Lee | friend | | | book | |\n` });
  await post(w, '/people/gift/sam-lee', { op: 'add', text: 'Chalk; bag' });
  assert.equal(book(d).rows[0].gifts, 'book; Chalk, bag');
  await post(w, '/people/gift/sam-lee', { op: 'given', i: '0' });
  assert.equal(book(d).rows[0].gifts, `book (given ${TODAY}); Chalk, bag`);
  await post(w, '/people/gift/sam-lee', { op: 'remove', i: '1' });
  assert.equal(book(d).rows[0].gifts, `book (given ${TODAY})`);
  assert.equal((await post(w, '/people/gift/sam-lee', { op: 'add', text: ' ' })).status, 400);
  assert.equal((await post(w, '/people/gift/sam-lee', { op: 'given', i: '9' })).status, 409);
});

test('Ask Claude: starts a run with the people list but no phones; no Claude goes back with a note', async () => {
  const s = setup({ people: '| Id | Name | Relation | Birthday | Keep in touch | Phone | Notes | Gift ideas | Last contact | Snoozed until |\n|---|---|---|---|---|---|---|---|---|---|\n| sam | Sam | Friend | | none | +49 151 2345 6789 | climbs | | | |\n' });
  let r = await post(s.w, '/people/ask', { text: 'Sam likes chess', person: 'sam' });
  assert.equal(r.location, `/people/ask/${RUN2}`);
  assert.deepEqual(s.runs.started[0].params.people, [{ id: 'sam', name: 'Sam', relation: 'Friend', birthday: '', notes: 'climbs' }]);
  assert.equal((await post(s.w, '/people/ask', { text: '' })).location, '/people?ask=empty#ask');
  const off = setup({ ready: false });
  r = await post(off.w, '/people/ask', { text: 'hello' });
  assert.equal(r.location, '/people?ask=claude#ask');
});

test('Claude change: Save adds the person, birthday, gift and contact once; a second Save is refused', async () => {
  const runs = fakeRuns([{ id: RUN, kind: 'people-ask', status: 'done', params: { text: 'Mia', people: [] } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ change: { person: '', name: 'Mia Chen', relation: 'Friend', birthday: '5 March', keep: '', note: 'likes board games', gift: 'A puzzle', log: { how: 'call', text: 'Called', date: '2026-12-18' } } });
  const { d, w } = setup({ runs });
  const r = await post(w, `/people/save/${RUN}`, {});
  assert.equal(r.status, 303);
  assert.match(decodeURIComponent(r.location), /Saved Mia Chen: birthday 5 March, gift idea “A puzzle”, call on 2026-12-18, a note\. A yearly reminder 3 days before was added\./);
  const p = book(d).rows[0];
  assert.equal(p.gifts, 'A puzzle');
  assert.equal(p.last, '2026-12-18');
  assert.equal(readTimeline(d, 'mia-chen').length, 1);
  assert.equal((await post(w, `/people/save/${RUN}`, {})).status, 409);
});

test('Claude change edited before Save, ideas picked, a question answered, Cancel saves nothing', async () => {
  const runs = fakeRuns([
    { id: RUN, kind: 'people-ask', status: 'done', params: { text: 'Sam is 12 Jan', people: [{ id: 'sam-lee' }] } },
  ]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ change: { person: 'sam-lee', name: '', relation: '', birthday: '12 January', keep: '', note: '', gift: '', log: null } });
  const { d, w } = setup({ runs, people: `${OLD}| Sam Lee | friend | | | | |\n` });
  let r = await post(w, `/people/save/${RUN}`, { changed: '1', birthday: '13 January', remind: 'none', relation: '', keep: '', gift: '', note: '' });
  assert.equal(book(d).rows[0].birthday, '13 January');
  assert.equal(reminders(d), '');
  runs.list().push({ id: RUN2, kind: 'people-ask', status: 'done', params: { text: 'ideas', people: [] } });
  runs.files[`${RUN2}/result.json`] = JSON.stringify({ ideas: ['Chess clock', 'Climbing chalk'], person: 'sam-lee', intro: '' });
  r = await post(w, `/people/ideas/${RUN2}`, { idea: '1' });
  assert.match(decodeURIComponent(r.location), /Saved 1 gift idea for Sam Lee/);
  assert.equal(book(d).rows[0].gifts, 'Climbing chalk');

  const asks = fakeRuns([{ id: RUN, kind: 'people-ask', status: 'done', params: { text: 'Sam called', people: [] } }]);
  asks.files[`${RUN}/result.json`] = JSON.stringify({ ask: 'Which Sam?', choices: ['Sam Lee', 'Sam Ray'] });
  const s2 = setup({ runs: asks });
  r = await post(s2.w, `/people/answer/${RUN}`, { answer: 'Sam Lee' });
  assert.equal(r.location, `/people/ask/${RUN2}`);
  assert.match(asks.started[0].params.text, /Claude asked: Which Sam\?[\s\S]*The person answered: Sam Lee/);
  assert.equal(asks.started[0].params.asked, 1);

  const skip = fakeRuns([{ id: RUN, kind: 'people-ask', status: 'done', params: { text: 'x', people: [] } }]);
  skip.files[`${RUN}/result.json`] = JSON.stringify({ change: { person: '', name: 'Nobody Here', relation: '', birthday: '', keep: '', note: 'x', gift: '', log: null } });
  const s3 = setup({ runs: skip });
  r = await post(s3.w, `/people/skip/${RUN}`, {});
  assert.match(r.location, /Nothing%20was%20saved/);
  assert.equal(book(s3.d).rows.length, 0);
});

test('pages: tiles, reach out, everyone, person page with masked phone; module off answers with the off page', async () => {
  const people = '| Id | Name | Relation | Birthday | Keep in touch | Phone | Notes | Gift ideas | Last contact | Snoozed until |\n|---|---|---|---|---|---|---|---|---|---|\n'
    + '| sam | Sam Lee | Friend | 21 December 1990 | every month | +49 151 2345 6789 | mail sam@example.com | Chess clock | 2026-10-01 | |\n| rosa | Rosa Ray | Family | | none | | | | | |\n';
  const { d, runs } = setup({ people });
  const list = html(renderList(ctxOf(d, runs)).body);
  assert.match(list, /Birthdays in 30 days/);
  assert.match(list, /Time to reach out/);
  assert.match(list, /Birthday Monday/);
  assert.match(list, /turns 36/);
  assert.match(html(renderList(ctxOf(d, runs, { query: 'rel=family' })).body), /Rosa Ray/);
  assert.doesNotMatch(html(renderList(ctxOf(d, runs, { query: 'rel=family' })).body).split('id="everyone"')[1], /Sam Lee/);
  const one = html(renderPerson(ctxOf(d, runs, { params: { id: 'sam' } })).body);
  assert.match(one, /<span class="sens"><span>\+49 151 2345 6789<\/span><\/span>/);
  assert.match(one, /Chess clock/);
  const w = createPeopleWiring({ dataDir: d, getRuns: () => runs, today: () => TODAY, modules: () => ({ ...ALL_ON, people: false }), claudeReady: () => true });
  const r = await post(w, '/people/snooze/sam', {});
  assert.equal(r.status, 200);
  assert.equal(book(d).rows[0].snoozed, '');
});
