// Recent activity: tracker rows, follow-ups sent and reports written. Read only.
import { addDays } from '../dates.mjs';

export const ACTIVITY_DAYS = 30;
export const ACTIVITY_MAX = 15;
const KIND_ORDER = { added: 0, 'follow-up': 1, report: 2 };

// rows: tracker rows, fu: readFollowUps result or null, reports: [{ num, date, title }].
// Returns [{ date, kind, text, num }], newest first, dates from today - 30 days to today.
export function recentActivity(rows, fu, reports, today, { days = ACTIVITY_DAYS, limit = ACTIVITY_MAX } = {}) {
  const from = addDays(today, -days);
  if (!from) return [];
  const byNum = new Map();
  for (const r of rows ?? []) if (r.num !== null && r.num !== undefined && !byNum.has(r.num)) byNum.set(r.num, r);
  const all = [];
  for (const r of rows ?? []) {
    all.push({ date: r.date, kind: 'added', text: [r.company, r.role].filter(Boolean).join(': '), num: r.dup ? null : r.num ?? null });
  }
  for (const l of fu?.log ?? []) {
    const app = byNum.get(l.appNum);
    const who = app?.company || (l.appNum === null ? 'Unknown application' : `Application ${l.appNum}`);
    all.push({ date: l.date, kind: 'follow-up', text: l.channel ? `${who} (${l.channel})` : who, num: l.appNum });
  }
  for (const p of reports ?? []) {
    all.push({ date: p.date, kind: 'report', text: `Report ${p.num}${p.title ? `: ${p.title}` : ''}`, num: p.num ?? null });
  }
  return all
    .filter((a) => a.date && a.date >= from && a.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (b.num ?? 0) - (a.num ?? 0))
    .slice(0, limit);
}
