// The new look's job page and Next up (Focus). Made-up data in temporary folders only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startApp, get, makeTemp, writeFiles } from './helpers.mjs';
import { copyJobSearch, readPage, post, tracker, trackerRow, report, cleanupWorlds, TOKEN, STATUSES } from './reach-world.mjs';
import { focusList, doneToday, parseSkip, LIST } from '../src/data/next-up.mjs';
import { localToday, addDays } from '../src/dates.mjs';

after(cleanupWorlds);

const TODAY = '2026-12-09';
const row = (num, status, extra = {}) => ({ num, company: `Company ${num}`, role: 'Engineer', status, score: 4, notes: '', date: '2026-11-01', dup: false, ...extra });
const kinds = (items) => items.map((i) => `${i.type}:${i.num}`);

test('the list: offers, near interviews, replies, filled forms, then check-ins and decisions in turn', () => {
  const rows = [row(1, 'Offer'), row(2, 'Interview'), row(3, 'Responded'), row(4, 'Responded', { notes: 'interview booked 2026-12-30' }), row(5, 'Evaluated'),
    row(6, 'Applied'), row(7, 'Applied'), row(8, 'Evaluated'), row(9, 'Evaluated'), row(10, 'Applied'), row(11, 'Evaluated')];
  const interviews = [{ num: 2, date: TODAY, company: 'Company 2' }, { num: 4, date: '2026-12-30', company: 'Company 4' }];
  const filled = [{ n: 11, id: 'a' }, { n: 10, id: 'b' }]; // row 10 is already Applied: it was sent
  const items = focusList({ rows, interviews, filled, overdue: [{ num: 6 }, { num: 7 }, { num: 3 }], decisions: [row(8, 'Evaluated'), row(11, 'Evaluated'), row(5, 'Evaluated'), row(9, 'Evaluated')], today: TODAY });
  assert.deepEqual(kinds(items), ['offer:1', 'interview:2', 'reply:3', 'filled:11', 'checkin:6', 'decide:8', 'checkin:7', 'decide:5', 'decide:9']);
  assert.deepEqual(kinds(focusList({ rows, interviews, overdue: [{ num: 6 }], decisions: [row(8, 'Evaluated')], today: TODAY, skip: [1, 2, 3, 6] })), ['decide:8']);
  // after one card was dealt with, the turn is the decision's
  const turns = { rows: [row(5, 'Evaluated'), row(6, 'Applied'), row(7, 'Applied')], overdue: [{ num: 6 }, { num: 7 }], decisions: [row(5, 'Evaluated')], today: TODAY };
  assert.deepEqual(kinds(focusList({ ...turns, handled: 1 })), ['decide:5', 'checkin:6', 'checkin:7']);
});

test('the list: at most six from the first four groups, twelve in all, each job once', () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(i + 1, i < 9 ? 'Offer' : 'Applied'));
  const overdue = rows.map((r) => ({ num: r.num }));
  const items = focusList({ rows, overdue, today: TODAY });
  assert.equal(items.length, LIST);
  assert.equal(items.filter((i) => i.type === 'offer').length, 6);
  assert.equal(new Set(items.map((i) => i.num)).size, LIST);
  assert.equal(focusList({ rows: [row(1, 'Applied'), row(1, 'Applied', { dup: true })], overdue: [{ num: 1 }, { num: 1 }], today: TODAY }).length, 1);
});

test('skip from the address: only a list of numbers counts', () => {
  assert.deepEqual(parseSkip('57,61,57'), [57, 61]);
  for (const bad of ['', null, 'a', '1,', '1;2', '-1', '<script>', '1234567', `${'1,'.repeat(2000)}1`]) assert.deepEqual(parseSkip(bad), [], String(bad).slice(0, 20));
});

test('done today counts changes made from Next up, less the ones undone', () => {
  const e = (action, extra = {}) => ({ ok: true, action, back: '/career', time: `${TODAY}T12:00:00`, ...extra });
  assert.equal(doneToday([e('status', { change: { num: 1 } }), e('followup-log'), e('followup-snooze'), e('scan-inbox-add'),
    e('status', { ok: false }), e('status', { back: '/career/applications/2' }), e('status', { time: '2026-12-08T12:00:00' })], TODAY), 3);
  assert.equal(doneToday([e('status', { change: { num: 1 }, time: `${TODAY}T10:00:00` }), e('status-undo', { undid: { num: 1 }, time: `${TODAY}T11:00:00`, back: '/career/actions/x' })], TODAY), 0);
});

async function world(t, files, opts = {}) {
  const temp = makeTemp();
  writeFiles(temp.dataDir, files);
  const app = await startApp({ ...temp, look: 'route', csrfToken: TOKEN, ...opts });
  t.after(async () => { await app.close(); temp.cleanup(); });
  return { temp, app, page: async (p) => (await get(app.port, p)).body };
}
const jobFiles = (rows) => ({
  'career/data/applications.md': tracker(rows), 'career/cv.md': '# Example Person\n', 'career/config/profile.yml': 'candidate:\n  full_name: Example Person\n',
  'career/reports/001-example-2026-01-02.md': report(1, 'Examplia', '4.6'),
});
const sections = (body) => Object.fromEntries(['match', 'cv', 'letter', 'form', 'messages', 'interview'].map((id) => {
  const at = body.indexOf(`<section class="rf-part" id="${id}"`);
  const end = body.indexOf('<section class="rf-part"', at + 10);
  return [id, at < 0 ? '' : body.slice(at, end < 0 ? body.indexOf('danger-zone') : end)];
}));
const actionsIn = (html) => [...html.matchAll(/action="(\/career\/[^"]+)"/g)].map((m) => m[1].replace('/career/do/', ''));

test('job page: six parts in order with jump links, each form and anchor in its part, delete last', async (t) => {
  const log = '# Follow-ups\n\n| num | appNum | date | company | role | channel | contact | notes |\n|---|---|---|---|---|---|---|---|\n| 1 | 2 | 2026-11-01 | Nordlicht | Engineer | Email | Kim | Hello |\n\n- next #2 2026-12-20 (set 2026-11-02)\n';
  const { page } = await world(t, { ...jobFiles([trackerRow(1, 'Evaluated', { company: 'Ex <b>& Co' }), trackerRow(2, 'Applied'), trackerRow(3, 'Offer'), trackerRow(4, 'SKIP')]), 'career/data/follow-ups.md': log });
  const one = await page('/career/applications/1');
  assert.deepEqual([...one.matchAll(/<section class="rf-part" id="([a-z]+)"/g)].map((m) => m[1]), ['match', 'cv', 'letter', 'form', 'messages', 'interview']);
  assert.match(one, /<nav class="rf-parts"[^>]*><a class="btn btn-secondary" href="#match">The match<\/a>/);
  assert.match(one, /Ex &lt;b&gt;&amp; Co/);
  assert.doesNotMatch(one, /<b>& Co| style="/);
  assert.match(one, /<option value="Evaluated" selected>To decide<\/option>/);
  assert.match(one, /name="status" value="Discarded"><button[^>]*>Drop this job/);
  assert.ok(one.indexOf('Careful: remove this job') > one.indexOf('id="interview"'));
  const s = sections(one);
  assert.match(s.match, /What would change this score|report/i);
  assert.match(s.match, /href="\/career\/skills"/);
  assert.match(s.cv, /id="ats"/);
  assert.ok(actionsIn(s.cv).includes('ai-pdf'));
  assert.match(s.letter, /href="\/career\/applications\/1\/cover-draft"/);
  assert.match(s.form, /href="\/career\/apply-helper\?n=1"/);
  assert.match(s.messages, /claude\/message/);
  assert.match(s.interview, /id="claude"[\s\S]*claude\/prep[\s\S]*id="interview-date"/);

  const two = await page('/career/applications/2');
  for (const name of ['followup-log', 'followup-snooze', 'followup-clear', 'followup-remove']) assert.ok(actionsIn(sections(two).messages).includes(name), name);
  assert.ok(!actionsIn(sections(two).messages).includes('followup-seed'), 'no "first check-in date" while one is shown');
  assert.match(two, />I checked in<\/button>/);
  assert.match(two, /name="back" value="\/career\/applications\/2"/);
  assert.match(sections(await page('/career/applications/3')).interview, /ai-offer/);
  assert.match(await page('/career/applications/4'), /Ended: Not for me\./);
  // a finished message comes back to its own part
  const back = sections(await page('/career/applications/2?did=message-done'));
  assert.match(back.messages, /id="claude"/);
  assert.match(back.messages, /Message closed/);
  assert.equal((await page('/career/applications/99')).includes('Application not found'), true);
});

test('job page: For and Against, plain words for what the scripts say, one full report fold, no tabs row', async (t) => {
  const history = { ok: true, data: { responsiveness: { label: 'no-history', facts: [] }, postingChurn: { label: 'no-scan-data', clusters: [] }, explanations: [] } };
  const scriptReads = { companyHistory: async () => history, keywordMatch: async () => ({ ok: false, message: 'Keyword coverage is not available right now: No "## Keywords extracted" block found' }) };
  const files = jobFiles([trackerRow(1, 'Evaluated', { company: 'Examplia' })]);
  files['career/reports/001-example-2026-01-02.md'] = report(1, 'Examplia', '4.6').replace('soft_gaps: ["Kafka"]', 'soft_gaps:\n  - Kafka\ntop_strengths:\n  - Payment systems');
  const { page } = await world(t, files, { scriptReads });
  const body = await page('/career/applications/1');
  assert.match(body, /<h3>For<\/h3><ul class="blist"><li>Payment systems<\/li><\/ul>/);
  assert.match(body, /<h3>Against<\/h3><ul class="blist"><li>Kafka<\/li><\/ul>/);
  assert.match(body, /The report does not say whether the posting is real\./);
  assert.match(body, /First time with this company\./);
  assert.match(body, /The report lists no key words to compare with your CV\./);
  assert.match(body, /<summary>Full match report<\/summary>[\s\S]*The job in short[\s\S]*How the match was worked out/);
  assert.doesNotMatch(body, /no-history|no-scan-data|Not set|## Keywords|class="verdict|rt-places|added 2026/);
  assert.match(body, /added 2 January/);
});

test('job page: two rows with one number get no check-in forms and no delete', async (t) => {
  const { page } = await world(t, jobFiles([trackerRow(2, 'Applied'), trackerRow(2, 'Applied', { company: 'Twin' })]));
  const actions = actionsIn(await page('/career/applications/2'));
  for (const name of ['delete', 'followup-log', 'followup-snooze', 'followup-seed']) assert.ok(!actions.includes(name), name);
});

const cadence = (entries, followupsEnabled = true) => ({ followupCadence: async () => ({ ok: true, data: { followupsEnabled, entries } }) });

test('next up: first start, follow-ups off and a failing script each say so plainly', async (t) => {
  const first = await world(t, {}, { scriptReads: cadence([]) });
  const body = await first.page('/career');
  assert.match(body, /Start with one job/);
  assert.match(body, /id="today-eval-url"/);
  assert.match(body, /<summary>Only get the match<\/summary>/);
  assert.match(body, /action="\/career\/do\/paste-jobs"/);
  assert.ok(body.indexOf('do/paste-jobs') < body.indexOf('do/ai-evaluate')); // the same order as on the normal page

  const files = jobFiles([trackerRow(1, 'Rejected')]);
  const off = await (await world(t, files, { scriptReads: cadence([], false) })).page('/career');
  assert.match(off, /Check-ins are turned off in your profile\./);
  assert.match(off, /Nothing left for today/);
  const failed = await (await world(t, files, { scriptReads: { followupCadence: async () => { throw new Error('no'); } } })).page('/career');
  assert.match(failed, /Check-in dates are not available right now\./);
  assert.match(failed, /href="\/career\/follow-ups"/);
});

test('next up: one card with its choices; Later moves on by the address only; a made-up did shows nothing', async (t) => {
  const { page } = await world(t, jobFiles([trackerRow(1, 'Evaluated', { company: 'Pinewood', score: '4.6/5' }), trackerRow(2, 'Offer', { company: 'Cobalt' })]), { scriptReads: cadence([]) });
  const body = await page('/career');
  assert.match(body, /1 of 2/);
  assert.match(body, /id="rf-job"[^>]*><a href="\/career\/applications\/2">/);
  assert.match(body, /href="\/career\/applications\/2#claude" data-key="a"/);
  assert.match(body, /href="\/career\?skip=2" data-key="l"/);
  for (const id of ['due', 'decide', 'interviews', 'today-eval-url', 'today-eval-text']) assert.match(body, new RegExp(`id="${id}"`), id);
  assert.match(body, /<script src="\/static\/focus\.js" defer><\/script>/);
  const next = await page('/career?skip=2');
  assert.match(next, /Prepare to apply/);
  assert.match(next, /name="status" value="Discarded"><input type="hidden" name="back" value="\/career"><button[^>]*data-key="s">Drop this job/);
  assert.match(next, /name="status" value="Applied"/);
  assert.match(await page('/career?skip=2,1'), /You moved everything on for now/);
  assert.match(await page('/career?skip=%3Cscript%3E&did=%3Cscript%3E&more=abc'), /1 of 2/);
  assert.doesNotMatch(await page('/career?did=00000000-0000-0000-0000-000000000000'), /rf-did/);
  assert.match(await page('/static/focus.js'), /defaultPrevented/);
  assert.match(await page('/static/route-focus.css'), /pointer: coarse/);
  assert.match(await page('/static/route-focus.css'), /\.rf-ticket/);
});

test('next up: after twelve changes the end of the line, and Take more goes on', async (t) => {
  const { temp, page } = await world(t, jobFiles(Array.from({ length: 3 }, (_, i) => trackerRow(i + 1, 'Evaluated'))), { scriptReads: cadence([]), today: localToday() });
  const lines = Array.from({ length: LIST }, (_, i) => JSON.stringify({ id: `e${i}`, time: new Date().toISOString(), ok: true, action: 'status', back: '/career', change: { num: 100 + i } }));
  writeFiles(temp.dataDir, { 'ui-state/action-log.jsonl': `${lines.join('\n')}\n` });
  const end = await page('/career');
  assert.match(end, /You reached the end of the line/);
  assert.match(end, /href="\/career\?more=1">Take 3 more/);
  assert.match(await page('/career?more=1'), /1 of 3/);
});

let asked = ''; // the last confirm page

// Every change takes two presses and comes back to Next up, with the real scripts on a temporary copy.
async function press(app, path, action, pick) {
  const drawn = readPage((await get(app.port, path)).body, path);
  const form = drawn.forms.find((f) => f.action === `/career/do/${action}` && pick(f));
  assert.ok(form, `no ${action} form on ${path}`);
  const fields = new URLSearchParams(form.drawn);
  const first = await post(app.port, form.action, fields);
  assert.match(first.to ?? '', /^\/career\/confirm\//, first.body);
  asked = (await get(app.port, first.to)).body;
  return post(app.port, first.to, {});
}

test('next up: two presses, then back with one line, Undo for a status, Details; a refused change keeps its result page', async (t) => {
  const today = localToday();
  const files = jobFiles([trackerRow(1, 'Evaluated', { company: 'Pinewood' }), `| 2 | ${addDays(today, -80)} | Cobalt | Engineer | 4.0/5 | Applied | ❌ | | |`]);
  const temp = makeTemp();
  writeFiles(temp.dataDir, files);
  mkdirSync(join(temp.rootDir, 'project'), { recursive: true });
  copyJobSearch(temp.rootDir);
  const app = await startApp({ ...temp, look: 'route', csrfToken: TOKEN, today });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const page = async (p) => (await get(app.port, p)).body;

  assert.match(await page('/career'), /Time to check in/);
  const checked = await press(app, '/career', 'followup-log', () => true);
  assert.match(checked.to, /^\/career\?did=[\w-]+$/);
  // the confirm page: Next up stays marked, no My jobs tabs, a short question, one closed fold
  assert.match(asked, /<p class="confirm-sentence">Note that you checked in with Cobalt\?<\/p>/);
  assert.match(asked, /class="rt-link" href="\/career" aria-current="true"/);
  assert.doesNotMatch(asked, /rt-places|What the script says it would do \(raw output\)/);
  assert.equal(asked.match(/<details/g).length, 1);
  const after1 = await page(checked.to);
  assert.match(after1, /class="rf-did"[\s\S]*Done\. Noted that you checked in with Cobalt\.[\s\S]*action="\/career\/do\/followup-remove"[\s\S]*name="back" value="\/career"[\s\S]*href="\/career\/actions\//);
  assert.doesNotMatch(after1, /action="\/career\/do\/status-undo"/);

  const dropped = await press(app, '/career', 'status', (f) => f.values.has('status=Discarded'));
  assert.match(dropped.to, /^\/career\?did=/);
  assert.match(asked, /Move Pinewood from To decide to Dropped or closed\?/);
  const after2 = await page(dropped.to);
  assert.match(after2, /Done\. Pinewood is now Dropped or closed\./);
  const undone = await press(app, dropped.to, 'status-undo', () => true);
  assert.match(asked, /Move Pinewood back to To decide\?/);
  assert.match(undone.to, /^\/career\?did=/);
  assert.match(await page(undone.to), /Done\. Pinewood is back to To decide\./);
  assert.match(await page('/career'), /Prepare to apply/);

  // the same change from a job page ends on the result page, as before
  const other = await press(app, '/career/applications/1', 'status', (f) => f.values.has('status=Discarded'));
  assert.match(other.to, /^\/career\/actions\//);
});

test('classic is untouched: it keeps its result page after a change from Today', async (t) => {
  const temp = makeTemp();
  writeFiles(temp.dataDir, jobFiles([trackerRow(1, 'Evaluated')]));
  mkdirSync(join(temp.rootDir, 'project'), { recursive: true });
  copyJobSearch(temp.rootDir);
  const app = await startApp({ ...temp, look: 'classic', csrfToken: TOKEN });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const done = await press(app, '/career', 'status', (f) => f.values.has('status=Applied'));
  assert.match(done.to, /^\/career\/actions\//);
  assert.ok(STATUSES.includes('Applied'));
});

test('job page: hidden details cover a whole check-in note, and only real endings read as ended', async (t) => {
  const files = jobFiles([trackerRow(1, 'Applied', { company: 'Examplia' }), trackerRow(2, 'Phone screen'), trackerRow(3, 'Rejected')]);
  files['career/data/follow-ups.md'] = '| num | appNum | date | channel | contact | notes |\n|---|---|---|---|---|---|\n| 1 | 1 | 2026-01-12 | Email | Lena Example | Asked about salary. She said ninety two thousand is the top. |\n';
  const { page } = await world(t, files);
  assert.match(await page('/career/applications/1'), /<span class="sens"><span>Asked about salary\. She said ninety two thousand is the top\.<\/span><\/span>/);
  assert.match(await page('/career/applications/2'), /<p class="rf-ended">Phone screen\.<\/p>/);
  assert.match(await page('/career/applications/3'), /<p class="rf-ended">Ended: Not this time\.<\/p>/);
});

test('confirm, result and history pages of the check-in actions say check-in, never follow-up', async (t) => {
  const { page, app } = await world(t, jobFiles([trackerRow(1, 'Applied', { company: 'Examplia' })]));
  const read = (body) => body.replace(/<(pre|script)[\s\S]*?<\/\1>/g, '').replace(/<details[^>]*><summary>Technical details[\s\S]*?<\/details>/g, '').replace(/<[^>]+>/g, ' ');
  for (const [action, fields] of [['followup-log', { n: '1' }], ['followup-snooze', { n: '1', date: '2026-12-31' }], ['followup-clear', { n: '1' }], ['followup-seed', {}]]) {
    const asked = await post(app.port, `/career/do/${action}`, { n: '1', back: '/career/follow-ups', ...fields });
    assert.equal(asked.status, 303, `${action}: ${asked.body}`);
    const confirm = await page(asked.to);
    assert.doesNotMatch(read(confirm), /follow(ed)?[- ]?ups?\b|\bSeed\b/i, `${action} confirm`);
    const done = await post(app.port, asked.to, {});
    if (done.to) assert.doesNotMatch(read(await page(done.to)), /follow(ed)?[- ]up(?!s\.md)\b|\bSeed\b/i, `${action} result`);
  }
  assert.doesNotMatch(read(await page('/career/history')), /follow(ed)?[- ]up(?!s\.md)\b|\bSeed\b/i);
});

test('the last round: card under the title, the CV box opens from its link, a delete explains itself, Check-ins says so', async (t) => {
  const { page, app } = await world(t, { ...jobFiles([trackerRow(1, 'Applied', { company: 'Examplia' })]), 'career/cv.md': '# Maya Sample\n\nBackend engineer.\n' }, { scriptReads: cadence([{ num: 1, company: 'Examplia', role: 'Backend Engineer', status: 'applied', score: '4.0/5', urgency: 'overdue', daysSinceApplication: 12, daysSinceLastFollowup: null, nextFollowupDate: '2026-01-02', nextOverride: null, via: null, daysUntilNext: -5, followupCount: 0 }]) });
  const home = await page('/');
  assert.ok(home.indexOf('class="gr-') === -1 || home.indexOf('</header>', home.indexOf('<main')) < home.indexOf('class="gr-'), 'Getting ready stands under the page title');
  assert.match(await page('/career/cv'), /href="\/career\/cv\?add=1#upload"/);
  assert.match(await page('/career/cv?add=1'), /<details[^>]* open[^>]*><summary[^>]*>Upload or paste a CV/);
  const list = await page('/career/follow-ups');
  assert.match(list, /\d+ to check in now, \d+ later/);
  assert.doesNotMatch(list, /class="next-step"/);
  assert.match(list, /<details class="[^"]*"><summary>Change status<\/summary>/);
  const asked = await post(app.port, '/career/do/delete', { n: '1', back: '/career/applications' });
  assert.equal(asked.status, 303, asked.body);
  const confirm = await page(asked.to);
  assert.match(confirm, /<summary>Technical details/);
});

test('next up and My jobs: a damaged job list says so, an empty or new one does not', async (t) => {
  const broken = await world(t, { 'career/data/applications.md': 'xx not a table xx\n' }, { scriptReads: cadence([]) });
  assert.match(await broken.page('/career'), /Your list of jobs cannot be read/);
  assert.match(await broken.page('/career/applications'), /Your list of jobs cannot be read/);
  const fresh = await world(t, { 'career/data/applications.md': '# Applications\n\n' }, { scriptReads: cadence([]) });
  assert.doesNotMatch(await fresh.page('/career'), /cannot be read/);
});

test('next up: a finished match that is not saved is named, a saved one is not', async (t) => {
  const run = (id, extra = {}) => ({ id, kind: 'evaluate', status: 'done', params: {}, startedAt: `${TODAY}T10:00:00Z`, hasProposal: true, ...extra });
  const page = async (list) => { const w = await world(t, {}, { scriptReads: cadence([]) }); const { render } = await import('../src/pages/route/next-up.mjs'); return String((await render({ dataDir: w.temp.dataDir, today: TODAY, csrf: TOKEN, query: new URLSearchParams(), runs: { list: () => list } })).body?.__html ?? ''); };
  assert.match(await page([run('20261209-100000-aaaaaaaa')]), /A match is ready and not saved yet\.[^]*href="\/career\/runs\/20261209-100000-aaaaaaaa"/);
  assert.doesNotMatch(await page([run('20261209-100000-aaaaaaaa', { appliedLogId: 'x' })]), /not saved yet/);
});
