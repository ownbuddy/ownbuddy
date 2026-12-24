// The logged follow-ups of follow-ups.md with their own number (the first column), so one can be removed.
// Read only. Rows without a number (bullet lines, pins) are not listed: they cannot be removed.
import { careerFile } from '../files.mjs';
import { tables, lowerKeys, clean } from '../md.mjs';
import { findDate } from '../dates.mjs';

// [{ num, appNum, date, company, role, channel }] newest first. The contact and the note are not included.
export function readLoggedFollowups(dataDir) {
  const text = careerFile(dataDir, 'follow-ups.md');
  if (text === null) return [];
  const t = tables(text).find((x) => x.headers.some((h) => ['appnum', 'date'].includes(h.trim().toLowerCase())));
  if (!t) return [];
  const rows = [];
  for (const r0 of t.rows) {
    const r = lowerKeys(r0);
    const num = /^\d{1,6}$/.test(String(r.num ?? r['#'] ?? '').trim()) ? Number(String(r.num ?? r['#']).trim()) : null;
    const date = findDate(r.date);
    if (num === null || !date) continue;
    rows.push({ num, appNum: /^\d{1,6}$/.test(String(r.appnum ?? '').trim()) ? Number(r.appnum) : null, date, company: clean(r.company ?? ''), role: clean(r.role ?? ''), channel: clean(r.channel ?? '') });
  }
  return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.num - a.num));
}
