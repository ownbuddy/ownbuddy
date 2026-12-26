// Finding the current interview, check-in or reminder behind a calendar page. All data is made up, in temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarEvents, onOf } from '../src/data/calendar-events.mjs';
import { makeIcs } from '../src/data/ics.mjs';
import { keepInterview, changeList, saveEvent } from '../src/data/calendar-list.mjs';
import { MAX_BYTES } from '../src/files.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

const TODAY = '2026-12-26';
const ZONE = 'Europe/Berlin';
const NOW = Date.parse('2026-12-26T10:54:00Z'); // 11:54 in Berlin
const BIG = 'x'.repeat(MAX_BYTES + 1);
const note = (date, time = '', round = '') => `interview booked ${date}${time ? ` ${time}` : ''}${round ? ` (round: ${round})` : ''}`;

const tracker = (rows) => `# Applications\n\n| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n${rows
  .map(([num, company, status, notes = '']) => `| ${num} | 2026-12-01 | ${company} | Baker | 4.0/5 | ${status} | ${notes} |`).join('\n')}\n`;
const reminders = (rows) => `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n${rows
  .map(([id, due, what, source = 'manual', repeat = '']) => `| ${due} | ${what} | other | ${source} | open | secret note | ${id} | ${repeat} |`).join('\n')}\n\n## Done\n\n| Due | What | Module | Done on | Note | Id |\n|---|---|---|---|---|---|\n| 2026-12-29 | Old thing | other | 2026-12-20 | | old-thing |\n`;
const active = (rows) => `| Company | Role | Round | Date/Time |\n|---|---|---|---|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;

function world(t, { jobs, dues, others, followups, entries, files = {} } = {}) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  const all = { ...files };
  if (jobs) all['career/applications.md'] = tracker(jobs);
  if (dues) all['reminders.md'] = reminders(dues);
  if (others) all['career/active-interviews.md'] = active(others);
  if (followups) all['career/follow-ups.md'] = `| appNum | date | channel |\n|---|---|---|\n${followups.map(([n, d]) => `| ${n} | ${d} | email |`).join('\n')}\n`;
  writeFiles(temp.dataDir, all);
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  const scriptReads = entries ? { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries } }) } : {};
  const ctx = { dataDir: temp.dataDir, today: TODAY, now: () => NOW, zone: ZONE, scriptReads };
  return { ...temp, ctx, events: () => calendarEvents(ctx) };
}
const interview = (w, key, num = 12) => w.events().interview(num, onOf(key));
const entry = (date, urgency = 'waiting', num = 12) => ({ num, company: 'Example Co', role: 'Baker', status: 'Applied', urgency, nextFollowupDate: date, daysSinceApplication: 3, followupCount: 0 });
const JOB = [12, 'Example Co', 'Interview', note('2026-12-29', '14:00', 'Second round')];

test('the address part is 12 hex characters and holds no name', () => {
  assert.match(onOf(note('2026-12-29', '14:00')), /^[0-9a-f]{12}$/);
});

test('a booked interview: event, identity, and the stored place', (t) => {
  const w = world(t, { jobs: [JOB] });
  changeList(w.dataDir, TODAY, (e) => keepInterview(e, { num: 12, company: 'Example Co', from: null, to: JOB[3], place: 'Room 4' }));
  const f = interview(w, JOB[3]);
  assert.equal(f.answer, 'ok');
  assert.deepEqual(f.ident, { kind: 'interview', num: 12, company: 'Example Co', key: JOB[3] });
  assert.deepEqual(f.current, { date: '2026-12-29', time: '14:00', round: 'Second round', place: 'Room 4' });
  assert.deepEqual(f.event, { kind: 'interview', company: 'Example Co', role: 'Baker', date: '2026-12-29', time: '14:00', round: 'Second round', place: 'Room 4', zone: ZONE, now: NOW, minutes: 60, private: false });
  assert.equal(f.listState, 'ok');
  assert.match(makeIcs({ ...f.event, uid: 'u', seq: 1, stamp: '20261226T105400Z' }), /DTSTART:20261229T130000Z/);
});

test('the choices of the last file are filled in again', (t) => {
  const w = world(t, { jobs: [JOB] });
  const ident = { kind: 'interview', num: 12, company: 'Example Co', key: JOB[3] };
  saveEvent(w.dataDir, ident, { today: TODAY, now: new Date(NOW), date: '2026-12-29', time: '14:00', round: 'Second round', place: '', minutes: 90, private: true, build: () => 'x' });
  const f = interview(w, JOB[3]);
  assert.equal(f.event.minutes, 90);
  assert.equal(f.event.private, true);
  assert.equal(f.record.saved.minutes, 90);
});

test('today: ended is past, still running or later is ok, no time lasts the day', (t) => {
  const notes = [note(TODAY, '9:00'), note(TODAY, '11:00'), note(TODAY, '15:00'), note(TODAY), note('2026-12-25')];
  const w = world(t, { jobs: [[12, 'Example Co', 'Interview', notes.join('; ')]] });
  assert.deepEqual(notes.map((n) => interview(w, n).answer), ['past', 'ok', 'ok', 'ok', 'past']);
});

test('a date or time that is not real is unreadable', (t) => {
  const notes = [note('2026-12-29', '25:99'), note('2026-02-30')];
  const w = world(t, { jobs: [[12, 'Example Co', 'Interview', notes.join('; ')]] });
  assert.deepEqual(notes.map((n) => interview(w, n).answer), ['unreadable', 'unreadable']);
});

test('missing: no file, unknown job or date, ended job, number used twice, module off', (t) => {
  assert.equal(interview(world(t), JOB[3]).answer, 'missing');
  const w = world(t, { jobs: [JOB, [13, 'Other Co', 'Rejected', JOB[3]], [14, 'Twice Co', 'Interview', JOB[3]], [14, 'Again Co', 'Interview', JOB[3]]] });
  assert.equal(interview(w, note('2027-01-01')).answer, 'missing');
  assert.equal(interview(w, JOB[3], 99).answer, 'missing');
  assert.equal(interview(w, JOB[3], 13).answer, 'missing');
  assert.equal(interview(w, JOB[3], 14).answer, 'missing');
  setModule(w.dataDir, 'career', false);
  assert.equal(interview(w, JOB[3]).answer, 'missing');
});

test('a tracker that is too big says which file', (t) => {
  const w = world(t, { files: { 'career/applications.md': BIG } });
  assert.deepEqual(interview(w, JOB[3]), { answer: 'tooBig', file: 'applications.md' });
});

test('a broken list of files still finds the date', (t) => {
  const w = world(t, { jobs: [JOB], files: { 'ui-state/calendar.json': '{' } });
  const f = interview(w, JOB[3]);
  assert.deepEqual([f.answer, f.listState, f.record], ['ok', 'broken', null]);
});

test('older notes and active-interviews.md: with a matching job, without, and two jobs at one company', (t) => {
  const w = world(t, {
    jobs: [[12, 'Example Co', 'Interview', 'phone call 2026-12-28 9:30'], [20, 'Pair Co', 'Applied'], [21, 'Pair Co', 'Applied'], [30, 'Solo Co', 'Applied']],
    others: [['Solo Co', 'Baker', 'Final', '2026-12-30 16:00'], ['Pair Co', 'Baker', '', '2026-12-30'], ['Nobody Co', 'Baker', '', '2026-12-30'], ['Solo Co', 'Baker', '', '2026-12-20']],
  });
  const a = interview(w, 'old 2026-12-28 09:30');
  assert.deepEqual([a.answer, a.old, a.event.time], ['ok', true, '09:30']);
  const solo = interview(w, 'old 2026-12-30 16:00', 30);
  assert.deepEqual([solo.answer, solo.event.round, solo.ident.company], ['ok', 'Final', 'Solo Co']);
  assert.equal(interview(w, 'old 2026-12-20', 30).answer, 'past');
  for (const n of [20, 21]) assert.equal(interview(w, 'old 2026-12-30', n).answer, 'missing');
});

test('the dates of one job: a booked note is not listed a second time as an older one', (t) => {
  const w = world(t, { jobs: [JOB], others: [['Example Co', 'Baker', '', '2026-12-29 14:00'], ['Example Co', 'Baker', '', '2027-01-02']] });
  const all = w.events().interviewsOf(12);
  assert.deepEqual([all.answer, all.oldRead], ['ok', true]);
  assert.deepEqual(all.entries.map((e) => e.ident.key), [JOB[3], 'old 2027-01-02']);
});

test('active-interviews.md too big: booked dates work, older ones cannot be judged', (t) => {
  const w = world(t, { jobs: [JOB], files: { 'career/active-interviews.md': BIG } });
  assert.equal(interview(w, JOB[3]).answer, 'ok');
  assert.deepEqual(interview(w, 'old 2026-12-30'), { answer: 'tooBig', file: 'active-interviews.md' });
  assert.deepEqual([w.events().interviewsOf(12).oldRead, w.events().interviewsOf(12).entries.length], [false, 1]);
});

test('a check-in: all day, and its identity counts the logged ones', async (t) => {
  const w = world(t, { jobs: [[12, 'Example Co', 'Applied']], followups: [[12, '2026-12-20'], [99, '2026-12-20']], entries: [entry('2027-01-04')] });
  const f = await w.events().checkIn(12);
  assert.equal(f.answer, 'ok');
  assert.deepEqual(f.ident, { kind: 'checkin', num: 12, company: 'Example Co', key: 'cycle 1' });
  assert.deepEqual([f.event.kind, f.event.date, f.event.time, f.event.role], ['checkin', '2027-01-04', '', 'Baker']);
});

test('a check-in that is due, without a date or unreadable', async (t) => {
  const answerFor = async (entries) => (await world(t, { jobs: [[12, 'Example Co', 'Applied']], entries }).events().checkIn(12)).answer;
  assert.equal(await answerFor([entry(TODAY)]), 'due');
  assert.equal(await answerFor([entry('2026-12-01')]), 'due');
  assert.equal(await answerFor([entry('2026-12-27', 'urgent')]), 'due');
  assert.equal(await answerFor([entry(null, 'cold')]), 'nodate');
  assert.equal(await answerFor([]), 'nodate');
  assert.equal(await answerFor([entry('soon')]), 'unreadable');
});

test('a check-in: script failed, number used twice, ended job, module off, follow-ups too big', async (t) => {
  const failed = await world(t, { jobs: [[12, 'Example Co', 'Applied']] }).events().checkIn(12);
  assert.deepEqual([failed.answer, failed.failed], ['missing', true]);
  const entries = [entry('2027-01-04')];
  const w = world(t, { jobs: [[12, 'Example Co', 'Applied'], [12, 'Two Co', 'Applied']], entries });
  assert.equal((await w.events().checkIn(12)).answer, 'missing');
  const ended = world(t, { jobs: [[12, 'Example Co', 'SKIP']], entries });
  assert.equal((await ended.events().checkIn(12)).answer, 'missing');
  const big = world(t, { jobs: [[12, 'Example Co', 'Applied']], entries, files: { 'career/follow-ups.md': BIG } });
  assert.deepEqual(await big.events().checkIn(12), { answer: 'tooBig', file: 'follow-ups.md' });
  const off = world(t, { jobs: [[12, 'Example Co', 'Applied']], entries });
  setModule(off.dataDir, 'career', false);
  assert.equal((await off.events().checkIn(12)).answer, 'missing');
});

test('a reminder: all day, its note never passed on, repeat told', (t) => {
  const w = world(t, { dues: [['rent', TODAY, 'Pay rent', 'manual', 'monthly']] });
  const f = w.events().reminder('rent');
  assert.deepEqual([f.answer, f.repeat], ['ok', 'monthly']);
  assert.deepEqual(f.ident, { kind: 'reminder', num: null, company: null, key: 'rent' });
  assert.deepEqual(f.event, { kind: 'reminder', what: 'Pay rent', date: TODAY, time: '', zone: ZONE, now: NOW, private: false });
  assert.ok(!JSON.stringify(f).includes('secret note'));
});

test('a reminder that is overdue, undated, unreadable, done, gone, off or too big', (t) => {
  const w = world(t, { dues: [['late', '2026-12-25', 'a'], ['none', '', 'b'], ['bad', 'soon', 'c']] });
  const of = (id) => w.events().reminder(id).answer;
  assert.deepEqual(['late', 'none', 'bad', 'old-thing', 'nothing'].map(of), ['past', 'nodate', 'unreadable', 'missing', 'missing']);
  setModule(w.dataDir, 'reminders', false);
  assert.equal(of('late'), 'missing');
  assert.equal(world(t).events().reminder('rent').answer, 'missing');
  assert.deepEqual(world(t, { files: { 'reminders.md': BIG } }).events().reminder('rent'), { answer: 'tooBig', file: 'reminders.md' });
});

test('a reminder an interview made gives the interview, else it is a plain reminder', (t) => {
  const dues = [['iv', '2026-12-29', 'Interview with Example Co', 'interview:12:2026-12-29 14:00'], ['gone', '2026-12-30', 'x', 'interview:12:2026-12-30']];
  const w = world(t, { jobs: [JOB], dues });
  const f = w.events().reminder('iv');
  assert.deepEqual([f.answer, f.ident.kind, f.ident.key, f.fromReminder], ['ok', 'interview', JOB[3], true]);
  assert.equal(w.events().reminder('gone').ident.kind, 'reminder');
  setModule(w.dataDir, 'career', false);
  assert.equal(w.events().reminder('iv').ident.kind, 'reminder');
  const ended = world(t, { jobs: [[12, 'Example Co', 'Rejected', JOB[3]]], dues });
  assert.equal(ended.events().reminder('iv').answer, 'missing');
});

test('one page reads the list once', (t) => {
  const w = world(t, { jobs: [JOB] });
  const page = w.events();
  assert.equal(page.list().events.length, 0);
  mkdirSync(join(w.dataDir, 'ui-state'), { recursive: true });
  writeFileSync(join(w.dataDir, 'ui-state', 'calendar.json'), '{');
  assert.equal(page.interview(12, onOf(JOB[3])).listState, 'ok');
});
