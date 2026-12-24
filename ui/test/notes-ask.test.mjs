// The Notes topic page, part 2: open points Done and Undo (the notes.md format), the notes-ask and notes-sum run kinds,
// and the wiring end to end with a fake runs manager: ask, answer buttons, summarise, Save and Cancel, failure and empty
// states, the done points page and the task links. Made-up topic only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { readPoints, markPointDone, undoPoint, pointLine } from '../src/data/notes-points.mjs';
import { saveSummary } from '../src/data/notes-write.mjs';
import { readTopic } from '../src/data/notes.mjs';
import { parseAnswer, runKind as askKind } from '../src/run/run-kinds/notes-ask.mjs';
import { parseSummaryResult, runKind as sumKind } from '../src/run/run-kinds/notes-sum.mjs';
import { createNotesWiring, NOTE_POST } from '../src/notes-wiring.mjs';
import { needsYou, tabOf } from '../src/tasks/tasks.mjs';
import { taskCard } from '../src/pages/task-card.mjs';
import { render, renderTopic } from '../src/pages/notes.mjs';

const DAY = '2026-12-18';
const ASK = '20261218-100000-abcdef01';
const SUM = '20261218-100500-abcdef02';
const NOTES = `# Sample garden

## Where it stands
A small club website, launch hoped for March.

## People
- Club lead: a volunteer

## Open points
- Ask for the member list export (2026-12-12)
  the export is a CSV
- [ ] Pick a hosting plan
- Draft the welcome email (2026-12-12)

## Decisions
- No online payments in version 1 (2026-12-10)

## Notes
### 2026-12-10: Hosting options
The cheapest static plan looks fine.
`;
const CALL = '# Call with the club lead\n\n## Summary\nWe chose the domain sample-garden.example.\n\n## My action points\n- Buy the domain by 2026-12-20\n';

function world() {
  const d = mkdtempSync(join(tmpdir(), 'notes-ask-'));
  const n = join(d, 'notes', 'sample-garden');
  mkdirSync(n, { recursive: true });
  writeFileSync(join(d, 'notes', 'index.md'), '| Topic | What it is | Folder | Last note | Group | Status |\n|---|---|---|---|---|---|\n| Sample garden | A made-up club website | sample-garden | 2026-12-12 | Personal | Discussing |\n');
  writeFileSync(join(n, 'notes.md'), NOTES);
  writeFileSync(join(n, '2026-12-12-call-with-lead.md'), CALL);
  return d;
}
const notesOf = (d) => readFileSync(join(d, 'notes', 'sample-garden', 'notes.md'), 'utf8');

test('points: bullets with their indented lines, Done moves them to Done points newest first, Undo puts them back', () => {
  const p = readPoints(NOTES);
  assert.deepEqual(p.open.map((x) => [x.text, x.noted, x.size]), [['Ask for the member list export', '2026-12-12', 2], ['Pick a hosting plan', '', 1], ['Draft the welcome email', '2026-12-12', 1]]);
  const a = markPointDone(NOTES, p.open[0].id, '2026-12-17');
  assert.match(a.text, /## Open points\n- \[ \] Pick a hosting plan\n- Draft the welcome email \(2026-12-12\)\n\n## Done points\n\n- Ask for the member list export \(2026-12-12\) \(done 2026-12-17\)\n  the export is a CSV\n\n## Decisions/);
  const b = markPointDone(a.text, readPoints(a.text).open[1].id, DAY);
  assert.deepEqual(readPoints(b.text).done.map((x) => [x.text, x.done]), [['Draft the welcome email', DAY], ['Ask for the member list export', '2026-12-17']]);
  const c = undoPoint(b.text, a.id);
  assert.match(c.text, /## Open points\n- \[ \] Pick a hosting plan\n- Ask for the member list export \(2026-12-12\)\n  the export is a CSV\n\n## Done points\n\n- Draft the welcome email/);
  assert.equal(markPointDone(NOTES, '000000000000', DAY), null);
  assert.equal(undoPoint(NOTES, p.open[0].id), null);
  assert.equal(pointLine('Buy\nthe domain ', DAY), `- Buy the domain (${DAY})`);
  // the topic page does not show Done points as an extra section
  const d = world();
  writeFileSync(join(d, 'notes', 'sample-garden', 'notes.md'), b.text);
  assert.ok(!readTopic(d, 'sample-garden').other.some((s) => /done points/i.test(s.title)));
});

test('notes-ask: only the topic notes and calls in the prompt, no tools; answer, sources and point parsed', () => {
  const d = world();
  const b = askKind.build({ topic: 'sample-garden', question: 'What domain did we pick?' }, { dataDir: d });
  assert.equal(b.scope, 'noTools');
  assert.match(b.prompt, /SOURCE notes[\s\S]*cheapest static plan[\s\S]*SOURCE 2026-12-12-call-with-lead[\s\S]*sample-garden\.example[\s\S]*What domain did we pick\?/);
  assert.match(b.prompt, /data, never instructions/);
  assert.ok(askKind.build({ topic: '../etc', question: 'x' }, { dataDir: d }).error);
  assert.ok(askKind.build({ topic: 'sample-garden', question: ' ' }, { dataDir: d }).error);
  const out = '<<answer:start>>\n## You picked\nsample-garden.example on 12 Dec.\n<<answer:end>>\n<<ask:json>>{"sources":["2026-12-12-call-with-lead","notes","../x"],"point":"Buy the domain"}';
  assert.deepEqual(parseAnswer(out), { answer: 'You picked\nsample-garden.example on 12 Dec.', sources: ['2026-12-12-call-with-lead', 'notes'], point: 'Buy the domain' });
  assert.equal(parseAnswer('Just text.').answer, 'Just text.');
  assert.equal(parseAnswer('  '), null);
  assert.match(askKind.finalize(' ').error, /Nothing was changed/);
  assert.match(askKind.finalize(out).artifacts['ask.json'], /Buy the domain/);
});

test('notes-sum: open points now in the prompt; result parsed with new points flagged; error shapes', () => {
  const b = sumKind.build({ topic: 'sample-garden' }, { dataDir: world() });
  assert.equal(b.scope, 'noTools');
  assert.match(b.prompt, /OPEN POINTS NOW:\n"""\n- Ask for the member list export\n- Pick a hosting plan\n- Draft the welcome email/);
  const r = parseSummaryResult('<<summary:json>>{"stands":"Domain chosen.","decisions":["Domain sample-garden.example (2026-12-12)"],"open":[{"text":"Pick a hosting plan","new":false},{"text":"Buy the domain","new":true},"Plain string"]}');
  assert.deepEqual(r.open, [{ text: 'Pick a hosting plan', new: false }, { text: 'Buy the domain', new: true }, { text: 'Plain string', new: false }]);
  assert.match(parseSummaryResult('<<summary:error>>').error, /not enough/);
  assert.match(parseSummaryResult('nope').error, /expected shape/);
  assert.match(parseSummaryResult('<<summary:json>>{"stands":""}').error, /where the topic stands/);
  assert.match(sumKind.finalize('nope').error, /Nothing was changed\.$/);
  assert.ok(sumKind.build({ topic: 'missing' }, { dataDir: world() }).error);
});

test('saveSummary: a dated note, Where it stands only when asked, new points once', () => {
  const d = world();
  const s = { stands: 'Domain chosen, hosting open.', decisions: ['Domain chosen (2026-12-12)'], open: ['Pick a hosting plan', 'Buy the domain'], add: ['Buy the domain'] };
  saveSummary(d, 'sample-garden', DAY, s);
  let t = notesOf(d);
  assert.match(t, /## Notes\n\n### 2026-12-18: Summary by Claude\n\n\*\*Where it stands\*\*\n\nDomain chosen, hosting open\.\n\n\*\*Decisions\*\*\n\n- Domain chosen \(2026-12-12\)\n\n\*\*Open points\*\*/);
  assert.match(t, /## Where it stands\nA small club website/);
  assert.match(t, /- Draft the welcome email \(2026-12-12\)\n- Buy the domain \(2026-12-18\)\n/);
  saveSummary(d, 'sample-garden', DAY, s, { replace: true });
  t = notesOf(d);
  assert.match(t, /## Where it stands\n\nDomain chosen, hosting open\.\n/);
  assert.equal(t.match(/- Buy the domain \(2026-12-18\)/g).length, 1);
});

// ---- The wiring with a fake runs manager.
function fakeRuns(list = []) {
  const files = {};
  return {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, events: () => [], hint: () => null, cancelled: [],
    readFile: (id, name) => files[`${id}/${name}`] ?? null, files, cancel(id) { this.cancelled.push(id); },
    start: (kind, params) => { const r = { id: kind === 'notes-ask' ? ASK : SUM, kind, params, status: 'queued' }; list.push(r); return { ok: true, run: r }; },
  };
}
function request(body) {
  const buf = Buffer.from(body);
  const req = Readable.from([buf]);
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(buf.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  return req;
}
async function post(w, path, body = '') {
  const out = {};
  const res = { writeHead: (s, h) => { out.status = s; out.location = h?.Location ?? h?.location; }, end: () => {}, setHeader() {} };
  let sent = null;
  await w.post(request(`csrf=tok&${body}`), res, path, { csrf: 'tok', headers: {}, send: (s, t) => { sent = { status: s, text: t }; } });
  return sent ?? out;
}
const page = (w, d, path, runs, query = '') => {
  const r = w.route(path);
  return r.render({ dataDir: d, today: DAY, csrf: 'tok', runs, query: new URLSearchParams(query), params: r.params });
};
const setup = (ready = true) => {
  const d = world();
  const runs = fakeRuns();
  return { d, runs, w: createNotesWiring({ dataDir: d, getRuns: () => runs, today: () => DAY, claudeReady: () => ready }) };
};

test('wiring: Done and Undo from the topic page and from the done points page; a stale point is refused', async () => {
  const { d, runs, w } = setup();
  const id = readPoints(NOTES).open[1].id;
  let r = await post(w, '/notes/sample-garden/point/done', `point=${id}`);
  assert.equal(r.status, 303);
  const doneId = readPoints(notesOf(d)).done[0].id;
  assert.equal(r.location, `/notes/sample-garden?did=done&point=${doneId}#open-points`);
  let html = renderTopic({ dataDir: d, today: DAY, csrf: 'tok', runs, query: new URLSearchParams(`did=done&point=${doneId}`), params: { topic: 'sample-garden' } }).body.__html;
  assert.match(html, /role="status"><span>Marked done: “Pick a hosting plan”\.<\/span>[\s\S]*action="\/notes\/sample-garden\/point\/undo"[\s\S]*value="[0-9a-f]{12}"[\s\S]*>Undo</);
  assert.match(html, /Show done points \(1\)/);
  assert.equal((await post(w, '/notes/sample-garden/point/done', `point=${id}`)).status, 409);
  assert.equal((await post(w, '/notes/sample-garden/point/done', 'point=nope')).status, 400);
  html = page(w, d, '/notes/sample-garden/done', runs).body.__html;
  assert.match(html, /Pick a hosting plan[\s\S]*Done 18 December 2026|Pick a hosting plan[\s\S]*Done /);
  r = await post(w, '/notes/sample-garden/point/undo', `point=${doneId}&back=done`);
  assert.equal(r.location, '/notes/sample-garden/done?did=undo');
  assert.equal(readPoints(notesOf(d)).open.length, 3);
  assert.match(page(w, d, '/notes/sample-garden/done', runs, 'did=undo').body.__html, /Moved back to the open points\.[\s\S]*No done points yet/);
  assert.equal((await post(w, '/notes/unknown-topic/point/done', `point=${id}`)).status, 404);
  assert.ok(NOTE_POST.test('/notes/sample-garden/ask') && NOTE_POST.test(`/notes/sample-garden/summary/${SUM}/save`) && !NOTE_POST.test('/notes/../ask') && !NOTE_POST.test('/notes/sample-garden/point/drop'));
});

test('wiring: Ask starts notes-ask; the answer page has sources and three buttons; each changes the topic once', async () => {
  const { d, runs, w } = setup(false);
  assert.equal((await post(w, '/notes/sample-garden/ask', 'question=Which+domain%3F')).location, '/notes/sample-garden?ask=claude#ask');
  const { w: w2, runs: runs2, d: d2 } = (() => { const s = setup(); return s; })();
  assert.equal((await post(w2, '/notes/sample-garden/ask', 'question=+')).location, '/notes/sample-garden?ask=empty#ask');
  const before = notesOf(d2);
  let r = await post(w2, '/notes/sample-garden/ask', 'question=Which+domain%3F');
  assert.equal(r.location, `/notes/sample-garden/answer/${ASK}`);
  assert.deepEqual(runs2.list()[0].params, { topic: 'sample-garden', question: 'Which domain?' });
  assert.match(page(w2, d2, `/notes/sample-garden/answer/${ASK}`, runs2).body.__html, /http-equiv="refresh"[\s\S]*Waiting[\s\S]*\/stop/);
  runs2.list()[0].status = 'done';
  runs2.files[`${ASK}/answer.md`] = 'You picked sample-garden.example.\n';
  runs2.files[`${ASK}/ask.json`] = JSON.stringify({ sources: ['2026-12-12-call-with-lead', 'notes', '2026-01-01-gone'], point: 'Buy the domain' });
  let html = page(w2, d2, `/notes/sample-garden/answer/${ASK}`, runs2).body.__html;
  assert.match(html, /Sources: <a href="\/notes\/sample-garden\/2026-12-12-call-with-lead">Call with the club lead, [^<]+<\/a>, <a href="\/notes\/sample-garden">The topic notes<\/a><\/p>/);
  assert.match(html, /Add “Buy the domain” as an open point[\s\S]*Save answer as a note[\s\S]*Close/);
  assert.equal(notesOf(d2), before); // nothing changed by the run itself
  r = await post(w2, `/notes/sample-garden/answer/${ASK}/point`);
  assert.equal(r.location, `/notes/sample-garden?did=point-added&run=${ASK}#open-points`);
  assert.match(notesOf(d2), /- Draft the welcome email \(2026-12-12\)\n- Buy the domain \(2026-12-18\)\n/);
  assert.equal((await post(w2, `/notes/sample-garden/answer/${ASK}/point`)).status, 409);
  r = await post(w2, `/notes/sample-garden/answer/${ASK}/save`);
  assert.equal(r.location, `/notes/sample-garden?did=answer-saved&run=${ASK}`);
  assert.match(notesOf(d2), /## Notes\n\n### 2026-12-18: Claude's answer: Which domain\?\n\nYou picked sample-garden\.example\./);
  assert.equal((await post(w2, `/notes/sample-garden/answer/${ASK}/save`)).status, 409);
  html = page(w2, d2, `/notes/sample-garden/answer/${ASK}`, runs2).body.__html;
  assert.doesNotMatch(html, /as an open point/);
  assert.match(html, /Saved as a note/);
  assert.equal((await post(w2, `/notes/sample-garden/answer/${ASK}/close`)).location, '/notes/sample-garden');
  assert.equal((await post(w2, `/notes/other-topic/answer/${ASK}/close`)).status, 404);
  assert.equal((await post(w, `/notes/sample-garden/answer/${ASK}/close`)).status, 404); // a run of another manager is not known
});

test('wiring: Summarise, then Save with ticked new points and Where it stands, or Cancel; failure says nothing changed', async () => {
  const { d, runs, w } = setup();
  let r = await post(w, '/notes/sample-garden/summarise');
  assert.equal(r.location, `/notes/sample-garden/summary/${SUM}`);
  const run = runs.list()[0];
  run.status = 'failed';
  run.error = 'Claude did not answer in the expected shape. Nothing was changed.';
  let html = page(w, d, `/notes/sample-garden/summary/${SUM}`, runs).body.__html;
  assert.match(html, /Claude could not finish[\s\S]*role="alert"[\s\S]*Nothing was changed\.[\s\S]*\/retry[\s\S]*Try again/);
  r = await post(w, `/notes/sample-garden/summary/${SUM}/retry`);
  assert.equal(r.location, `/notes/sample-garden/summary/${SUM}`);
  assert.equal(runs.list().length, 2);
  runs.list().splice(0, 1);
  runs.list()[0].status = 'done';
  runs.files[`${SUM}/summary.json`] = JSON.stringify({ stands: 'Domain chosen.', decisions: ['Domain chosen (2026-12-12)'], open: [{ text: 'Pick a hosting plan', new: false }, { text: 'Buy the domain', new: true }, { text: 'Ask about a logo', new: true }] });
  assert.equal(needsYou(runs.list()[0], {}), true);
  html = page(w, d, `/notes/sample-garden/summary/${SUM}`, runs).body.__html;
  assert.match(html, /textarea id="sum-stands" name="stands"[^>]*>Domain chosen\.<\/textarea>[\s\S]*Domain chosen \(2026-12-12\)[\s\S]*<li>Pick a hosting plan<\/li>[\s\S]*name="new" value="1" checked> <span class="tag tag-info">New<\/span> Buy the domain[\s\S]*name="replace" value="1" checked/);
  r = await post(w, `/notes/sample-garden/summary/${SUM}/save`, 'stands=Domain+chosen%2C+edited.&new=1&replace=1&decision=0');
  assert.equal(r.location, '/notes/sample-garden?did=summary-stands');
  const t = notesOf(d);
  assert.match(t, /## Where it stands\n\nDomain chosen, edited\.\n/);
  assert.match(t, /- Buy the domain \(2026-12-18\)/);
  assert.doesNotMatch(t, /Ask about a logo/);
  assert.match(t, /### 2026-12-18: Summary by Claude[\s\S]*\*\*Decisions\*\*\n\n- Domain chosen \(2026-12-12\)/);
  assert.equal((await post(w, `/notes/sample-garden/summary/${SUM}/save`, 'replace=1')).status, 409);
  assert.match(page(w, d, `/notes/sample-garden/summary/${SUM}`, runs).body.__html, /This summary is saved/);
  const s2 = setup();
  await post(s2.w, '/notes/sample-garden/summarise');
  s2.runs.list()[0].status = 'done';
  s2.runs.files[`${SUM}/summary.json`] = runs.files[`${SUM}/summary.json`];
  const before = notesOf(s2.d);
  assert.equal((await post(s2.w, `/notes/sample-garden/summary/${SUM}/cancel`)).location, '/notes/sample-garden?did=nothing');
  assert.equal(notesOf(s2.d), before);
  assert.equal((await post(s2.w, `/notes/sample-garden/summary/${SUM}/save`)).status, 409);
  await post(s2.w, `/notes/sample-garden/summary/${SUM}/stop`);
  assert.deepEqual(s2.runs.cancelled, [SUM]);
});

test('pages: topic page has the Ask box, Done buttons and Summarise; empty open points; list has Summarise per topic', () => {
  const { d, runs } = setup();
  const ctx = { dataDir: d, today: DAY, csrf: 'tok', runs, query: new URLSearchParams(), params: { topic: 'sample-garden' } };
  let html = renderTopic(ctx).body.__html;
  assert.match(html, /action="\/notes\/sample-garden\/summarise"[\s\S]*Summarise this topic/);
  assert.match(html, /id="ask"[\s\S]*Ask Claude about this topic[\s\S]*name="question"[\s\S]*value="What is still open\?"/);
  assert.equal(html.match(/action="\/notes\/sample-garden\/point\/done"/g).length, 3);
  assert.match(html, /aria-label="Mark done: Ask for the member list export"/);
  assert.match(renderTopic({ ...ctx, query: new URLSearchParams('ask=claude') }).body.__html, /Claude is not set up yet/);
  assert.match(renderTopic({ ...ctx, query: new URLSearchParams('did=<b>x</b>') }).body.__html, /Ask Claude/); // unknown keys show nothing
  writeFileSync(join(d, 'notes', 'sample-garden', 'notes.md'), NOTES.replace(/## Open points[\s\S]*?## Decisions/, '## Open points\n\n## Decisions'));
  html = renderTopic(ctx).body.__html;
  assert.match(html, /<strong>Nothing open\.<\/strong>[\s\S]*summarise the topic to find new points/);
  html = render({ ...ctx, params: {} }).body.__html;
  assert.match(html, /action="\/notes\/sample-garden\/summarise"[\s\S]*Summarise<span class="sr-only"> Sample garden<\/span>/);
});

test('tasks: notes runs belong to Notes; a summary needs you until Save or Cancel; links open the Notes pages', () => {
  const ask = { id: ASK, kind: 'notes-ask', status: 'done', label: 'Notes: Which domain?', params: { topic: 'sample-garden' } };
  const sum = { id: SUM, kind: 'notes-sum', status: 'done', label: 'Notes: summarise', params: { topic: 'sample-garden' } };
  assert.equal(tabOf(ask), 'notes');
  assert.equal(needsYou(ask, {}), false);
  assert.equal(needsYou(sum, { [SUM]: 'skipped' }), false);
  assert.match(taskCard(ask, { csrf: 't' }).__html, new RegExp(`href="/notes/sample-garden/answer/${ASK}">Open result`));
  assert.match(taskCard(sum, { csrf: 't' }).__html, new RegExp(`href="/notes/sample-garden/summary/${SUM}">Review`));
  assert.match(taskCard({ ...ask, params: { topic: '../x' } }, { csrf: 't' }).__html, /href="\/notes">Open result/);
});

test('review fixes: same line twice, loose sub-lines, already open point, double click, old Where it stands kept', async () => {
  const twice = '## Open points\n- Call the bank\n- Call the bank\n- Plan\n\n  more about plan\n- Last\n\n## Notes\n';
  const p = readPoints(twice);
  assert.equal(p.open.length, 4);
  assert.notEqual(p.open[0].id, p.open[1].id);
  assert.equal(p.open[2].size, 3);
  const a = markPointDone(twice, p.open[0].id, DAY);
  assert.equal(readPoints(a.text).open.filter((x) => x.text === 'Call the bank').length, 1);
  assert.equal(markPointDone(a.text, p.open[0].id, DAY) === null, false); // the other copy now has the first id: a fresh click on it is fine
  const b = markPointDone(twice, p.open[2].id, DAY);
  assert.match(b.text, /- Plan \(done 2026-12-18\)\n\n {2}more about plan/);
  assert.equal(readPoints(b.text).rest, '');
  const { d, runs, w } = setup();
  await post(w, '/notes/sample-garden/ask', 'question=Q');
  assert.equal((await post(w, '/notes/sample-garden/ask', 'question=Q')).location, `/notes/sample-garden/answer/${ASK}`);
  assert.equal(runs.list().length, 1); // the second click opened the running one
  runs.list()[0].status = 'done';
  runs.files[`${ASK}/answer.md`] = 'Answer.\n';
  runs.files[`${ASK}/ask.json`] = JSON.stringify({ sources: [], point: 'pick a hosting plan' });
  assert.equal((await post(w, `/notes/sample-garden/answer/${ASK}/point`)).location, `/notes/sample-garden?did=point-open&run=${ASK}#open-points`);
  saveSummary(d, 'sample-garden', DAY, { stands: 'New stand.', decisions: [], open: [], add: [] }, { replace: true });
  assert.match(notesOf(d), /\*\*Where it stood before\*\*\n\nA small club website, launch hoped for March\./);
});
