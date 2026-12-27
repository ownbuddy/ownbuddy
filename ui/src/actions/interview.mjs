// Type in an interview date for an application, change it or take it off. One confirmed write of the tracker note, and
// one line in Reminders that follows it. The meeting link or place is not part of the note: it is kept in the calendar
// list, and it never goes into plan args that are logged.
import { HttpError, one } from '../http.mjs';
import { findDate } from '../dates.mjs';
import { padTime } from '../data/interviews.mjs';
import { bookedOf, noteOf, removedNote, cleanRound } from '../data/interview-notes.mjs';
import { change, addTo, remove, loadBook } from '../data/reminders-book.mjs';
import { readList, recordFor, changeList, checkPlace, keepInterview, removeInterview } from '../data/calendar-list.mjs';
import { readTracker } from '../data/tracker.mjs';
import { pickRows } from './status.mjs';
import { logWords } from '../phone/request.mjs';

const OPEN = new Set(['responded', 'assessment', 'interview', 'offer']); // statuses whose interviews are read
const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum });
export const sourceOf = (num, i) => `interview:${num}:${i.date} ${i.time}`.trim();
const LIST_BROKEN = 'Ownbuddy could not read calendar.json. Nothing was changed. Ask Claude to fix the file.';
const LIST_NOT_WRITTEN = 'Could not save the meeting link or place. Nothing was changed. Try again.';
const ident = (row, key) => ({ kind: 'interview', num: row.num, company: row.company, key });
const said = (i) => `${i.date}${i.time ? ` at ${i.time}` : ', no time set'}${i.round ? `, ${i.round}` : ''}`;

function pick(fields, ctx) {
  const picked = pickRows(fields, ctx.dataDir);
  if (picked.error) return picked;
  if (picked.rows.length !== 1) return { error: 'Choose exactly one job.' };
  const [row] = picked.rows;
  const old = one(fields, 'old').trim();
  const was = old ? bookedOf(row.notes).find((b) => b.note === old) : null;
  if (old && !was) return { error: 'That interview date changed in the meantime. Open the job again.' };
  if (loadBook(ctx.dataDir).tooBig) return { error: 'The reminders file is too big to change. Make it smaller first.' };
  return { row, was };
}

function typed(fields) {
  const date = one(fields, 'date').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !findDate(date)) return { error: 'Choose the date of the interview.' };
  const raw = one(fields, 'time').trim();
  const time = padTime(raw);
  if (raw && !(time && time < '24:00' && Number(time.slice(3)) < 60)) return { error: 'The time must look like 14:30.' };
  return { date, time, round: cleanRound(one(fields, 'round')) };
}

// place is undefined when the field was not sent (a page opened before it existed): the stored one stays.
function typedPlace(fields) {
  if (!fields.has('where')) return {};
  const checked = checkPlace(one(fields, 'where'));
  return checked.ok ? { place: checked.place } : { error: checked.error };
}

// The calendar list follows the note. The tracker is already written, so a failure is only reported, without the place.
function followList(ctx, change) {
  const done = changeList(ctx.dataDir, ctx.today, change);
  if (!done.ok && done.reason === 'write') console.error('calendar list not written');
}

// After the note is written: the old reminder goes, the new one comes.
function settled(plan, seq, ctx) {
  if (!seq?.ok) return;
  const { row, was, now, place } = plan.args;
  followList(ctx, (events) => (now
    ? keepInterview(events, { num: row.num, company: row.company, from: was?.note ?? null, to: noteOf(now), place })
    : removeInterview(events, ident(row, was.note))));
  try {
    change(ctx.dataDir, ctx.today, (book) => {
      for (const i of [was, now].filter(Boolean)) {
        for (const r of book.open.filter((x) => x.source === sourceOf(row.num, i))) remove(book, ctx.today, r.id);
      }
      if (!now) return;
      addTo(book, ctx.today, { what: `Interview with ${row.company}${now.time ? ` at ${now.time}` : ''}${now.round ? ` (${now.round})` : ''}`,
        due: now.date, module: 'career', source: sourceOf(row.num, now), link: `/career/applications/${row.num}` });
    });
  } catch (e) { console.error(`interview reminder not written: ${logWords(e)}`); }
}

const plan = (row, fields) => ({
  nothing: false, warning: null, snapshot: { rows: [row] }, undo: null, dry: null,
  ...fields,
});

export const actions = {
  'interview-date': {
    validate(fields, ctx) {
      const p = pick(fields, ctx);
      if (p.error) return p;
      const now = typed(fields);
      if (now.error) return now;
      const { place, error } = typedPlace(fields);
      if (error) return { error };
      const list = readList(ctx.dataDir);
      if (place && list.state !== 'ok') return { error: LIST_BROKEN };
      const placeOnly = !!p.was && noteOf(p.was) === noteOf(now);
      if (placeOnly && (place === undefined || place === (recordFor(list.events, ident(p.row, p.was.note))?.place ?? ''))) return { error: 'Nothing was changed.' };
      return { args: { row: { ...snap(p.row) }, was: p.was, now, place, placeOnly } };
    },
    plan({ row, was, now, place, placeOnly }, ctx) {
      const status = OPEN.has(String(row.status).toLowerCase()) ? row.status : 'Interview';
      const placeRow = place ? [`Meeting link or place: ${place}`] : [];
      const logArgs = { row, was, now }; // never the place: a meeting link often holds a passcode
      if (placeOnly) {
        return plan(row, {
          sentence: `${place ? 'Change' : 'Remove'} the meeting link or place of the interview for application ${row.num}, ${row.company}.`,
          rows: [`Interview: ${said(now)}`, ...placeRow], steps: [], logArgs,
        });
      }
      return plan(row, {
        sentence: `${was ? 'Change the' : 'Add an'} interview for application ${row.num}, ${row.company}: ${said(now)}.`,
        warning: now.date < ctx.today ? `${now.date} is in the past. Check the date.` : null,
        rows: [...(was ? [`Before: ${said(was)}`] : []), `Interview: ${said(now)}`, ...placeRow,
          ...(status !== row.status ? [`The status changes from ${row.status} to ${status}.`] : []),
          `Reminders ${was ? 'updates its line' : 'gets one line'} for it.`],
        steps: [{ kind: 'setStatus', params: { row: row.num, status, expect: row.status, note: noteOf(now), ...(was ? { replaceNote: was.note } : {}) } }],
        generic: true, logArgs, // generic: the usual write path, not confirmed() below
      });
    },
    // Only the meeting link or place changed: the calendar list is written, the tracker is not touched.
    confirmed({ args }, ctx) {
      const { row, was, place } = args;
      const there = (readTracker(ctx.dataDir) ?? []).find((r) => r.num === row.num && r.company === row.company);
      if (!there || !bookedOf(there.notes).some((b) => b.note === was.note)) throw new HttpError(409, 'That interview date changed in the meantime. Open the job again.');
      const done = changeList(ctx.dataDir, ctx.today, (events) => keepInterview(events, { num: row.num, company: row.company, from: was.note, to: was.note, place }));
      if (!done.ok) throw new HttpError(409, done.reason === 'broken' ? LIST_BROKEN : LIST_NOT_WRITTEN);
      return { redirect: `/career/applications/${row.num}#interview-date` };
    },
    settled,
  },
  'interview-remove': {
    validate(fields, ctx) {
      const p = pick(fields, ctx);
      if (p.error) return p;
      return p.was ? { args: { row: snap(p.row), was: p.was, now: null } } : { error: 'Choose the interview date to remove.' };
    },
    plan({ row, was }) {
      return plan(row, {
        sentence: `Remove the interview on ${said(was)} from application ${row.num}, ${row.company}.`,
        rows: [`Interview: ${said(was)}`, 'Its line in Reminders is removed. The status stays as it is.'],
        steps: [{ kind: 'setStatus', params: { row: row.num, status: row.status, expect: row.status, note: removedNote(was), replaceNote: was.note } }],
      });
    },
    settled,
  },
};
