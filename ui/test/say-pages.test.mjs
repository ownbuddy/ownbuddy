// The pages of "say it in one sentence": plain data in, page out, one test per state of the mock. Made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPage, savedPage, overPage, failPage, SAY_ERRORS } from '../src/pages/say-check.mjs';
import { whichPage } from '../src/pages/say-which.mjs';
import { html } from '../src/html.mjs';

const ID = '20261226-140500-abcdef12';
const BASE = `/tasks/confirm/${ID}`;
const SAID = 'interview with Example Co on Tuesday at 3, second round, on Zoom';
const JOB = { num: 12, company: 'Example Co', role: 'Senior Backend Developer', status: 'Applied' };
const BACK = ['/career/applications/12', 'Back to the job'];
const page = (p) => String(p.body.__html);
const words = (p) => page(p).replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([.,”])/g, '$1').replace(/“ /g, '“');
const has = (p, ...list) => { for (const s of list) assert.ok(words(p).includes(s), `missing: ${s}\nin: ${words(p)}`); };
const lacks = (p, ...list) => { for (const s of list) assert.ok(!words(p).includes(s), `should not say: ${s}`); };

const base = { today: '2026-12-26', csrf: 'tok', runId: ID, said: SAID, back: BACK, seen: 'abc' };
const interview = (over = {}) => checkPage({
  ...base, kind: 'interview', job: JOB, understood: { date: '2026-12-29', time: '15:00' },
  values: { date: '2026-12-29', time: '15:00', round: 'Second round', where: 'Zoom' }, filled: ['date', 'time', 'round', 'where'],
  statusFrom: 'Applied', reminderLine: 'gets', ...over,
});
const reminder = (over = {}) => checkPage({
  ...base, kind: 'reminder', said: 'remind me on Tuesday at 3 to call the dentist, an hour before', back: ['/reminders', 'Back to Reminders'],
  understood: { date: '2026-12-29', time: '15:00' }, values: { what: 'Call the dentist', date: '2026-12-29', time: '15:00', repeat: 'none', alert: 60 },
  filled: ['what', 'date', 'time', 'repeat'], ...over,
});
const jobs = [JOB, { num: 31, company: 'Example Co', role: 'Platform Engineer', status: 'Responded' }];
const which = (over = {}) => whichPage({ ...base, back: ['/career', 'Back to Next up'], state: 'which', company: 'Example Co', jobs, close: [], open: jobs, ...over });

test('#which: two or more jobs, one Choose each, no save and no select', () => {
  const p = which();
  has(p, 'Which job is it for?', `You said: “${SAID}”`, 'Senior Backend Developer #12 · Applied', 'Platform Engineer #31 · Responded', 'Cancel');
  assert.ok(page(p).includes(`href="${BASE}?job=31"`));
  assert.match(page(p), /Choose<span class="visually-hidden"> Example Co, Platform Engineer, number 31<\/span>/);
  assert.match(page(p), new RegExp(`action="/tasks/skip/${ID}"`));
  lacks(p, 'All open jobs', 'Save as a reminder instead');
});

test('#notfound: close names, all open jobs and the way out', () => {
  const p = which({ state: 'none', company: 'Exampel Ko', jobs: [], close: [JOB] });
  has(p, 'No open job called “Exampel Ko”', 'Did you mean one of these?', 'All open jobs', 'Choose a job', 'Example Co, Platform Engineer #31', 'Use this job', 'Save as a reminder instead');
  assert.match(page(p), new RegExp(`method="get" action="${BASE}"`));
  assert.match(page(p), /<select id="alljobs" name="job" required class="private">/);
  assert.ok(page(p).includes(`href="${BASE}?as=reminder"`));
  lacks(which({ state: 'none', company: 'Zyx', jobs: [], close: [] }), 'Did you mean');
  has(which({ state: 'unsaid', company: '' }), 'Which job is it for?', 'All open jobs', 'Save as a reminder instead');
  const closed = which({ company: 'Old Harbor', jobs: [{ num: 32, company: 'Old Harbor', role: 'Developer', status: 'Rejected' }] });
  has(closed, 'No open job called “Old Harbor”', 'Developer #32 · Rejected', 'All open jobs');
  assert.doesNotMatch(closed.title, /Harbor/);
});

test('#check-int: all from one sentence, and one press', () => {
  const p = interview({ hour: { said: 3, part: 'afternoon', other: '03:00' } });
  has(p, 'Check and save', 'Change what is wrong, then save.', `You said: “${SAID}”`, 'Add this interview?',
    'You said “at 3”. Taken as 15:00, in the afternoon. Change the time if you meant 03:00.', 'Understood: Tuesday 29 December 2026, 15:00',
    'Job: Example Co, Senior Backend Developer #12', 'Choose another job', 'Date Filled by Claude', 'Time (optional) Filled by Claude', 'Round (optional) Filled by Claude',
    'Meeting link or place (optional) Filled by Claude', 'Also: the job’s status changes from Applied to Interview. Reminders gets one line.', 'In your calendar',
    'Interview: Example Co, Senior Backend Developer (Second round)', 'Appointment', 'Remind me', 'The usual ones: 1 day and 1 hour before. With no time: 9:00 on the day. Some calendar apps use their own alert settings instead.',
    'How long', '1 and a half hours', 'Keep it private', 'For a calendar others can see. The title is only "Appointment". No company, role, link, place or text.',
    'Save and get the calendar file', 'Save only', 'Cancel', 'Nothing is saved until you press Save.');
  const h = page(p);
  assert.match(h, new RegExp(`<form class="card confirm cal-check" method="post" action="/tasks/apply/${ID}">`));
  assert.match(h, /name="csrf" value="tok"/);
  assert.ok(h.includes(`href="${BASE}?job=pick"`));
  for (const [n, v] of [['date', '2026-12-29'], ['time', '15:00'], ['round', 'Second round'], ['where', 'Zoom']]) assert.match(h, new RegExp(`name="${n}"[^>]*value="${v}"[^>]*class="[^"]*is-filled`));
  assert.match(h, /<option value="" selected>The usual ones<\/option>/);
  assert.match(h, /name="minutes" value="60" checked/);
  // the first submit button is the main one, so Enter in a box saves
  assert.ok(h.indexOf('type="submit"') === h.indexOf('type="submit" class="btn btn-primary" name="go" value="file"'));
  assert.match(h, /name="go" value="only"/);
  assert.match(h, new RegExp(`formaction="/tasks/skip/${ID}" formnovalidate`));
  assert.doesNotMatch(h, /<script|onclick|onchange/);
  for (const part of ['noon', 'morning']) lacks(interview({ hour: { said: 9, part, other: '21:00' } }), 'You said “at');
});

test('#check-notime: a notice, no length', () => {
  const p = interview({ understood: { date: '2026-12-29', time: '' }, values: { date: '2026-12-29', time: '' }, filled: ['date'] });
  has(p, 'No time yet. Add it here, or save a whole-day entry.', 'Understood: Tuesday 29 December 2026, no time yet', 'time to be confirmed');
  lacks(p, 'How long');
});

test('#check-alert: a spoken alert is chosen, one that is not listed is added', () => {
  assert.match(page(interview({ values: { date: '2026-12-29', time: '15:00', alert: 30 } })), /<option value="30" selected>30 minutes before<\/option>/);
  assert.match(page(interview({ values: { date: '2026-12-29', time: '15:00', alert: 45 } })), /<option value="45" selected>45 minutes before<\/option>/);
  assert.match(page(interview({ values: { date: '2026-12-29', time: '15:00', alert: 0 } })), /<option value="0" selected>At the time<\/option>/);
});

test('#check-change: what was before, the other choice, and the calendar entry', () => {
  const p = interview({ mode: 'change', before: { date: '2026-12-29', time: '15:00', round: 'Second round' }, statusFrom: '', reminderLine: 'updates', calendarBefore: true, keep: { job: 12 } });
  has(p, 'Change this interview?', 'Before: 29 December, 15:00, Second round. What you did not say stays as it was.', 'Add it as a second interview instead',
    'Reminders updates its line. If you added it to your calendar before, the new file updates that entry. If you see two, delete the old one.');
  lacks(p, 'Also: the job');
  assert.ok(page(p).includes(`href="${BASE}?job=12&amp;change=new"`));
  assert.match(page(p), /type="hidden" name="job" value="12"/);
});

test('#check-change: already has one, and two or more to pick from', () => {
  const one = interview({ already: { date: '2026-12-29', on: 'a1b2c3' } });
  has(one, 'This job already has an interview on 29 December.', 'Change that one instead');
  assert.ok(page(one).includes(`href="${BASE}?change=a1b2c3"`));
  lacks(interview({ already: { date: '2027-01-05' } }), 'Change that one');
  has(interview({ already: { date: '2027-01-05' } }), 'on 5 January 2027.');
  const p = interview({ pick: [{ on: 'aaa', date: '2026-12-29', time: '15:00', round: 'Second round' }, { on: 'bbb', date: '2027-01-05', time: '', round: '' }] });
  has(p, 'Change this one: 29 December, 15:00, Second round', 'Change this one: 5 January 2027', 'Add it as a new interview', 'Cancel');
  assert.ok(page(p).includes(`href="${BASE}?change=bbb"`) && page(p).includes(`href="${BASE}?change=new"`));
  lacks(p, 'Save only', 'Save and get');
  assert.doesNotMatch(page(p), /value="file"|name="date"/);
});

test('#check-two: the second thing is quoted, or only named', () => {
  has(interview({ second: { words: 'remind me to send my certificates on Friday' } }), 'I took the first thing only. Say this one on its own: “remind me to send my certificates on Friday”');
  has(interview({ second: { words: '' } }), 'I took the first thing only. Say the other one on its own.');
});

test('#check-newyear: just after midnight', () => {
  has(interview({ midnight: { word: 'Tomorrow', date: '2027-01-01', from: '2026-12-31' }, understood: { date: '2027-01-01', time: '15:00' }, today: '2027-01-01' }),
    'It is just after midnight. “Tomorrow” was taken as Friday 1 January 2027, counted from 31 December.', 'Understood: Friday 1 January 2027, 15:00');
});

test('#check-other: another company named on a job page', () => {
  has(interview({ otherCompany: 'Sample Co' }), 'You said “Sample Co”, but you are on the Example Co job. It will be saved here.');
});

test('#check-error: the values stay and each message is tied to its box', () => {
  const p = interview({
    values: { date: '2026-12-23', time: '', where: 'www.example.com/room', alert: 60 }, filled: [],
    errors: { date: SAY_ERRORS.passed('2026-12-23'), where: 'That link does not start with http:// or https://.', alert: SAY_ERRORS.needsTime(60) },
  });
  has(p, 'Nothing was saved. Check the marked boxes.', '23 December 2026 has passed. Pick a day from today on.', '“1 hour before” needs a time. Add a time, or choose “The usual ones”.');
  const h = page(p);
  for (const n of ['date', 'where', 'alert']) {
    assert.match(h, new RegExp(`name="${n}"[^>]*aria-invalid="true" aria-describedby="say-err-${n}"`));
    assert.match(h, new RegExp(`<p class="field-error" id="say-err-${n}">`));
  }
  assert.match(h, /role="alert"/);
  assert.match(h, /value="2026-12-23"/);
  assert.deepEqual([SAY_ERRORS.noDate, SAY_ERRORS.noWhat, SAY_ERRORS.changed], ['Choose a date.', 'Say what to remind you about.', 'This changed while you were looking. Check it again.']);
  has(interview({ problem: SAY_ERRORS.changed }), 'This changed while you were looking. Check it again.');
  lacks(interview({ problem: SAY_ERRORS.changed }), 'Check the marked boxes');
});

test('#check-rem and #rem-hint: a reminder', () => {
  const p = reminder({ hint: true });
  has(p, 'Add this reminder?', 'What Filled by Claude', 'Repeat Filled by Claude', 'No repeat', 'Daily', 'Weekly', 'Monthly', 'Yearly', 'Call the dentist',
    'Is this a job interview? Use the box on Next up, so it is saved with the job.', 'In your calendar');
  assert.match(page(p), /<a href="\/career">Next up<\/a>/);
  assert.ok(page(p).indexOf('Is this a job interview') < page(p).indexOf('cal-check'));
  assert.match(page(p), /name="minutes" value="30" checked/);
  assert.match(page(p), /<option value="60" selected>1 hour before<\/option>/);
  lacks(p, 'Job:', 'Round (optional)', 'Meeting link', 'Reminders gets one line');
  lacks(reminder(), 'Is this a job interview');
});

test('#check-rem-int: saved as a reminder instead of an interview', () => {
  const p = reminder({ jobHunt: true, keep: { as: 'reminder' }, values: { what: 'Interview with Exampel Ko', date: '2026-12-29', time: '15:00', repeat: 'none' } });
  has(p, 'Add this reminder?', 'It goes to Reminders under Job hunt. No job is changed.');
  assert.match(page(p), /type="hidden" name="as" value="reminder"/);
});

test('#by-hand: the same page, empty', () => {
  const p = interview({ understood: null, values: {}, filled: [] });
  has(p, 'Add this interview?', 'Job: Example Co', 'Also: the job’s status changes from Applied to Interview.');
  lacks(p, 'Understood', 'Filled by', 'No time yet.', 'How long');
  assert.doesNotMatch(page(p), /is-filled/);
});

test('#saved and #saved-only: the green line on a page that exists', () => {
  const host = { title: 'x', body: html`<header class="page-head"><h1>Now open the file</h1></header><p>rest</p>` };
  const p = savedPage(host, { kind: 'interview', reminder: true, still: 'remind me to water the plants' });
  has(p, 'Now open the file Interview saved. Reminder added.', 'Still to say: “remind me to water the plants” rest');
  assert.match(page(p), /class="notice notice-success" role="status"/);
  for (const [data, line] of [[{ kind: 'interview' }, 'Interview saved.'], [{ kind: 'reminder', reminder: true }, 'Reminder added.'],
    [{ kind: 'reminder', reminder: true, lost: 'time' }, 'Reminder added. Its time could not be kept.'], [{ kind: 'interview', reminder: true, lost: 'alert' }, 'Interview saved. Its alert could not be kept.'],
    [{ kind: 'interview', reminder: true, noFile: true }, 'Interview saved. The calendar file could not be made. Press Add to calendar to try again.']]) has(savedPage(host, data), line);
  lacks(savedPage(host, { kind: 'interview' }), 'Reminder added', 'Still to say');
});

test('#cancel: not added, or already saved', () => {
  const no = overPage({ kind: 'interview', said: SAID, decision: 'skipped' });
  has(no, 'Interview draft', 'Tasks', `You said: “${SAID}”`, 'You did not add it.');
  const yes = overPage({ kind: 'interview', said: SAID, decision: 'applied', openHref: '/career/applications/12' });
  has(yes, 'This is already saved.', 'Open the job');
  assert.match(page(yes), /href="\/career\/applications\/12"/);
  has(overPage({ kind: 'reminder', said: 'x', decision: 'applied', openHref: '/reminders' }), 'Reminder draft', 'Open Reminders');
});

const run = (over) => ({ id: ID, kind: 'interview-draft', status: 'failed', ai: 'claude', error: 'boom', ...over });
const failed = (over, more = {}) => failPage({ csrf: 'tok' }, { run: run(over), said: SAID, back: BACK, ...more });

test('#fail: failed, stopped or nonsense, the sentence is kept', () => {
  const p = failed();
  has(p, 'Claude could not do it', `You said: “${SAID}”`, 'Claude could not fill this in. Your words are kept above. Nothing was saved.', 'Try again', 'Fill it in myself');
  lacks(p, 'boom');
  assert.match(page(p), new RegExp(`action="/tasks/retry/${ID}"`));
  assert.ok(page(p).includes(`href="${BASE}?by=hand"`));
  has(failed({ status: 'cancelled' }), 'You stopped it. Nothing was saved.', 'Try again');
  has(failed({ error: 'Claude did not answer in the expected shape. Please try again.' }), 'Claude did not answer in the expected shape. Please try again.');
});

test('#not-ready: not set up, or signed out', () => {
  const p = failed({}, { ready: false });
  has(p, 'Claude is not set up yet.', 'Get ready', 'Fill it in myself', `You said: “${SAID}”`);
  lacks(p, 'Try again');
  assert.match(page(p), /href="\/getting-ready"/);
  has(failed({ error: 'Invalid API key · Please run /login' }), 'Sign in to Claude', 'Fill it in myself');
});

// ---- long words, markup, hidden private details, phone width
const EVIL = '<script>alert(1)</script>"\'&';
const SECRET = 'Zzsecretco';
const LONG = `${SECRET}${'x'.repeat(2000)}`;
const every = (word) => {
  const job = { num: 12, company: word, role: `${word} role`, status: 'Applied' };
  const host = { title: 'x', body: html`<header></header>` };
  return [
    which({ said: word, company: word, jobs: [job], open: [job] }),
    which({ said: word, state: 'none', company: word, jobs: [], close: [job], open: [job] }),
    interview({ said: word, job, values: { date: '2026-12-29', time: '15:00', round: `${word} round`, where: `${word} place` }, otherCompany: word, second: { words: word }, before: { date: '2026-12-29', time: '', round: word }, mode: 'change' }),
    interview({ said: word, job, pick: [{ on: 'a', date: '2026-12-29', time: '', round: word }] }),
    reminder({ said: word, values: { what: word, date: '2026-12-29', time: '', repeat: 'none' } }),
    savedPage(host, { kind: 'interview', still: word }),
    overPage({ kind: 'interview', said: word, decision: 'skipped' }),
    failPage({ csrf: 'tok' }, { run: run(), said: word, back: BACK }),
  ];
};

test('markup from the sentence or the AI is only text', () => {
  for (const p of every(EVIL)) {
    assert.doesNotMatch(page(p), /<script/);
    assert.ok(page(p).includes('&lt;script&gt;'), p.title);
    assert.doesNotMatch(String(p.title), /script/);
  }
});

// Every made-up name is inside an element that Hide private details blurs, a text box of its own class, or a hidden label.
function shown(h) {
  const open = [];
  const out = [];
  for (const m of h.matchAll(/<(\/?)([a-z0-9]+)([^>]*?)>|([^<]+)/g)) {
    const [, close, tag, attrs, text] = m;
    if (text !== undefined) { if (text.includes(SECRET) && !open.some((o) => o.safe)) out.push(text.slice(0, 80)); continue; }
    if (close) { while (open.length && open.pop().tag !== tag); continue; }
    const cls = /class="([^"]*)"/.exec(attrs)?.[1].split(' ') ?? [];
    const safe = cls.includes('private') || cls.includes('visually-hidden');
    if (tag === 'input') { if (attrs.includes(SECRET) && !safe && !attrs.includes('type="hidden"')) out.push(attrs); continue; }
    if (tag !== 'br') open.push({ tag, safe });
  }
  return out;
}

test('Hide private details: no name or sentence is left readable', () => {
  assert.equal(shown(`<p>${SECRET}</p>`).length, 1);
  for (const p of every(SECRET)) {
    assert.deepEqual(shown(page(p)), [], p.title);
    assert.doesNotMatch(String(p.title), new RegExp(SECRET));
  }
});

test('very long words and phone width: everything wraps, one column', () => {
  for (const p of every(LONG)) {
    assert.ok(page(p).includes(SECRET));
    assert.match(page(p), /class="say-page"|<header><\/header>/);
  }
  const css = readFileSync(new URL('../static/components.css', import.meta.url), 'utf8');
  assert.match(css, /\.say-page \{ overflow-wrap: anywhere;/);
  assert.match(css, /\.say-fields \{ display: grid; grid-template-columns: repeat\(auto-fit, minmax\(min\(11rem, 100%\), 1fr\)\)/);
  assert.match(css, /\.field-error \{[^}]*color: var\(--danger\)/);
});
