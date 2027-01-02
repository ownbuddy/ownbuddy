// Paste many jobs: the pages of a list (Reading, Review, Raise a score, Applying), the Ask box and the route.
// Stored lists and fake progress only; made-up companies. Nothing starts and nothing leaves the machine.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { startApp, get, makeTemp } from './helpers.mjs';
import { createPasteStore } from '../src/data/paste-store.mjs';
import { reportBreakdown, partsOf } from '../src/data/paste-gaps.mjs';
import { actions } from '../src/actions/paste-jobs.mjs';
import { oneClickForm } from '../src/pages/career-ai-forms.mjs';
import { render } from '../src/pages/paste.mjs';
import { LOW_REPORT } from './paste-gaps.test.mjs';

const ID = '20261219-120000-abcdef00';
const made = [];
after(() => { for (const r of made) rmSync(r, { recursive: true, force: true }); });
const B = reportBreakdown(LOW_REPORT);
const item = (i, company, title, extra = {}) => ({ i, title, company, location: 'Berlin', posted: '1 day ago', url: '', have: null, employerUrl: '', link: 'found', linkRun: '', score: 'done', scoreRun: '', value: 4.0, why: '', error: '', selected: false, apply: null, breakdown: null, ...extra });
const ITEMS = [
  item(0, 'Brightpay', 'Senior Backend Engineer', { value: 4.6, why: 'Payments work matches.' }),
  item(1, 'Nicely', 'Full Stack <b>Engineer</b>', { value: 3.4, why: 'Asks for Django.', breakdown: B }),
  item(2, 'Zalto', 'Data Engineer', { value: 2.6, breakdown: B }),
  item(3, 'Coinpath', 'Platform Engineer', { link: 'missing', score: 'pending', value: null }),
  item(4, 'Freshbox', 'Backend Engineer', { link: 'skipped', score: 'skipped', value: null, have: { where: 'Tracker', status: 'Applied', num: 2, date: '' } }),
  item(5, 'Lumen Data', 'Analyst', { link: 'closed', score: 'closed', value: null }),
];
const page = (list, { progress = [], query = '' } = {}) => {
  const ctx = { csrf: 'tok', params: { id: ID }, query: new URLSearchParams(query), paste: { run: { get: (id) => (id === ID ? list : null) }, apply: { progress: () => progress } } };
  return render(ctx).body.__html;
};
const list = (o = {}) => ({ id: ID, status: 'review', items: ITEMS, words: 'Brightpay first', orderNote: '', extra: 0, total: 6, ...o });

test('the Ask box is a textarea that posts to paste-jobs, with Speak and the hint', () => {
  const h = oneClickForm({ csrf: 'tok' }).__html;
  assert.match(h, /action="\/career\/do\/paste-jobs"/);
  assert.match(h, /<textarea[^>]*name="text"/);
  assert.match(h, /data-speak="one-click-text"/);
  assert.match(h, /"only remote"/);
  assert.match(h, /"top 5 only"/);
});

test('Review: groups, ticked good matches, why-low on every low job, the Unlikely tag only below 3.0, needs-link form, escaped text', () => {
  const h = page(list());
  assert.match(h, /Good matches/); assert.match(h, /Below 4\.0/); assert.match(h, /Needs the link/); assert.match(h, /Already have/); assert.match(h, /This posting is closed/);
  assert.match(h, /name="pick" value="0" form="paste-apply-form" checked/);
  assert.match(h, /name="pick" value="1" form="paste-apply-form"><span/); // below 4.0 is not ticked
  assert.equal((h.match(/Why is this low\?/g) || []).length, 2);
  assert.equal((h.match(/Unlikely to rise much/g) || []).length, 1);
  assert.match(h, /ring-s26/); assert.match(h, />Low</); assert.match(h, />Close</); assert.match(h, />Strong</);
  assert.match(h, /action="\/career\/do\/paste-link"[^]*name="i" value="3"[^]*name="url"/);
  assert.match(h, /action="\/career\/do\/paste-apply"/);
  assert.match(h, /name="words" maxlength="300" value="Brightpay first"/);
  assert.match(h, /questions? that affect 2 jobs/);
  assert.doesNotMatch(h, /<b>Engineer<\/b>/); assert.match(h, /&lt;b&gt;Engineer/);
  assert.doesNotMatch(h, / style=/);
  assert.match(h, /Tasks/); assert.match(h, /Home<\/a>/);
});

test('Reading: progress of each job and a refresh', () => {
  const h = page(list({ status: 'reading', items: [ITEMS[0], { ...ITEMS[3], link: 'running', score: 'pending' }] }));
  assert.match(h, /Reading your list/); assert.match(h, /Looking for the employer link/); assert.match(h, /http-equiv="refresh"/);
  assert.doesNotMatch(h, /paste-apply-form/);
});

test('Raise a score: the form matches what paste-gaps reads, with save ticked and the saved line', () => {
  const h = page(list(), { query: 'raise=1' });
  assert.match(h, /Raise a score/); assert.match(h, /Where the score comes from/);
  assert.match(h, /action="\/career\/do\/paste-gaps"/);
  assert.match(h, /name="save" value="1" checked/);
  assert.match(h, /name="more"/); assert.match(h, /data-speak="more-1"/);
  assert.match(h, /Skill I told Claude: /);
  const keys = [...h.matchAll(/name="q" value="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, B.questions.length);
  const f = new URLSearchParams({ id: ID, i: '1', save: '1', more: 'x' });
  for (const k of keys) { assert.ok(h.includes(`name="level:${k}" value="yes"`)); assert.ok(h.includes(`name="note:${k}"`)); f.append('q', k); f.set(`level:${k}`, 'little'); }
  const v = actions['paste-gaps'].validate(f);
  assert.deepEqual(Object.keys(v.args.answers).filter((k) => k !== '_more'), keys);
  assert.equal(v.args.save, true);
});

test('Raise a score after scoring again shows old to new', () => {
  const items = ITEMS.map((x) => (x.i === 1 ? { ...x, value: 4.2, prev: 3.4 } : x));
  const h = page(list({ items }), { query: 'raise=1' });
  assert.match(h, /3\.4<\/s>/); assert.match(h, /Moved to Good matches/);
  assert.match(page(list({ items })), /Raised from 3\.4/);
});

test('Applying: parts, sign in box, submit link, moves, pause and stop', () => {
  const step = (s) => ({ status: s });
  const jobs = {
    a: { status: 'filled', n: 42, steps: { cvSave: step('done'), coverSave: step('done'), fill: step('done') }, check: {} },
    b: { status: 'waiting', ask: 'login', formUrl: 'https://careers.example.com/in', steps: { cvSave: step('done'), coverSave: step('done') } },
  };
  const row = (i, key, status, jobId) => ({ i, title: ITEMS[i].title, company: ITEMS[i].company, apply: { status, jobId }, jobId, parts: key ? partsOf(jobs[key]) : null });
  const rows = [row(0, 'a', 'started', '20261219-130000-aaaaaaaa'), row(1, 'b', 'started', '20261219-130100-bbbbbbbb'), row(2, null, 'queued', ''), row(3, null, 'queued', '')];
  const l = list({ status: 'applying', orderNote: 'Highest score first; Brightpay first, as you asked.', paused: false });
  const h = page(l, { progress: rows });
  assert.match(h, /Highest score first; Brightpay first/);
  assert.match(h, /Tailored CV ready/); assert.match(h, /Review CV/); assert.match(h, /Review letter/); assert.match(h, /Form filled/);
  assert.match(h, /href="\/career\/applications\/42\/pdf\/cv" target="_blank" rel="noopener">Review CV/); // opens the file itself
  assert.match(h, /href="\/career\/applications\/42\/pdf\/cover" target="_blank"/);
  assert.match(h, /Waiting for your Submit/);
  assert.match(h, /href="\/career\/one-click\/20261219-130000-aaaaaaaa">Open and submit/);
  assert.match(h, /Needs sign in at careers\.example\.com/);
  assert.match(h, /never types passwords/); assert.match(h, /other jobs keep going/);
  assert.match(h, /name="dir" value="up"/); assert.match(h, /name="dir" value="down"/);
  assert.match(h, /action="\/career\/do\/paste-pause"/); assert.match(h, /Stop after this job/);
  assert.match(page({ ...l, paused: true }, { progress: rows }), /action="\/career\/do\/paste-resume"/);
  assert.match(h, /http-equiv="refresh"/);
});

test('the route: a stored list answers 200, an unknown or malformed id answers 404', async () => {
  const t = makeTemp(); made.push(t.base);
  const s = createPasteStore({ stateDir: join(t.dataDir, 'ui-state') });
  const l = s.create({ status: 'review', items: ITEMS, words: '' });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const ok = await get(app.port, `/career/paste/${l.id}`);
    assert.equal(ok.status, 200); assert.match(ok.body, /Good matches/); assert.match(ok.body, /href="\/static\/paste\.css"/);
    assert.equal((await get(app.port, '/career/paste/20261219-120000-abcdef99')).status, 404);
    assert.equal((await get(app.port, '/career/paste/abc')).status, 404);
    assert.equal((await get(app.port, '/static/paste.css')).status, 200);
  } finally { await app.close(); }
});

test('the Ask box links to pasted lists that are still open', () => {
  const h = oneClickForm({ csrf: 'tok', lists: [{ id: ID, status: 'review', items: [1, 2, 3] }, { id: '20261219-110000-abcdef01', status: 'done', items: [] }] }).__html;
  assert.match(h, new RegExp(`href="/career/paste/${ID}"`));
  assert.match(h, /Ready for your review/);
  assert.doesNotMatch(h, /abcdef01/);
});

test('A job started from a pasted list leads back to that list', async () => {
  const { pasteListOf } = await import('../src/pages/career-one-click.mjs');
  const id = '20261219-120000-abcdef12';
  const ctx = { paste: { run: { store: { list: () => [{ id, items: [{ i: 0, apply: { jobId: '20261219-130000-aaaaaaaa' } }] }] } } } };
  assert.equal(pasteListOf(ctx, '20261219-130000-aaaaaaaa'), `/career/paste/${id}`);
  assert.equal(pasteListOf(ctx, '20261219-130000-bbbbbbbb'), '');
  assert.equal(pasteListOf({}, 'x'), '');
});

test('Applying: a job that waits for the check is not called a sign in, and a stopped queue is not called finished', () => {
  const row = (i, o) => ({ i, title: ITEMS[i].title, company: ITEMS[i].company, apply: { status: 'started', jobId: '' }, jobId: '', parts: { cv: 'ready', cover: 'ready', form: 'pending', check: false, signIn: '', submit: false, stopped: '', status: 'waiting', ...o } });
  const h = page(list({ status: 'applying', order: [0, 1] }), { progress: [row(0, { check: true }), row(1, { check: true })] });
  assert.match(h, /2 waiting for your check\./);
  assert.doesNotMatch(h, /needs? a sign in/);
  const both = page(list({ status: 'applying', order: [0, 1] }), { progress: [row(0, { check: true }), row(1, { signIn: 'jobs.example.com' })] });
  assert.match(both, /1 waiting for your check\. 1 needs a sign in\./);
  const over = page(list({ status: 'done', order: [0, 1] }), { progress: [row(0, { status: 'stopped' }), row(1, { status: 'done' })] });
  assert.match(over, /The queue has ended\. 1 of 2 jobs was not finished\./);
  assert.match(page(list({ status: 'done', order: [0] }), { progress: [row(0, { status: 'done' })] }), /Every job in the queue is finished\./);
});

test('Reading: a scoring that waits for a free place says In line', () => {
  const items = [item(0, 'Brightpay', 'One', { score: 'running', scoreRun: 'a' }), item(1, 'Nicely', 'Two', { score: 'running', scoreRun: 'b' })];
  const runs = { get: (id) => ({ id, status: 'done' }), readFile: () => null, list: () => [{ id: 'a2', status: 'running', params: { postingRun: 'a' } }, { id: 'b2', status: 'queued', params: { postingRun: 'b' } }] };
  const h = render({ csrf: 'tok', runs, params: { id: ID }, query: new URLSearchParams(), paste: { run: { get: () => list({ status: 'reading', items }) }, apply: { progress: () => [] } } }).body.__html;
  assert.equal((h.match(/Scoring now/g) ?? []).length, 1);
  assert.equal((h.match(/In line/g) ?? []).length, 1);
});
