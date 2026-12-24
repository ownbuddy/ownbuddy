// Follow-up actions: record that a follow-up was sent, move the next follow-up date, clear a pinned date, seed the first one.
// An action is { validate(fields, ctx), plan(args, ctx) }. The note and contact the founder types are kept
// out of the action log (only their lengths are logged).
// drafts: POST /career/draft/<name> handlers (none here).
import { readTracker } from '../data/tracker.mjs';
import { one } from '../http.mjs';
import { cleanText } from '../run/kinds.mjs';
import { addDays } from '../dates.mjs';

const NUM = /^\d{1,6}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const CHANNELS = ['Email', 'LinkedIn', 'Phone', 'Other'];

const isRealDay = (s) => DAY.test(s) && addDays(s, 0) === s;
const snap = (r) => ({ num: r.num, company: r.company, role: r.role, status: r.status, reportNum: r.reportNum, sole: true });

// The tracker row for the field n. The number must belong to exactly one row.
function pickRow(fields, dataDir) {
  const raw = one(fields, 'n').trim();
  if (!NUM.test(raw)) return { error: 'The application number is not a number.' };
  const tracker = readTracker(dataDir);
  if (!tracker) return { error: 'There is no tracker file.' };
  const mine = tracker.filter((r) => r.num === Number(raw));
  if (mine.length === 0) return { error: `There is no application ${Number(raw)}.` };
  if (mine.length > 1) return { error: `More than one row uses the number ${Number(raw)}, so it is not changed here.` };
  return { row: mine[0] };
}

export const actions = {
  'followup-log': {
    validate(fields, ctx) {
      const picked = pickRow(fields, ctx.dataDir);
      if (picked.error) return picked;
      const date = one(fields, 'date').trim();
      if (date && !isRealDay(date)) return { error: 'The date must be a real date like 2026-12-31.' };
      if (date && date > ctx.today) return { error: 'The date cannot be in the future.' };
      const channel = one(fields, 'channel').trim();
      if (channel && !CHANNELS.includes(channel)) return { error: 'That channel is not on the list.' };
      const contact = cleanText(one(fields, 'contact'), 120);
      const note = cleanText(one(fields, 'note'), 500);
      return { args: { row: snap(picked.row), ...(date ? { date } : {}), ...(channel ? { channel } : {}), ...(contact ? { contact } : {}), ...(note ? { note } : {}) } };
    },
    plan(args, ctx) {
      const { row, date, channel, contact, note } = args;
      const when = !date || date === ctx.today ? 'today' : `on ${date}`;
      const params = { n: row.num, ...(date ? { date } : {}), ...(channel ? { channel } : {}), ...(contact ? { contact } : {}), ...(note ? { note } : {}) };
      return {
        sentence: `Record that you followed up on application ${row.num}, ${row.company}, ${when} by ${channel || 'Other'}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}: a follow-up is added`],
        warning: null,
        steps: [{ kind: 'followupLog', params }],
        dry: { kind: 'followupLog', params: { ...params, dryRun: true } },
        snapshot: { rows: [row] },
        logArgs: { n: row.num, ...(date ? { date } : {}), ...(channel ? { channel } : {}), ...(contact ? { contactLength: contact.length } : {}), ...(note ? { noteLength: note.length } : {}) },
        undo: null,
      };
    },
  },
  'followup-snooze': {
    validate(fields, ctx) {
      const picked = pickRow(fields, ctx.dataDir);
      if (picked.error) return picked;
      const date = one(fields, 'date').trim();
      if (!isRealDay(date)) return { error: 'The date must be a real date like 2026-12-31.' };
      if (date < ctx.today) return { error: 'The date cannot be in the past.' };
      return { args: { row: snap(picked.row), date } };
    },
    plan(args) {
      const { row, date } = args;
      return {
        sentence: `Move the next follow-up of application ${row.num}, ${row.company}, to ${date}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}: next follow-up ${date}`],
        warning: null,
        steps: [{ kind: 'followupSnooze', params: { n: row.num, to: date } }],
        dry: { kind: 'followupSnooze', params: { n: row.num, to: date, dryRun: true } },
        snapshot: { rows: [row] },
        logArgs: { n: row.num, date },
        undo: null,
      };
    },
  },
  'followup-clear': {
    validate(fields, ctx) {
      const picked = pickRow(fields, ctx.dataDir);
      return picked.error ? picked : { args: { row: snap(picked.row) } };
    },
    plan({ row }) {
      return {
        sentence: `Clear the pinned next follow-up date of application ${row.num}, ${row.company}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}: its fixed date is removed`, 'The usual rhythm decides the next date again. Logged follow-ups stay. A copy of the old list is kept.'],
        warning: null,
        steps: [{ kind: 'followupClear', params: { n: row.num } }],
        dry: { kind: 'followupClear', params: { n: row.num, dryRun: true } },
        snapshot: { rows: [row] },
        logArgs: { n: row.num },
        undo: null,
      };
    },
  },
  'followup-seed': {
    validate(fields, ctx) {
      const picked = pickRow(fields, ctx.dataDir);
      return picked.error ? picked : { args: { row: snap(picked.row) } };
    },
    plan({ row }) {
      return {
        sentence: `Set the first follow-up date for application ${row.num}, ${row.company}.`,
        rows: [`Row ${row.num}, ${row.company}, ${row.role}: the next follow-up gets a fixed date`, 'The date comes from when you applied and your follow-up rhythm. The check below shows the line it would add. An application that is not Applied, or that already has a date, is left alone.'],
        warning: null,
        steps: [{ kind: 'followupSeed', params: { n: row.num } }],
        dry: { kind: 'followupSeed', params: { n: row.num, dryRun: true } },
        snapshot: { rows: [row] },
        logArgs: { n: row.num },
        undo: null,
      };
    },
  },
};
export const drafts = {};
