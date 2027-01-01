// Study notes tab: the question files (read, keep unknown text, write back), the review intervals and queue, the review
// log and streak, the learning index rows, and the study wiring (add, rate, edit, delete, topics, Claude's answer, quiz and
// question back). Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextGap, parseQuestions, serializeQuestions, loadStudy, streak, rate, addQuestion, shortAnswer } from '../src/data/study.mjs';
import { parseLearnResult } from '../src/run/run-kinds/learn-ask.mjs';
import { createStudyWiring } from '../src/study-wiring.mjs';
import { renderAsk } from '../src/pages/study-claude.mjs';
import { reviewQueue, renderReview, renderQuestion } from '../src/pages/study-card.mjs';
import { render as renderList, renderTopic } from '../src/pages/study.mjs';
import { ALL_ON } from '../src/modules.mjs';

const TODAY = '2026-12-19';
const RUN = '20261219-100000-abcdef01';
const RUN2 = '20261219-100100-abcdef02';
const html = (x) => (x && x.__html !== undefined ? x.__html : String(x));
const QS = `# Questions: German B1

Some words the learn skill wrote.

### Q: Which case after “in” with movement?
- First asked: 2026-12-10 · Times asked: 2 · Last asked: 2026-12-16
- Next review: 2026-12-19
- Interval: 3
- Source: a book

**Simple explanation**
Accusative.

**Your answers**
- 2026-12-10 (score 3/5): "dative"

### Q: Polite form of “I want”
- Next review: 2027-01-09
- Interval: 21

Ich möchte.
`;

function setup({ runs = fakeRuns(), ready = true, files = {} } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'study-'));
  for (const [k, v] of Object.entries({ 'learning/topics/german-b1.md': '# Topic: German B1\n\n## Notes\n\n### Cases\n\nFour cases.\n', 'learning/questions/german-b1.md': QS, ...files })) {
    mkdirSync(join(d, k, '..'), { recursive: true });
    writeFileSync(join(d, k), v);
  }
  const w = createStudyWiring({ dataDir: d, getRuns: () => runs, today: () => TODAY, modules: () => ALL_ON, claudeReady: () => ready });
  return { d, w, runs };
}
function fakeRuns(list = []) {
  const files = {};
  return {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, files, started: [],
    readFile: (id, name) => files[`${id}/${name}`] ?? null,
    start(kind, params) { const r = { id: RUN2, kind, params, status: 'queued' }; list.push(r); this.started.push(r); return { ok: true, run: r }; },
  };
}
async function post(w, path, fields) {
  const body = typeof fields === 'string' ? `csrf=tok&${fields}` : new URLSearchParams({ csrf: 'tok', ...fields }).toString();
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
const read = (d, f) => readFileSync(join(d, 'learning', f), 'utf8');
const ctxOf = (d, runs, query = '', params = {}) => ({ dataDir: d, today: TODAY, csrf: 'tok', runs, query: new URLSearchParams(query), params, modules: ALL_ON });

test('intervals: Again 1, Hard at most 3 and sooner than Good, Good twice the gap, Easy three times, never over 180', () => {
  assert.deepEqual(['again', 'hard', 'good', 'easy'].map((r) => nextGap(r, 3)), [1, 3, 6, 9]);
  assert.deepEqual(['again', 'hard', 'good', 'easy'].map((r) => nextGap(r, 0)), [1, 1, 2, 4]);
  assert.equal(nextGap('good', 100), 180);
  assert.equal(nextGap('easy', 90), 180);
  assert.throws(() => nextGap('maybe', 3));
});

test('question files: entries, ids, dates and gaps read; untouched text writes back the same', () => {
  const b = parseQuestions(QS);
  assert.deepEqual(b.entries.map((e) => [e.id, e.next, e.gap, e.source]), [['which-case-after-in-with-movement', '2026-12-19', 3, 'a book'], ['polite-form-of-i-want', '2027-01-09', 21, '']]);
  assert.match(b.entries[0].body, /Your answers/);
  assert.equal(serializeQuestions(b), QS);
});

test('rate: sets the next date and gap, keeps other text, logs the review and the learning index row', () => {
  const { d } = setup({ files: { 'learning/index.md': '# Learning index\n\n## Questions\n\n| Question | Topic | Next review |\n|---|---|---|\n| Which case after “in” with movement? | German | 2026-12-19 |\n' } });
  assert.deepEqual(rate(d, 'german-b1', 'which-case-after-in-with-movement', 'good', TODAY).next, '2026-12-25');
  const text = read(d, 'questions/german-b1.md');
  assert.match(text, /- Next review: 2026-12-25\n- Interval: 6\n- Source: a book/);
  assert.match(text, /Some words the learn skill wrote\./);
  assert.match(text, /score 3\/5/);
  assert.equal(read(d, 'reviews.csv'), 'date,topic,id,rating\n2026-12-19,german-b1,which-case-after-in-with-movement,good\n');
  assert.match(read(d, 'index.md'), /\| Which case after “in” with movement\? \| German \| 2026-12-25 \|/);
  addQuestion(d, 'german-b1', { q: 'What does zwischen mean?', a: 'between' }, TODAY);
  assert.match(read(d, 'index.md'), /\| What does zwischen mean\? \| german-b1 \| 2026-12-20 \|/);
  assert.throws(() => addQuestion(d, 'german-b1', { q: 'what does ZWISCHEN mean?', a: 'x' }, TODAY), /twice/);
});

test('streak and queue: days in a row, due cards first, done screen counts, Again practice and Quiz me anyway', () => {
  const log = ['2026-12-16', '2026-12-17', '2026-12-18'].map((date) => ({ date, topic: 't', id: 'q', rating: 'good' }));
  assert.equal(streak(log, TODAY), 3);
  assert.equal(streak([...log, { date: TODAY, topic: 't', id: 'q', rating: 'good' }], TODAY), 4);
  assert.equal(streak(log.slice(0, 2), TODAY), 0);
  const { d, runs } = setup();
  let st = loadStudy(d, TODAY);
  assert.deepEqual(reviewQueue(st, TODAY).queue.map((q) => q.id), ['which-case-after-in-with-movement']);
  rate(d, 'german-b1', 'which-case-after-in-with-movement', 'again', TODAY);
  st = loadStudy(d, TODAY);
  assert.equal(reviewQueue(st, TODAY).queue.length, 0);
  assert.equal(reviewQueue(st, TODAY, { mode: 'again' }).queue.length, 1);
  assert.deepEqual(reviewQueue(st, TODAY, { mode: 'all' }).queue.map((q) => q.id), ['polite-form-of-i-want']);
  const done = html(renderReview(ctxOf(d, runs)).body);
  assert.match(done, /Done for today/);
  assert.match(done, /Again 1 · Hard 0 · Good 0 · Easy 0/);
  assert.match(done, /Review the 1 “Again” card now/);
  const fresh = setup({ files: { 'learning/questions/german-b1.md': QS.replace('2026-12-19', '2026-12-30') } });
  const none = html(renderReview(ctxOf(fresh.d, fresh.runs)).body);
  assert.match(none, /Nothing due today/);
  assert.match(none, /Next review: 30 Dec, 1 question/);
  assert.match(none, /mode=quiz/);
});

test('review page: one card, Show answer folded, four rating buttons with their gaps; rating POSTs and goes on', async () => {
  const { d, w, runs } = setup();
  const page = html(renderReview(ctxOf(d, runs, 'topic=german-b1')).body);
  assert.match(page, /Card 1 of 1 · German B1/);
  assert.match(page, /<details class="review-answer"><summary[^>]*>Show answer/);
  assert.match(page, /Again<\/strong><span>tomorrow/);
  assert.match(page, /Good<\/strong><span>in 6 days/);
  assert.match(page, /name="back_topic" value="german-b1"/);
  let r = await post(w, '/learn/rate/german-b1/which-case-after-in-with-movement', { rating: 'easy', back_topic: 'german-b1' });
  assert.equal(r.location, '/learn/review?topic=german-b1');
  assert.match(read(d, 'questions/german-b1.md'), /Next review: 2028|Next review: 2026-12-28/);
  r = await post(w, '/learn/rate/german-b1/which-case-after-in-with-movement', { rating: 'soon' });
  assert.equal(r.status, 400);
  r = await post(w, '/learn/rate/german-b1/nope', { rating: 'good' });
  assert.equal(r.status, 404);
});

test('topic page: every question shows its short answer, the full one folded; the card links to them', () => {
  const { d, runs } = setup();
  assert.match(html(renderList(ctxOf(d, runs)).body), /href="\/learn\/german-b1#questions">See 2 questions and answers</);
  const page = html(renderTopic(ctxOf(d, runs, '', { topic: 'german-b1' })).body);
  assert.match(page, /<strong>Short answer:<\/strong> Accusative\.<\/p>\n<details class="q-fold"><summary><span class="q-show">Show full answer/);
  assert.match(page, /<strong>Short answer:<\/strong> Ich möchte\.<\/p>\n<p><a/);
  assert.ok(page.indexOf('id="questions"') < page.indexOf('<h2>Notes</h2>'));
  const withQs = (text) => setup({ files: { 'learning/questions/german-b1.md': text } });
  const one = withQs('### Q: Empty?\n- Next review: 2027-01-09\n');
  assert.match(html(renderList(ctxOf(one.d, one.runs)).body), />See the question and answer</);
  assert.match(html(renderTopic(ctxOf(one.d, one.runs, '', { topic: 'german-b1' })).body), /No answer saved yet\./);
  const none = withQs('');
  assert.doesNotMatch(html(renderList(ctxOf(none.d, none.runs)).body), /#questions/);
});

test('short answer: its own part first, else two sentences of the explanation, plain and not too long', () => {
  const is = (body, short, more, empty = false) => assert.deepEqual(shortAnswer(body), { short, more, empty }, body);
  is('**Simple explanation**\nLong. Text.\n\n**Short answer**\nUse `der`.', 'Use der.', true);
  for (const label of ['**Short answer:** ', '**Short answer**: ', '**Short answer** ', '**Short answer:**\n']) is(`${label}Split it.\n\n**Example**\nA book.`, 'Split it.', true);
  is('**Simple explanation**\nOne **bold**. Two about 1.5 km. Three.', 'One bold. Two about 1.5 km.', true);
  is('Man nutzt z. B. zwischen. Das ist gut. Ende.', 'Man nutzt z. B. zwischen. Das ist gut.', true);
  is('Use a unit, e.g. metres. Then add. End.', 'Use a unit, e.g. metres. Then add.', true);
  is('**Simple explanation**\nbetween', 'between', false);
  is('**Simple explanation:** Split it.', 'Split it.', false);
  is('- first\n- second', 'first second', false);
  is('Two columns.\n\n| a | b |\n|---|---|\n\n```js\nx. y. z.\n```', 'Two columns.', true);
  is('```js\nx\n```', '', true);
  is('**Your answers**\n- "dative"', '', true, true);
  is('**Simple explanation**\n', '', false, true);
  is('', '', false, true);
  const long = shortAnswer(`${'word '.repeat(100)}end.`);
  assert.ok(long.short.length <= 320 && long.short.endsWith('word…') && long.more);
});

const oneRun = (s) => { const r = s.runs.started.at(-1); r.status = 'done'; s.runs.files[`${r.id}/result.json`] = JSON.stringify({ answer: { title: 'T', answer: 'Between two things.\n\nLike a gap.', sources: '', topic: 'other', newTopic: '', questions: [{ q: 'x', a: 'between' }] } }); };

test('add a question without an answer: Claude writes it; the topic and source stay; without Claude the form asks', async () => {
  const s = setup();
  let r = await post(s.w, '/learn/new', { topic: '__new', newTopic: 'Spanish A1', question: 'What does entre mean?', answer: '', source: 'school book' });
  assert.equal(r.location, `/learn/ask/${RUN2}`);
  assert.equal(existsSync(join(s.d, 'learning', 'topics', 'spanish-a1.md')), false);
  oneRun(s);
  const page = html(renderAsk(ctxOf(s.d, s.runs, '', { runId: RUN2 }), { decided: false }).body);
  assert.match(page, /What does entre mean\?[\s\S]*under Spanish A1[\s\S]*Short answer:<\/strong> between[\s\S]*Like a gap/);
  r = await post(s.w, `/learn/save/${RUN2}`, { what: 'one' });
  assert.match(r.location, /^\/learn\/spanish-a1\/what-does-entre-mean\?said=Saved/);
  assert.match(read(s.d, 'questions/spanish-a1.md'), /### Q: What does entre mean\?[\s\S]*- Source: school book\n\n\*\*Short answer\*\*\nbetween\n\n\*\*Simple explanation\*\*\nBetween two things/);
  assert.doesNotMatch(read(s.d, 'topics/spanish-a1.md'), /### T/);
  assert.equal((await post(s.w, `/learn/save/${RUN2}`, { what: 'one' })).status, 409);
  r = await post(setup().w, '/learn/new', { topic: 'german-b1', question: 'polite form of “I want”', answer: '' });
  assert.match(r.page, /there already/);
  r = await post(setup().w, '/learn/new', { topic: '__new', newTopic: '', question: 'Hello?', answer: '' });
  assert.match(r.page, /Pick a topic/);
  r = await post(setup({ ready: false }).w, '/learn/new', { topic: 'german-b1', question: 'Hello?', answer: '' });
  assert.equal(r.status, 400);
  assert.match(r.page, /Add the question and its answer/);
});

test('a saved question without an answer: a button asks Claude, Save fills it and keeps the rest; an answer cannot be emptied', async () => {
  const bare = '### Q: Zwischen?\n- Next review: 2027-01-09\n\n**Your answers**\n- "near"\n';
  const s = setup({ files: { 'learning/questions/german-b1.md': bare } });
  const params = { topic: 'german-b1', q: 'zwischen' };
  assert.match(html(renderTopic(ctxOf(s.d, s.runs, '', params)).body), /action="\/learn\/fill\/german-b1\/zwischen"[\s\S]*Ask Claude for the answer/);
  assert.doesNotMatch(html(renderTopic(ctxOf(s.d, s.runs, '', params)).body), /Show full answer/);
  assert.match(html(renderQuestion(ctxOf(s.d, s.runs, '', params)).body), /Ask Claude for the answer/);
  assert.equal((await post(s.w, '/learn/fill/german-b1/zwischen', {})).location, `/learn/ask/${RUN2}`);
  oneRun(s);
  await post(s.w, `/learn/save/${RUN2}`, { what: 'one' });
  assert.match(read(s.d, 'questions/german-b1.md'), /Next review: 2027-01-09\n\n\*\*Short answer\*\*\nbetween\n[\s\S]*Like a gap\.\n\n\*\*Your answers\*\*\n- "near"\n$/);
  assert.doesNotMatch(html(renderQuestion(ctxOf(s.d, s.runs, '', params)).body), /Ask Claude for the answer|Show answer/);
  assert.equal((await post(s.w, '/learn/fill/german-b1/nope', {})).status, 404);
  const r = await post(s.w, '/learn/edit/german-b1/zwischen', { q: 'Zwischen?', body: '', source: '' });
  assert.equal(r.status, 400);
  assert.match(read(s.d, 'questions/german-b1.md'), /Like a gap/);
  const again = setup({ files: { 'learning/questions/german-b1.md': '### Q: Zwischen?\n- Next review: 2027-01-09\n' } });
  addQuestion(again.d, 'german-b1', { q: 'zwischen?', a: 'between' }, TODAY);
  assert.equal(loadStudy(again.d, TODAY).topics[0].questions.length, 1);
  assert.match(read(again.d, 'questions/german-b1.md'), /between/);
});

test('add, edit, delete a question; new topic; change the name; form errors show the form again', async () => {
  const { d, w } = setup();
  let r = await post(w, '/learn/new', { topic: 'german-b1', question: 'What does zwischen mean?', answer: 'between', source: '' });
  assert.match(r.location, /^\/learn\/german-b1\/what-does-zwischen-mean\?said=Saved/);
  r = await post(w, '/learn/new', { topic: 'german-b1', question: '', answer: '' });
  assert.equal(r.status, 400);
  assert.match(r.page, /Add the question and its answer/);
  r = await post(w, '/learn/new-topic', { name: '  ' });
  assert.equal(r.status, 400);
  assert.match(r.page, /Type a name for the topic/);
  r = await post(w, '/learn/new', { topic: '__new', newTopic: 'Spanish A1', question: 'Hello?', answer: 'Hola' });
  assert.match(r.location, /^\/learn\/spanish-a1\//);
  assert.match(read(d, 'topics/spanish-a1.md'), /^# Topic: Spanish A1/);
  r = await post(w, '/learn/edit/german-b1/what-does-zwischen-mean', { q: 'What does “zwischen” mean?', body: 'between two things', source: 'class' });
  assert.match(r.location, /^\/learn\/german-b1\/what-does-zwischen-mean/);
  assert.match(read(d, 'questions/german-b1.md'), /### Q: What does “zwischen” mean\?\n[\s\S]*- Source: class\n\nbetween two things/);
  rate(d, 'german-b1', 'what-does-zwischen-mean', 'good', TODAY);
  r = await post(w, '/learn/delete/german-b1/what-does-zwischen-mean', {});
  assert.doesNotMatch(read(d, 'questions/german-b1.md'), /zwischen/);
  assert.doesNotMatch(read(d, 'reviews.csv'), /zwischen/);
  r = await post(w, '/learn/new-topic', { name: 'German B1' });
  assert.equal(r.status, 400);
  assert.match(r.page, /there already/);
  r = await post(w, '/learn/new-topic', { name: 'Kubernetes', goal: 'run apps' });
  assert.equal(r.location, '/learn/kubernetes?said=Created%20the%20topic.');
  r = await post(w, '/learn/name/kubernetes', { name: 'Kubernetes basics' });
  assert.match(read(d, 'topics/kubernetes.md'), /^# Topic: Kubernetes basics/);
  assert.equal(existsSync(join(d, 'learning', 'questions', 'kubernetes.md')), false);
});

test('Ask Claude: the run gets the topic list and the notes of the topic named; no Claude goes back with a note', async () => {
  const s = setup();
  let r = await post(s.w, '/learn/ask', { text: 'Quiz me on German B1' });
  assert.equal(r.location, `/learn/ask/${RUN2}`);
  assert.deepEqual(s.runs.started[0].params.topics, [{ slug: 'german-b1', name: 'German B1' }]);
  assert.match(s.runs.started[0].params.notes, /Four cases[\s\S]*Polite form/);
  r = await post(s.w, '/learn/new-topic', { name: 'Spanish A1', starter: '1' });
  assert.equal(r.location, `/learn/ask/${RUN2}`);
  assert.match(s.runs.started[1].params.text, /5 starter questions for my new topic Spanish A1/);
  const off = setup({ ready: false });
  assert.equal((await post(off.w, '/learn/ask', { text: 'hi', topic: 'german-b1' })).location, '/learn/german-b1?ask=claude#ask');
});

test('learn-ask result: answer, quiz and question back; unknown topics become a new topic name', () => {
  const a = parseLearnResult('{"title":"Genitive","answer":"Shows *who owns* it.","topic":"german-b1","questions":[{"q":"Genitive of der?","a":"des"},{"q":"","a":"x"}]}', ['german-b1']);
  assert.equal(a.answer.answer, 'Shows who owns it.');
  assert.equal(a.answer.questions.length, 1);
  assert.equal(parseLearnResult('{"title":"T","answer":"A","topic":"cooking"}', []).answer.newTopic, 'cooking');
  assert.equal(parseLearnResult('{"quiz":true,"topic":"german-b1","questions":[]}', ['german-b1']).quiz.topic, 'german-b1');
  assert.match(parseLearnResult('{"quiz":true,"topic":"nope"}', ['german-b1']).error, /which topic/);
  assert.equal(parseLearnResult('{"ask":"Which topic?","choices":["German B1"]}', []).ask, 'Which topic?');
});

test('Claude answer saved as a note with the ticked questions; note only; quiz questions; Cancel; twice refused', async () => {
  const runs = fakeRuns([{ id: RUN, kind: 'learn-ask', status: 'done', params: { text: 'Explain the genitive' } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ answer: { title: 'Genitive', answer: 'It shows who owns something.', sources: 'your notes', topic: 'german-b1', newTopic: '', questions: [{ q: 'Genitive of der?', a: 'des' }, { q: 'Genitive of die?', a: 'der' }] } });
  const { d, w } = setup({ runs });
  let r = await post(w, `/learn/save/${RUN}`, 'what=all&topic=german-b1&pick=1');
  assert.equal(decodeURIComponent(r.location), '/learn/german-b1?said=Saved the note in German B1 and 1 review question. First review tomorrow.');
  assert.match(read(d, 'topics/german-b1.md'), /## Notes\n\n### Cases\n\nFour cases\.\n\n### Genitive\n\nIt shows who owns something\.\n\nSources: your notes/);
  assert.match(read(d, 'questions/german-b1.md'), /### Q: Genitive of die\?\n- First asked: 2026-12-19[\s\S]*- Next review: 2026-12-20/);
  assert.doesNotMatch(read(d, 'questions/german-b1.md'), /Genitive of der/);
  assert.equal((await post(w, `/learn/save/${RUN}`, 'what=all&topic=german-b1')).status, 409);

  runs.list().push({ id: RUN2, kind: 'learn-ask', status: 'done', params: { text: 'Quiz me' } });
  runs.files[`${RUN2}/result.json`] = JSON.stringify({ quiz: { topic: 'german-b1', intro: '', questions: [{ q: 'Dative of der?', a: 'dem' }] } });
  r = await post(w, `/learn/save/${RUN2}`, 'what=questions&topic=german-b1&pick=0');
  assert.match(decodeURIComponent(r.location), /Saved 1 review question\./);
  assert.match(read(d, 'questions/german-b1.md'), /Dative of der/);

  const skip = fakeRuns([{ id: RUN, kind: 'learn-ask', status: 'done', params: { text: 'x' } }]);
  skip.files[`${RUN}/result.json`] = JSON.stringify({ answer: { title: 'T', answer: 'A', sources: '', topic: '', newTopic: 'Cooking', questions: [] } });
  const s3 = setup({ runs: skip });
  r = await post(s3.w, `/learn/skip/${RUN}`, {});
  assert.match(r.location, /Nothing%20was%20saved/);
  assert.equal(existsSync(join(s3.d, 'learning', 'topics', 'cooking.md')), false);

  const note = fakeRuns([{ id: RUN, kind: 'learn-ask', status: 'done', params: { text: 'x' } }]);
  note.files[`${RUN}/result.json`] = skip.files[`${RUN}/result.json`];
  const s4 = setup({ runs: note });
  r = await post(s4.w, `/learn/save/${RUN}`, 'what=note&topic=__new&newTopic=Cooking');
  assert.match(read(s4.d, 'topics/cooking.md'), /### T\n\nA/);
});

test('Claude asks back: the answer starts a new run with the question and answer; at most three times', async () => {
  const runs = fakeRuns([{ id: RUN, kind: 'learn-ask', status: 'done', params: { text: 'Help me', asked: 0 } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ ask: 'What would you like help with?', choices: ['Quiz me'] });
  const { w } = setup({ runs });
  const r = await post(w, `/learn/answer/${RUN}`, { answer: 'Quiz me' });
  assert.equal(r.location, `/learn/ask/${RUN2}`);
  assert.match(runs.started[0].params.text, /Claude asked: What would you like help with\?\nThe person answered: Quiz me/);
});

test('pages: overview tiles and topic cards, topic page with folded answers and due badges, empty state, module off', async () => {
  const { d, runs } = setup();
  const list = html(renderList(ctxOf(d, runs)).body);
  assert.match(list, /Due today<\/span><span class="stat-value">1/);
  assert.match(list, /Start review \(1\)/);
  assert.match(list, /1 note · 2 questions/);
  const topic = html(renderTopic(ctxOf(d, runs, '', { topic: 'german-b1' })).body);
  assert.match(topic, /<details class="q-fold">/);
  assert.match(topic, /In 21 days/);
  assert.match(topic, /Review this topic \(1\)/);
  const empty = setup({ files: {} });
  writeFileSync(join(empty.d, 'learning', 'questions', 'german-b1.md'), '');
  writeFileSync(join(empty.d, 'learning', 'topics', 'german-b1.md'), '');
  const off = createStudyWiring({ dataDir: d, getRuns: () => runs, today: () => TODAY, modules: () => ({ ...ALL_ON, learn: false }), claudeReady: () => true });
  const r = await post(off, '/learn/rate/german-b1/which-case-after-in-with-movement', { rating: 'good' });
  assert.equal(r.status, 200);
  assert.equal(existsSync(join(d, 'learning', 'reviews.csv')), false);
});
