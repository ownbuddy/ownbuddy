// The interview, check-in or reminder a calendar page means, worked out again from the files. Read only.
// calendarEvents(ctx) is made once per page: each file is read once, however many rows ask.
// ctx: { dataDir, today, now (clock function, optional), zone (optional), scriptReads }
// Every answer is { answer: 'ok' | 'missing' | 'past' | 'nodate' | 'unreadable' | 'due' | 'tooBig' }. tooBig has
// `file`. A date that could be identified also has ident, current (null when there is no date), record, listState and,
// when the date and time are real, event: what makeIcs takes, without uid, seq and stamp.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findDate, addDays } from '../dates.mjs';
import { attempt } from '../files.mjs';
import { readModules, isOn } from '../modules.mjs';
import { readTracker } from './tracker.mjs';
import { upcomingInterviews, padTime, INTERVIEW_WINDOW_DAYS } from './interviews.mjs';
import { bookedOf } from './interview-notes.mjs';
import { readFollowUps, isActiveStatus } from './follow-ups.mjs';
import { readCheckIns, isDue, mayHaveCheckIns } from './cadence.mjs';
import { loadBook, findRow } from './reminders-book.mjs';
import { readList, recordFor } from './calendar-list.mjs';
import { machineZone, momentOf, hasEnded, nowOf } from './calendar-time.mjs';

// A short name for one date in an address, so no company or link is written there. It is a plain hash of a guessable
// text, so the date can be worked out from it. Accepted: it stays in the browser history of the person's own Mac.
export const onOf = (key) => createHash('sha256').update(String(key)).digest('hex').slice(0, 12);

const ENDED = new Set(['rejected', 'discarded', 'skip']);
const OLD_NOTES_READ = new Set(['responded', 'assessment', 'interview', 'offer']);
const FROM_INTERVIEW = /^interview:(\d{1,6}):(\d{4}-\d{2}-\d{2})(?: (\d{1,2}:\d{2}))?$/;
const MISSING = Object.freeze({ answer: 'missing' });
const tooBig = (file) => ({ answer: 'tooBig', file });
// No text: the file is there and cannot be read, or there is none.
const noText = (paths) => { const there = paths.find((p) => existsSync(p)); return there ? { answer: 'broken', file: basename(there) } : MISSING; };
const statusOf = (job) => String(job.status).toLowerCase();

export function calendarEvents(ctx) {
  const { dataDir, today } = ctx;
  const zone = ctx.zone ?? machineZone();
  const now = nowOf(ctx, zone);
  const memo = new Map();
  const once = (name, fn) => { if (!memo.has(name)) memo.set(name, fn()); return memo.get(name); };
  const on = (key) => isOn(once('modules', () => readModules(dataDir)), key);
  const list = () => once('list', () => readList(dataDir));
  const tracker = () => once('tracker', () => attempt(() => readTracker(dataDir)));

  const known = (ident, current) => ({ ident, current, record: recordFor(list().events, ident), listState: list().state });

  // A date and a time ('' for a whole day) as an answer with its event.
  function dated(ident, current, fields, answerFor) {
    const chosen = recordFor(list().events, ident)?.alert;
    const extra = chosen === undefined ? {} : { alert: chosen };
    const found = known(ident, { ...current, ...extra });
    const { date, time } = current;
    if (!findDate(date) || (time && !momentOf(date, time, zone))) return { answer: 'unreadable', ...found };
    const saved = found.record?.saved;
    const minutes = time ? saved?.minutes || (ident.kind === 'reminder' ? 30 : 60) : null;
    const event = { ...fields, date, time, zone, now, ...(minutes ? { minutes } : {}), private: saved?.private ?? false, ...extra };
    return { answer: answerFor(minutes), ...found, event };
  }

  // The one job with this number that may have a button, or the answer that says why not.
  function jobOf(num) {
    if (!on('career')) return { none: MISSING };
    const read = tracker();
    if (read.error) return { none: tooBig(read.error.file) };
    if (!read.value) return { none: noText([join(dataDir, 'career', 'data', 'applications.md'), join(dataDir, 'career', 'applications.md')]) };
    const rows = read.value.filter((r) => r.num === num);
    if (rows.length !== 1 || ENDED.has(statusOf(rows[0]))) return { none: MISSING };
    return { job: rows[0], rows: read.value };
  }

  function interviewEntry(job, { key, date, time, round, old }) {
    const ident = { kind: 'interview', num: job.num, company: job.company, key };
    const place = recordFor(list().events, ident)?.place ?? '';
    const fields = { kind: 'interview', company: job.company, role: job.role, round, place };
    const found = dated(ident, { date, time, round, place }, fields, (minutes) => (hasEnded({ date, time, minutes, zone, now }) ? 'past' : 'ok'));
    return { ...found, on: onOf(key), old };
  }

  const bookedEntries = (job) => bookedOf(job.notes).map((b) => interviewEntry(job, { key: b.note, date: b.date, time: padTime(b.time), round: b.round, old: false }));

  // Older notes and active-interviews.md, as the app lists them: the coming 14 days, and the 14 before for "passed".
  const oldRead = (rows) => once('old', () => attempt(() => [addDays(today, -INTERVIEW_WINDOW_DAYS - 1), today]
    .flatMap((from) => upcomingInterviews(dataDir, rows, from))));

  // Its own job, or the only job of that company when the line has no number.
  function isOf(job, rows, i) {
    if (i.num !== null) return i.num === job.num;
    const name = i.company.toLowerCase();
    const same = rows.filter((r) => r.company.toLowerCase() === name);
    return same.length === 1 && same[0] === job;
  }

  function oldEntries(job, rows) {
    const read = oldRead(rows);
    if (read.error) return { error: read.error, entries: [] };
    const taken = new Set(bookedOf(job.notes).map((b) => b.date));
    const found = new Map();
    for (const i of read.value) {
      if (taken.has(i.date) || !isOf(job, rows, i)) continue;
      const key = `old ${i.date}${i.time ? ` ${i.time}` : ''}`;
      found.set(key, { key, date: i.date, time: i.time, round: i.round, old: true });
    }
    return { error: null, entries: [...found.values()].map((e) => interviewEntry(job, e)) };
  }

  // Every interview date of one job. oldRead false: an older date that is not listed may still be there.
  function interviewsOf(num) {
    const { job, rows, none } = jobOf(num);
    if (none) return { ...none, entries: [], oldRead: false };
    const old = oldEntries(job, rows);
    return { answer: 'ok', entries: [...bookedEntries(job), ...old.entries], oldRead: !old.error && OLD_NOTES_READ.has(statusOf(job)) };
  }

  function interview(num, wanted) {
    const { job, rows, none } = jobOf(num);
    if (none) return none;
    const booked = bookedEntries(job).find((e) => e.on === wanted);
    if (booked) return booked;
    const old = oldEntries(job, rows);
    if (old.error) return tooBig(old.error.file);
    return old.entries.find((e) => e.on === wanted) ?? MISSING;
  }

  // The follow-up script's answer, asked once per page, also when it fails. The job page reads its date here too.
  const checkIns = () => once('checkins', () => readCheckIns(ctx.scriptReads?.followupCadence, tracker().value ?? []));

  // The date is the follow-up script's, as on the Check-ins page. failed: the script did not answer.
  async function checkIn(num) {
    const { job, none } = jobOf(num);
    if (none) return none;
    const own = isActiveStatus(job.status);
    if (!own && !mayHaveCheckIns(job.status)) return MISSING;
    const log = once('followups', () => attempt(() => readFollowUps(dataDir)?.log ?? []));
    if (log.error) return tooBig(log.error.file);
    const read = await checkIns();
    if (read.failed !== null || read.error) return { ...MISSING, failed: true };
    if (!read.enabled) return MISSING;
    const entry = read.entries.find((e) => e.num === num);
    if (!own && !entry) return MISSING;
    const ident = { kind: 'checkin', num, company: job.company, key: `cycle ${log.value.filter((l) => l.appNum === num).length}` };
    const date = entry?.nextFollowupDate;
    if (!date) return { answer: 'nodate', ...known(ident, null) };
    const fields = { kind: 'checkin', company: job.company, role: job.role };
    return dated(ident, { date, time: '' }, fields, () => (isDue(entry) || date <= today ? 'due' : 'ok'));
  }

  // The booked interview a reminder was made for, or null when it is a plain reminder now.
  function interviewOfReminder(source) {
    const m = FROM_INTERVIEW.exec(source);
    if (!m || !on('career')) return null;
    const read = tracker();
    if (read.error) return tooBig(read.error.file);
    const num = Number(m[1]);
    const time = padTime(m[3]);
    for (const row of (read.value ?? []).filter((r) => r.num === num)) {
      const b = bookedOf(row.notes).find((x) => x.date === m[2] && padTime(x.time) === time);
      if (b) return interview(num, onOf(b.note));
    }
    return null;
  }

  // A reminder's own note is never read into the event.
  function reminder(id) {
    if (!on('reminders')) return MISSING;
    const book = once('book', () => loadBook(dataDir));
    if (book.tooBig) return tooBig(book.tooBig);
    if (!book.found) return noText([join(dataDir, 'reminders.md')]);
    const r = findRow(book, id);
    if (!r) return MISSING;
    const ident = { kind: 'reminder', num: null, company: null, key: r.id };
    // Done: nothing to add, but the page may still warn about a saved file.
    if (r.list === 'done' || r.status.toLowerCase() === 'done') return { ...MISSING, ...known(ident, null) };
    if (!r.date) return { answer: r.badDate ? 'unreadable' : 'nodate', ...known(ident, null) };
    // Its time is kept in the calendar list, not in reminders.md.
    const time = recordFor(list().events, ident)?.time ?? '';
    const own = () => dated(ident, { date: r.date, time }, { kind: 'reminder', what: r.what },
      (minutes) => (r.date < today || (time && hasEnded({ date: r.date, time, minutes, zone, now })) ? 'past' : 'ok'));
    const theirs = r.date < today ? null : interviewOfReminder(r.source);
    return theirs ? { ...theirs, fromReminder: true } : { ...own(), repeat: r.repeat };
  }

  return { list, interview, interviewsOf, checkIn, checkIns, reminder };
}
