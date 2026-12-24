// Upcoming interviews. Read only. Reads active-interviews.md and the tracker notes.
import { careerFile } from '../files.mjs';
import { tables, clean, lowerKeys } from '../md.mjs';
import { addDays, findDate } from '../dates.mjs';

const ACTIVE = new Set(['responded', 'assessment', 'interview', 'offer']);
export const INTERVIEW_WINDOW_DAYS = 14;

// "9:30" -> "09:30". Returns '' when there is no time.
export function padTime(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(t ?? '').trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
}

function activeInterviewRows(dataDir) {
  const text = careerFile(dataDir, 'active-interviews.md');
  if (text === null) return [];
  const t = tables(text).find((x) => x.headers.some((h) => h.trim().toLowerCase() === 'company'));
  if (!t) return [];
  const dateCol = (t.headers.find((h) => /^date/i.test(h.trim())) ?? 'Date/Time').trim().toLowerCase();
  return t.rows.map((r0) => {
    const r = lowerKeys(r0);
    const cell = r[dateCol] ?? '';
    return {
      num: null,
      company: clean(r.company ?? ''),
      role: clean(r.role ?? ''),
      round: clean(r.round ?? ''),
      date: findDate(cell),
      time: padTime((/(?<!\d)(\d{1,2}:\d{2})/.exec(cell) ?? [])[1]),
      source: 'active-interviews',
    };
  });
}

// Interview dates written in tracker notes of active rows ("phone call booked 2026-12-12 9:30").
// Each ";" part is read left to right: a keyword, then the next date after it, then an optional time.
// Done with indexOf-style scans (one pass), not one lazy pattern per keyword.
const KEYWORD = /\b(?:booked|interview|call)\b/gi;
const DATE_AT = /\d{4}-\d{2}-\d{2}/g;
const TIME_AT = /\s+(\d{1,2}:\d{2})/y;
const ROUND_AT = /\s*\(round: ([^)]*)\)/y; // written by the job page

function* notePieces(notes) {
  for (const part of String(notes ?? '').split(';')) {
    KEYWORD.lastIndex = 0;
    DATE_AT.lastIndex = 0;
    while (KEYWORD.exec(part)) {
      DATE_AT.lastIndex = KEYWORD.lastIndex;
      const d = DATE_AT.exec(part);
      if (!d) break; // no date after this keyword, so none after a later one either
      TIME_AT.lastIndex = DATE_AT.lastIndex;
      const t = TIME_AT.exec(part);
      ROUND_AT.lastIndex = t ? TIME_AT.lastIndex : DATE_AT.lastIndex;
      yield { date: d[0], time: t ? t[1] : '', round: ROUND_AT.exec(part)?.[1] ?? '' };
      KEYWORD.lastIndex = t ? TIME_AT.lastIndex : DATE_AT.lastIndex;
    }
  }
}

function noteInterviews(rows) {
  const out = [];
  for (const r of rows) {
    if (!ACTIVE.has(String(r.status ?? '').toLowerCase())) continue;
    for (const m of notePieces(r.notes)) {
      const date = findDate(m.date);
      if (date) out.push({ num: r.dup ? null : r.num ?? null, company: r.company, role: r.role, round: m.round, date, time: padTime(m.time), source: 'tracker' });
    }
  }
  return out;
}

// Interviews from today up to and including today + 14 days. Two entries for the same company and
// date are one interview unless their application numbers conflict (both set and different):
// then both stay. A missing number or time is filled from the entry it merges with.
// Sorted by date then padded time (09:30 before 10:00, no time first).
export function upcomingInterviews(dataDir, trackerRows, today) {
  const last = addDays(today, INTERVIEW_WINDOW_DAYS);
  if (!last) return [];
  const all = [...activeInterviewRows(dataDir), ...noteInterviews(trackerRows ?? [])];
  const kept = [];
  const byKey = new Map();
  for (const i of all) {
    if (!i.date || i.date < today || i.date > last) continue;
    const key = `${i.company.toLowerCase()}|${i.date}`;
    const same = byKey.get(key) ?? [];
    byKey.set(key, same);
    const prev = same.find((k) => k.num !== null && k.num === i.num) ?? same.find((k) => k.num === null || i.num === null);
    if (!prev) { kept.push(i); same.push(i); continue; }
    if (!prev.time && i.time) prev.time = i.time;
    if (prev.num === null && i.num !== null) prev.num = i.num;
    if (!prev.round && i.round) prev.round = i.round;
  }
  return kept.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}
