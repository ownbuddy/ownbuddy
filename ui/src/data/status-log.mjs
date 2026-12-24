// The status log (status-log.tsv), the ledger written by set-status.mjs. Read only.
// One line per change: {tracker#}\t{YYYY-MM-DD}\t{from}\t{to}\t{source}\t{note}. The note is not read here.
import { careerFile } from '../files.mjs';
import { findDate } from '../dates.mjs';
import { canonStatus } from './tracker.mjs';

const MAX_LINE = 2000;

// Turns the file text into { entries, unreadable }. Entries are in file order:
// { line, num, date, from, to, source, undone }. `from` is null when written as "-".
// A "-" in `to` is a retraction: it cancels the latest earlier line of that number that still stands
// (that line gets undone: true) and is not an entry itself. A "correction" line changes the date of
// the latest earlier line with the same number and `to`, and is not an entry itself.
// A line with fewer than five columns, a bad number or a bad date is counted in `unreadable`.
export function parseStatusLog(text) {
  const entries = [];
  let unreadable = 0;
  const rows = String(text ?? '').replace(/\r/g, '').split('\n');
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i].length > MAX_LINE ? rows[i].slice(0, MAX_LINE) : rows[i];
    const t = raw.trim();
    if (t === '' || t[0] === '#') continue;
    const cells = t.split('\t').map((c) => c.trim());
    const num = /^\d{1,9}$/.test(cells[0]) ? Number(cells[0]) : null;
    const date = cells.length >= 5 ? findDate(cells[1]) : null;
    if (num === null || date === null || date !== cells[1] || cells[3] === '' || cells[4] === '') { unreadable++; continue; }
    const to = cells[3] === '-' ? '-' : canonStatus(cells[3]);
    const source = cells[4];
    if (to === '-') {
      const target = [...entries].reverse().find((e) => e.num === num && !e.undone);
      if (target) target.undone = true;
      continue;
    }
    if (source === 'correction') {
      const target = [...entries].reverse().find((e) => e.num === num && e.to === to);
      if (target) target.date = date;
      continue;
    }
    entries.push({ line: i + 1, num, date, from: cells[2] === '-' || cells[2] === '' ? null : canonStatus(cells[2]), to, source, undone: false });
  }
  return { entries, unreadable };
}

// Reads status-log.tsv next to the tracker (career/data first, then career/). No file gives no entries.
// Throws FileTooBigError (code OWNBUDDY_TOO_BIG) for a file over 5 MB: call it through attempt().
export function readStatusLog(dataDir) {
  const text = careerFile(dataDir, 'status-log.tsv');
  return text === null ? { entries: [], unreadable: 0 } : parseStatusLog(text);
}
