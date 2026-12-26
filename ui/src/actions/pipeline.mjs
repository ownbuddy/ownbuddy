// Row actions: mark the tailored PDF ready, delete a row (dry run shown first).
import { pickRows } from './status.mjs';
import { readTracker } from '../data/tracker.mjs';
import { readList, recordsFor } from '../data/calendar-list.mjs';
import { app } from '../html.mjs';
import { friendlyDate } from '../pages/route/job.mjs';

const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum });
const sharedMessage = (num) => `Another row also uses the number ${num}, so deleting by number would remove both. Fix the numbering first.`;
const isShared = (dataDir, num) => (readTracker(dataDir) || []).filter((r) => r.num === num).length > 1;
const label = (r) => `Row ${r.num}, ${r.company}, ${r.role}, status ${r.status}`;

// Deleting removes the job page, so nothing could warn later: the question names the dates a calendar still has.
function inCalendar(row, ctx) {
  const ahead = recordsFor(readList(ctx.dataDir).events, row.num, row.company)
    .filter((r) => r.saved && r.saved.date >= ctx.today)
    .sort((a, b) => b.kind.localeCompare(a.kind) || a.saved.date.localeCompare(b.saved.date)); // interviews first
  if (!ahead.length) return [];
  const said = ahead.map(({ kind, saved }) => `${kind === 'checkin' ? 'follow-up' : 'interview'}, ${friendlyDate(saved.date, ctx.today)}${saved.time ? `, ${saved.time}` : ''}`);
  // app(): the line holds only the app's words and dates, so the new look may say "check-in" for "follow-up".
  return [app(`Your calendar may still have: ${said.join('; ')}. Delete ${ahead.length === 1 ? 'it' : 'them'} there by hand.`)];
}

function oneRow(fields, ctx) {
  const picked = pickRows(fields, ctx.dataDir);
  if (picked.error) return picked;
  if (picked.rows.length !== 1) return { error: 'Choose exactly one row.' };
  return { row: picked.rows[0] };
}

export const actions = {
  'pdf-ready': {
    validate(fields, ctx) {
      const r = oneRow(fields, ctx);
      if (r.error) return r;
      if (r.row.reportNum === null) return { error: 'This row has no report, so there is no PDF to mark.' };
      return { args: { row: snap(r.row) } };
    },
    plan({ row }) {
      return {
        sentence: `Mark the PDF of application ${row.num}, ${row.company}, as ready.`,
        rows: [label(row)],
        warning: null,
        steps: [{ kind: 'markPdfReady', params: { report: row.reportNum } }],
        dry: { kind: 'markPdfReady', params: { report: row.reportNum, dryRun: true } },
        snapshot: { rows: [row] },
        undo: null,
      };
    },
  },
  delete: {
    validate(fields, ctx) {
      const r = oneRow(fields, ctx);
      if (r.error) return r;
      if (isShared(ctx.dataDir, r.row.num)) return { error: sharedMessage(r.row.num) };
      return { args: { row: snap(r.row) } };
    },
    plan({ row }, ctx) {
      return {
        sentence: `Delete application ${row.num}, ${row.company}, ${row.role}, from the tracker.`,
        rows: [label(row), ...inCalendar(row, ctx)],
        warning: 'This removes the row from the tracker. The other rows keep their numbers. It cannot be undone here. A copy of the tracker from before the delete is kept, and only the last copy is kept.',
        steps: [{ kind: 'trackerDelete', params: { num: row.num } }],
        dry: { kind: 'trackerDelete', params: { num: row.num, dryRun: true } },
        snapshot: { rows: [{ ...row, sole: true }] },
        undo: null,
      };
    },
  },
};
