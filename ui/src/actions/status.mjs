// Status actions: change one or many rows (one plan, every row listed) and undo the last change of a row.
import { readTracker, STATUS_ORDER } from '../data/tracker.mjs';
import { one } from '../http.mjs';
import { cleanText } from '../run/kinds.mjs';
import { findEntry, statusUndoValid } from './undo-rule.mjs';
import { recordSent } from '../data/career-write.mjs';

export const BULK_CAP = 50;
const NUM = /^\d{1,6}$/;

// Tracker rows by number from the form field n (repeatable). Returns { rows } or { error }.
export function pickRows(fields, dataDir) {
  const raw = fields.getAll('n').map((s) => s.trim());
  if (raw.length === 0) return { error: 'Choose at least one row.' };
  if (!raw.every((n) => NUM.test(n))) return { error: 'A row number is not a number.' };
  const nums = [...new Set(raw.map(Number))]; // 5 and 05 are the same row
  if (nums.length > BULK_CAP) return { error: `Choose at most ${BULK_CAP} rows at a time.` };
  const tracker = readTracker(dataDir);
  if (!tracker) return { error: 'There is no tracker file.' };
  const rows = [];
  for (const n of nums) {
    const row = tracker.find((r) => r.num === n && !r.dup);
    if (!row) return { error: `There is no row ${n}.` };
    rows.push(row);
  }
  return { rows };
}

const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum });
const label = (r) => `Row ${r.num}, ${r.company}, ${r.role}`;

export const actions = {
  status: {
    validate(fields, ctx) {
      const status = one(fields, 'status');
      if (!STATUS_ORDER.includes(status)) return { error: 'That status is not on the list.' };
      const picked = pickRows(fields, ctx.dataDir);
      if (picked.error) return picked;
      const note = cleanText(one(fields, 'note')); // the same cleaning the script call applies, so the stored note is what is passed
      return { args: { rows: picked.rows.map(snap), status, ...(note ? { note } : {}) } };
    },
    plan(args) {
      const { rows, status, note } = args;
      const many = rows.length > 1;
      const nothing = rows.every((r) => r.status === status);
      const expect = (r) => (STATUS_ORDER.includes(r.status) ? { expect: r.status } : {});
      return {
        nothing,
        change: many ? null : { num: rows[0].num, from: rows[0].status, to: status },
        sentence: nothing
          ? `Nothing to change: ${many ? `all ${rows.length} rows are` : `application ${rows[0].num}, ${rows[0].company}, is`} already ${status}.`
          : many
          ? `Set the status of ${rows.length} rows to ${status}.`
          : `Set application ${rows[0].num}, ${rows[0].company}, from ${rows[0].status} to ${status}.`,
        rows: rows.map((r) => `${label(r)}: ${r.status} to ${status}`),
        warning: many ? `This changes ${rows.length} rows at once.` : null,
        steps: rows.map((r) => ({ kind: 'setStatus', params: { row: r.num, status, ...expect(r), ...(note ? { note } : {}) } })),
        dry: many || nothing ? null : { kind: 'setStatus', params: { row: rows[0].num, status, ...expect(rows[0]), dryRun: true } },
        snapshot: { rows },
        undo: many ? null : { action: 'status-undo', fields: { n: String(rows[0].num), to: status }, label: 'Undo this status change' },
      };
    },
    // Marked Applied: keep a copy of the CV, the cover letter and the posting that went out (What you sent).
    settled(plan, seq, ctx) {
      if (plan.args?.status !== 'Applied' || !seq?.ok || !ctx?.dataDir) return;
      for (const r of plan.args.rows ?? []) recordSent(ctx.dataDir, r, ctx.today);
    },
  },
  'status-undo': {
    validate(fields, ctx) {
      const picked = pickRows(fields, ctx.dataDir);
      if (picked.error) return picked;
      if (picked.rows.length !== 1) return { error: 'Undo works on one row at a time.' };
      const to = one(fields, 'to');
      if (!STATUS_ORDER.includes(to)) return { error: 'This undo link is out of date: it does not say which status it took the row to.' };
      const [row] = picked.rows;
      if (row.status !== to) return { error: `This undo is out of date: row ${row.num} is now ${row.status}, not ${to}. It was changed again after that change.` };
      const entryId = one(fields, 'entry');
      const entry = findEntry(ctx.state, entryId);
      const here = entry?.change?.num === row.num && entry.change.to === to;
      if (!here || !statusUndoValid(entry, ctx.dataDir, ctx.state)) return { error: 'This undo is out of date: that change was already undone or the row was changed again.' };
      return { args: { rows: picked.rows.map(snap), to, entryId } };
    },
    // Asked again when Yes is pressed.
    recheck(plan, ctx) {
      return statusUndoValid(findEntry(ctx.state, plan.args.entryId), ctx.dataDir, ctx.state) ? '' : 'This undo is out of date: that change was already undone or the row was changed again.';
    },
    plan(args) {
      const [r] = args.rows;
      return {
        sentence: `Undo the last status change of application ${r.num}, ${r.company}.`,
        rows: [`${label(r)}: now ${r.status}`],
        warning: null,
        steps: [{ kind: 'setStatus', params: { row: r.num, undo: true } }],
        dry: { kind: 'setStatus', params: { row: r.num, undo: true, dryRun: true } },
        snapshot: { rows: args.rows },
        undid: { num: r.num },
        undo: null,
      };
    },
  },
};
