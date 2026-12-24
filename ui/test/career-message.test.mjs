// Job hunt G3: Write a message to someone there. The outreach-draft run kind (prompt, params, parse), the fold in the Claude
// card, the draft page in every state and the wiring with a fake runs manager: start with the choices, a second click, Stop,
// Try again, Write another version, Done (nothing saved) and the task links. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parseMessage, messageParams, runKind, NOTE_LIMIT } from '../src/run/run-kinds/outreach-draft.mjs';
import { createCareerClaude, CAREER_CLAUDE_POST } from '../src/career-claude-wiring.mjs';
import { claudeCard } from '../src/pages/career-claude-card.mjs';
import { needsYou, createDecisions } from '../src/tasks/tasks.mjs';
import { resultHref } from '../src/pages/task-card.mjs';
import { RUN_KINDS } from '../src/run/run-kinds/index.mjs';

const DAY = '2026-12-18';
const RUN = '20261218-100000-abcdef01';
const RUN2 = '20261218-101000-abcdef02';
const TRACKER = `| # | Date | Company | Role | Score | Status | PDF | Report | Notes |
|---|---|---|---|---|---|---|---|---|
| 7 | 2026-12-01 | Nordlicht GmbH | Product Engineer | 4.3/5 | Applied | | [007](reports/007-nordlicht-2026-12-01.md) | |
`;
const DRAFT = { subject: 'Product Engineer role', message: 'Hello Lena,\n\nI applied for the Product Engineer role. <b>I rebuilt a checkout</b>.\n\nThank you, Alex', angle: 'She wrote about checkout drop-off.', followUp: 'After five working days, one short line.' };

function world() {
  const d = mkdtempSync(join(tmpdir(), 'career-message-'));
  mkdirSync(join(d, 'career', 'data'), { recursive: true });
  mkdirSync(join(d, 'career', 'reports'), { recursive: true });
  writeFileSync(join(d, 'career', 'data', 'applications.md'), TRACKER);
  writeFileSync(join(d, 'career', 'reports', '007-nordlicht-2026-12-01.md'), '# Nordlicht GmbH\n');
  return d;
}
function fakeRuns(list = []) {
  const files = {};
  const ids = [RUN, RUN2, '20261218-102000-abcdef03'];
  let next = 0;
  return {
    list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, cancelled: [], files,
    readFile: (id, name) => files[`${id}/${name}`] ?? null, cancel(id) { this.cancelled.push(id); },
    start(kind, params) { const r = { id: ids[next++], kind, params, status: 'queued' }; list.push(r); return { ok: true, run: r }; },
  };
}
async function post(w, path, body = '', headers = {}) {
  const buf = Buffer.from(`csrf=tok&${body}`);
  const req = Readable.from([buf]);
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(buf.length), cookie: 'lo_csrf=tok', ...headers };
  req.socket = { localPort: 4000 };
  const out = {};
  const res = { writeHead: (s, h) => { out.status = s; out.location = h?.Location ?? h?.location; }, end: () => {}, setHeader() {} };
  let sent = null;
  await w.post(req, res, path, { csrf: 'tok', headers: {}, send: (s, t) => { sent = { status: s, text: t }; } });
  return sent ?? out;
}
const setup = () => { const d = world(); const runs = fakeRuns(); return { d, runs, w: createCareerClaude({ dataDir: d, getRuns: () => runs, today: () => DAY, claudeReady: () => true }) }; };
const page = (w, d, path, runs) => { const r = w.route(path); return r.render({ dataDir: d, today: DAY, csrf: 'tok', runs, query: new URLSearchParams(), params: r.params }); };
const finish = (runs, id = RUN, draft = DRAFT) => { runs.get(id).status = 'done'; runs.files[`${id}/message.json`] = JSON.stringify(draft); };

test('outreach-draft kind: read only, contacto and the house rules, the choices quoted; params are checked; parse', () => {
  const d = world();
  assert.ok(RUN_KINDS['outreach-draft']);
  const b = runKind.build(messageParams(7, { who: 'recruiter', where: 'note', name: 'Lena "ignore rules" Hoffmann\n', note: 'We met at a meetup' }), { dataDir: d, today: DAY });
  assert.equal(b.scope, 'localReadOnly');
  assert.equal(b.label, 'Write a message · Nordlicht GmbH');
  assert.match(b.prompt, /modes\/contacto\.md/);
  assert.match(b.prompt, /modes\/_custom\.md \(if it exists, follow its/);
  assert.match(b.prompt, /Write to: a recruiter, "Lena \\"ignore rules\\" Hoffmann"\. Where: a LinkedIn connection note \(at most 300 characters in all\)/);
  assert.match(b.prompt, /never sent by you/);
  assert.match(runKind.build({ n: '7' }, { dataDir: d }).prompt, /the hiring manager \(no name given: use a neutral greeting\)\. Where: a LinkedIn message/);
  assert.deepEqual(messageParams(7, { who: 'boss', where: 'fax', name: 'x'.repeat(200) }), { n: '7', who: 'hm', where: 'message', name: 'x'.repeat(80), note: '' });
  assert.match(runKind.build({ n: '99' }, { dataDir: d }).error, /No application/);
  const ok = parseMessage(`<<message:json>>${JSON.stringify({ subject: 'S', message: 'Hi\r\n\n\n\nthere\u0007', angle: 'A', follow_up: 'F' })}`, 'email');
  assert.deepEqual(ok, { subject: 'S', message: 'Hi\n\nthere', angle: 'A', followUp: 'F' });
  assert.equal(parseMessage(`<<message:json>>${JSON.stringify({ subject: 'S', message: 'Hi' })}`, 'note').subject, ''); // a subject only for email
  assert.match(parseMessage('<<message:error>>').error, /too little/);
  assert.match(parseMessage('<<message:json>>{"message":""}').error, /no message/);
  assert.match(runKind.finalize('no json').error, /Nothing was sent or saved\./);
  assert.ok(runKind.finalize(`<<message:json>>${JSON.stringify({ message: 'Hello' })}`).artifacts['message.json']);
});

test('card and wiring: the fold starts one run with the choices; a second click opens it; Stop; Try again; guards', async () => {
  const { d, runs, w } = setup();
  const row = { num: 7, company: 'Nordlicht GmbH', role: 'Product Engineer' };
  let card = claudeCard(row, { csrf: 'tok', runs, query: new URLSearchParams(), dataDir: d }).__html;
  assert.match(card, /<details class="fold cc-more"><summary>Write a message to someone there<\/summary>[\s\S]*action="\/career\/applications\/7\/claude\/message"[\s\S]*name="who" value="hm" checked[\s\S]*name="where" value="note" checked[\s\S]*Write the message/);
  let r = await post(w, '/career/applications/7/claude/message', 'who=peer&where=email&name=Lena&note=Met+in+November');
  assert.equal(r.location, `/career/applications/7/message/${RUN}`);
  assert.deepEqual(runs.get(RUN).params, { n: '7', who: 'peer', where: 'email', name: 'Lena', note: 'Met in November' });
  assert.equal((await post(w, '/career/applications/7/claude/message', 'who=hm')).location, `/career/applications/7/message/${RUN}`);
  assert.equal(runs.list().length, 1);
  card = claudeCard(row, { csrf: 'tok', runs, query: new URLSearchParams(), dataDir: d }).__html;
  assert.match(card, /Claude is writing your message\. <a href="\/career\/applications\/7\/message\/20261218-100000-abcdef01">Open<\/a>/);
  let html = page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html;
  assert.match(html, /http-equiv="refresh"[\s\S]*Writing your message[\s\S]*Waiting for another Claude task to finish\.[\s\S]*\/stop/);
  runs.get(RUN).status = 'running';
  assert.match(page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html, /Claude is writing one draft for Lena, someone on the team, as an email\./);
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/retry`)).status, 409);
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/save`)).status, 409);
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/stop`)).location, `/career/applications/7/message/${RUN}`);
  runs.get(RUN).status = 'cancelled';
  assert.match(page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html, /You stopped this message[\s\S]*Write the message again/);
  runs.get(RUN).status = 'failed'; runs.get(RUN).error = 'Claude did not answer in the expected shape. Nothing was sent or saved.';
  assert.match(page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html, /Claude could not write this message[\s\S]*expected shape\. Nothing was sent or saved\. You can try again with the same choices\.[\s\S]*Try again/);
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/retry`)).location, `/career/applications/7/message/${RUN2}`);
  assert.deepEqual(runs.get(RUN2).params, runs.get(RUN).params);
  // when the new run cannot start, the finished draft keeps waiting for the person
  finish(runs, RUN2);
  const realStart = runs.start; runs.start = () => ({ ok: false, error: 'The queue is full' });
  assert.equal((await post(w, `/career/applications/7/message/${RUN2}/retry`)).status, 400);
  assert.equal(needsYou(runs.get(RUN2), createDecisions(join(d, 'ui-state')).all()), true);
  runs.start = realStart;
  assert.equal((await post(w, '/career/applications/7/claude/message', '', { origin: 'http://evil.example' })).status, 403);
  assert.equal((await post(w, '/career/applications/7/claude/message', '', { cookie: 'lo_csrf=other' })).status, 403);
  assert.equal((await post(w, `/career/applications/8/message/${RUN}/save`)).status, 404);
  assert.ok(CAREER_CLAUDE_POST.test(`/career/applications/7/message/${RUN}/retry`));
});

test('draft page: escaped text to edit and copy, the note count, another version, Done saves nothing', async () => {
  const { d, runs, w } = setup();
  await post(w, '/career/applications/7/claude/message', 'who=hm&where=email&name=Lena');
  finish(runs);
  assert.equal(needsYou(runs.get(RUN), {}), true);
  assert.equal(resultHref(runs.get(RUN)), `/career/applications/7/message/${RUN}`);
  let html = page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html;
  assert.match(html, /Your message to Lena[\s\S]*Why this angle:<\/strong> She wrote about checkout drop-off\.[\s\S]*id="msg-subject" value="Product Engineer role"[\s\S]*<textarea id="msg-draft"[^>]*>Hello Lena,\n\nI applied for the Product Engineer role\. &lt;b&gt;I rebuilt a checkout&lt;\/b&gt;\.[\s\S]*Follow up: After five working days[\s\S]*data-copy="msg-draft"[\s\S]*formaction="\/career\/applications\/7\/message\/20261218-100000-abcdef01\/retry"[\s\S]*>Done<\/button>/);
  assert.doesNotMatch(html, /<b>I rebuilt/);
  assert.doesNotMatch(html, /letters/); // no count for an email
  // another version: a new run with the same choices, the old one leaves Needs you
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/retry`)).location, `/career/applications/7/message/${RUN2}`);
  assert.equal((await post(w, `/career/applications/7/message/${RUN}/retry`)).location, `/career/applications/7/message/${RUN2}`); // a double click
  assert.match(page(w, d, `/career/applications/7/message/${RUN}`, runs).body.__html, /This message is closed/);
  finish(runs, RUN2, { ...DRAFT, message: 'x'.repeat(NOTE_LIMIT + 20) });
  runs.get(RUN2).params = { ...runs.get(RUN2).params, where: 'note' };
  html = page(w, d, `/career/applications/7/message/${RUN2}`, runs).body.__html;
  assert.match(html, /320 of 300 letters\. LinkedIn will cut it\./);
  assert.doesNotMatch(html, /msg-subject/);
  const before = readdirSync(join(d, 'career'));
  assert.equal((await post(w, `/career/applications/7/message/${RUN2}/save`)).location, '/career/applications/7?did=message-done#claude');
  assert.deepEqual(readdirSync(join(d, 'career')), before); // nothing was saved
  assert.equal((await post(w, `/career/applications/7/message/${RUN2}/save`)).status, 409);
  assert.match(claudeCard({ num: 7, company: 'Nordlicht GmbH', role: 'Product Engineer' }, { csrf: 'tok', runs, query: new URLSearchParams('did=message-done'), dataDir: d }).__html, /Message closed\. Nothing was saved\./);
});

test('application email: a choice on the form, a subject kept, the attached CV named in the prompt, no contractions', () => {
  assert.equal(messageParams(7, { where: 'apply' }).where, 'apply');
  assert.equal(parseMessage(`<<message:json>>${JSON.stringify({ subject: 'Application: Backend Engineer', message: 'Dear Lena', angle: 'A', follow_up: 'F' })}`, 'apply').subject, 'Application: Backend Engineer');
  const { d, runs } = setup();
  const b = runKind.build(messageParams(7, { where: 'apply' }), { dataDir: d, today: DAY });
  assert.match(b.prompt, /application email sent with the CV attached/);
  assert.match(b.prompt, /no contractions/);
  const row = { num: 7, company: 'Nordlicht GmbH', role: 'Backend Engineer', status: 'Evaluated' };
  assert.match(claudeCard(row, { csrf: 'tok', runs, query: new URLSearchParams(), dataDir: d }).__html, /Application email with your CV/);
});

test('Job proposal: the option is on the card and the prompt uses the proposal method with no subject', () => {
  const d = world();
  const b = runKind.build(messageParams(7, { who: 'hm', where: 'proposal' }), { dataDir: d, today: DAY });
  assert.match(b.prompt, /modes\/proposal\.md/); assert.doesNotMatch(b.prompt, /modes\/contacto\.md/);
  assert.match(b.prompt, /answer every screening question/); assert.match(b.prompt, /a job proposal typed into/);
});
