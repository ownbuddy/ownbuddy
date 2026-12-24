// Type in an interview date for an application, change it or take it off. One confirmed write of the tracker note, and
// one line in Reminders that follows it.
import { one } from '../http.mjs';
import { findDate } from '../dates.mjs';
import { padTime } from '../data/interviews.mjs';
import { bookedOf, noteOf, removedNote, cleanRound } from '../data/interview-notes.mjs';
import { change, addTo, remove, loadBook } from '../data/reminders-book.mjs';
import { pickRows } from './status.mjs';

const OPEN = new Set(['responded', 'assessment', 'interview', 'offer']); // statuses whose interviews are read
const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum });
const sourceOf = (num, i) => `interview:${num}:${i.date} ${i.time}`.trim();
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

// After the note is written: the old reminder goes, the new one comes.
function settled(plan, seq, ctx) {
  if (!seq?.ok) return;
  const { row, was, now } = plan.args;
  try {
    change(ctx.dataDir, ctx.today, (book) => {
      for (const i of [was, now].filter(Boolean)) {
        for (const r of book.open.filter((x) => x.source === sourceOf(row.num, i))) remove(book, ctx.today, r.id);
      }
      if (!now) return;
      addTo(book, ctx.today, { what: `Interview with ${row.company}${now.time ? ` at ${now.time}` : ''}${now.round ? ` (${now.round})` : ''}`,
        due: now.date, module: 'career', source: sourceOf(row.num, now), link: `/career/applications/${row.num}` });
    });
  } catch (e) { console.error(`interview reminder not written: ${e.message}`); }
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
      if (p.was && noteOf(p.was) === noteOf(now)) return { error: 'Nothing was changed.' };
      return { args: { row: { ...snap(p.row) }, was: p.was, now } };
    },
    plan({ row, was, now }, ctx) {
      const status = OPEN.has(String(row.status).toLowerCase()) ? row.status : 'Interview';
      return plan(row, {
        sentence: `${was ? 'Change the' : 'Add an'} interview for application ${row.num}, ${row.company}: ${said(now)}.`,
        warning: now.date < ctx.today ? `${now.date} is in the past. Check the date.` : null,
        rows: [...(was ? [`Before: ${said(was)}`] : []), `Interview: ${said(now)}`,
          ...(status !== row.status ? [`The status changes from ${row.status} to ${status}.`] : []),
          `Reminders ${was ? 'updates its line' : 'gets one line'} for it.`],
        steps: [{ kind: 'setStatus', params: { row: row.num, status, expect: row.status, note: noteOf(now), ...(was ? { replaceNote: was.note } : {}) } }],
      });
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
