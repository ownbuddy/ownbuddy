// Reads {DATA}/reminders.md and groups it for Home. Never throws: a file over 5 MB gives `tooBig` (the file name) and empty lists.
import { join } from 'node:path';
import { readData, FileTooBigError } from '../files.mjs';
import { sectionGroup, tables, clean, lowerKeys } from '../md.mjs';
import { addDays, daysBetween, findDate } from '../dates.mjs';

const blank = (s) => s === '' || /^[-\s]*$/.test(s) || /^\(none\)$/i.test(s);

function readTable(text, title, wanted) {
  const g = sectionGroup(text, title);
  if (!g) return [];
  const body = [g.body, ...g.children.map((c) => `${'#'.repeat(c.level)} ${c.title}\n${c.body}`)];
  const t = tables(body.join('\n')).find((x) => x.headers.some((h) => h.trim().toLowerCase() === 'what'));
  if (!t) return [];
  return t.rows
    .map((r0) => { const r = lowerKeys(r0); return Object.fromEntries(wanted.map((h) => [h, clean(r[h.toLowerCase()])])); })
    .filter((r) => !blank(r.What));
}

// Returns { open, done, found }. Open rows marked done are skipped and the rest
// sorted by Due (undated last); done rows sorted by "Done on", newest first.
// Each row gets `date` (valid YYYY-MM-DD or null). `tooBig` is null unless the file is over 5 MB.
export function readReminders(dataDir) {
  let text;
  try {
    text = readData(join(dataDir, 'reminders.md'));
  } catch (e) {
    if (e instanceof FileTooBigError) return { open: [], done: [], found: true, tooBig: e.file };
    throw e;
  }
  if (text === null) return { open: [], done: [], found: false, tooBig: null };
  const open = readTable(text, 'open', ['Due', 'What', 'Module', 'Source', 'Status', 'Note'])
    .filter((r) => r.Status.toLowerCase() !== 'done')
    .map((r) => ({ ...r, date: findDate(r.Due) }));
  const done = readTable(text, 'done', ['Due', 'What', 'Module', 'Done on', 'Note'])
    .map((r) => ({ ...r, date: findDate(r['Done on']) }));
  // Array.sort is stable, so rows with equal or missing dates keep file order.
  open.sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) : a.date ? -1 : b.date ? 1 : 0));
  done.sort((a, b) => (a.date && b.date ? b.date.localeCompare(a.date) : a.date ? -1 : b.date ? 1 : 0));
  return { open, done, found: true, tooBig: null };
}

// Groups open reminders: overdue, today, soon (1 to 7 days ahead), later (8+), undated.
export function groupReminders(open, today) {
  const g = { overdue: [], today: [], soon: [], later: [], undated: [] };
  const end = addDays(today, 7);
  for (const r of open) {
    if (!r.date) g.undated.push(r);
    else if (r.date < today) g.overdue.push(r);
    else if (r.date === today) g.today.push(r);
    else if (r.date <= end) g.soon.push(r);
    else g.later.push(r);
  }
  const byDate = (a, b) => a.date.localeCompare(b.date);
  for (const k of ['overdue', 'today', 'soon', 'later']) g[k].sort(byDate);
  return g;
}

export const daysLeft = (date, today) => daysBetween(today, date);
