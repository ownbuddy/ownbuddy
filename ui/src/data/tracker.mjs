// Career tracker reader and list helpers. Read only. Reads {DATA}/career only.
import { careerFile } from '../files.mjs';
import { tables, clean, lowerKeys } from '../md.mjs';
import { findDate } from '../dates.mjs';
import { withoutComments } from '../text.mjs';

// Canonical status labels, in pipeline order.
export const STATUS_ORDER = ['Evaluated', 'Speculative', 'Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected', 'Discarded', 'SKIP'];
export const ACTIVE = ['Applied', 'Responded', 'Assessment', 'Interview', 'Offer'];
export const SORTS = ['num', 'date', 'score', 'company'];
export const MAX_Q = 100;

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const CANON = new Map(STATUS_ORDER.map((s) => [s.toLowerCase(), s]));
const REACHED_APPLIED = ['Applied', 'Responded', 'Assessment', 'Interview', 'Offer', 'Hired', 'Rejected'];
const REPLIED = ['Responded', 'Assessment', 'Interview', 'Offer', 'Hired'];
const INTERVIEWED = ['Interview', 'Offer', 'Hired'];
const OFFERED = ['Offer', 'Hired'];

export function canonStatus(text) {
  const t = clean(text);
  return CANON.get(t.toLowerCase()) ?? t;
}

// Report number from a tracker Report cell: the number in a "reports/NNN-" link
// target, else the link text "[NNN]". Returns a number or null. Never a path.
export function reportNumFromCell(cell) {
  const s = String(cell ?? '');
  // Each "](" starts a target that ends at the next ")" or "](": the pieces never overlap, so the scan is one pass.
  for (const [k, piece] of s.split('](').entries()) {
    if (k === 0) continue;
    const end = piece.indexOf(')');
    const target = /^(?:[^)]*?\/)?reports\/(\d{1,6})-/.exec((end < 0 ? piece : piece.slice(0, end)).trimStart());
    if (target) return Number(target[1]);
  }
  const text = /\[\s*(\d{1,6})\s*\]/.exec(s);
  return text ? Number(text[1]) : null;
}

function parseScore(text) {
  const m = /^(\d+(?:\.\d+)?)\s*\/\s*5/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 5 ? n : null;
}

function parseNum(text) {
  const m = /^#?\s*(\d{1,6})$/.exec(clean(text));
  return m ? Number(m[1]) : null;
}

// Tracker rows, or null when there is no tracker file. Columns are read by header name, in any case.
// A row whose number was already used by an earlier row has dup: true (only the first opens on its own page).
export function readTracker(dataDir) {
  const text = careerFile(dataDir, 'applications.md');
  if (text === null) return null;
  const t = tables(text).find((x) => x.headers.some((h) => h.trim().toLowerCase() === 'status'));
  if (!t) { // words but no job table: said by numberWarnings, so a damaged file never looks like an empty one
    const rows = [];
    const open = text.lastIndexOf('<!--') > text.lastIndexOf('-->'); // a comment that never ends hides what follows it
    if (open || withoutComments(text).split('\n').some((l) => l.trim() && !/^\s*#/.test(l))) rows.unreadable = true;
    return rows;
  }
  const seen = new Set();
  return t.rows
    .map((r0) => {
      const r = lowerKeys(r0);
      const scoreText = clean(r.score ?? '');
      return {
        num: parseNum(r['#'] ?? ''),
        date: findDate(r.date ?? '') ?? '',
        company: clean(r.company ?? ''),
        via: clean(r.via ?? ''),
        role: clean(r.role ?? ''),
        score: parseScore(scoreText),
        scoreText,
        status: canonStatus(r.status ?? ''),
        reportNum: reportNumFromCell(r.report ?? ''),
        notes: clean(r.notes ?? ''),
        pdf: clean(r.pdf ?? ''),
        url: clean(r.url ?? r.link ?? r['posting link'] ?? ''),
      };
    })
    .filter((r) => r.company || r.status)
    .map((r) => {
      if (r.num === null) return r;
      const dup = seen.has(r.num);
      seen.add(r.num);
      return dup ? { ...r, dup: true } : r;
    });
}

// Warning lines about the tracker numbers: rows that share a number and rows without a valid one.
export function numberWarnings(rows) {
  const counts = new Map();
  let missing = 0;
  for (const r of rows ?? []) {
    if (r.num === null || r.num === undefined) missing++;
    else counts.set(r.num, (counts.get(r.num) ?? 0) + 1);
  }
  const out = rows?.unreadable ? ['Your list of jobs cannot be read, so no job is shown. Nothing was deleted. Put back a backup in Settings, or ask Claude to repair it.'] : [];
  for (const [num, n] of counts) if (n > 1) out.push(`${n} rows share number ${num}: only the first opens on its own page.`);
  if (missing > 0) {
    out.push(missing === 1
      ? '1 row has no valid number, so it has no own page and no follow-up.'
      : `${missing} rows have no valid number, so they have no own page and no follow-up.`);
  }
  return out;
}

// Status labels present in the rows: canonical order first, then others in first-seen order.
// Spellings that differ only by case count as one (the first spelling seen is kept).
export function statusList(rows) {
  const found = new Map();
  for (const r of rows) if (r.status && !found.has(r.status.toLowerCase())) found.set(r.status.toLowerCase(), r.status);
  const known = STATUS_ORDER.filter((s) => found.has(s.toLowerCase())).map((s) => found.get(s.toLowerCase()));
  const extra = [...found].filter(([k]) => !CANON.has(k)).map(([, v]) => v);
  return [...known, ...extra];
}

// Counts by status: canonical order first (only those present), others as written, first seen.
// Spellings that differ only by case are one line.
export function statusCounts(rows) {
  const counts = new Map();
  for (const r of rows) {
    const key = (r.status || '(no status)').toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const labels = statusList(rows);
  if (counts.has('(no status)')) labels.push('(no status)');
  return labels.map((status) => ({ status, count: counts.get(status.toLowerCase()) }));
}

// { total, active, scored, averageScore (number|null), averageText ('4.1' or 'No scores yet') }
export function summary(rows) {
  const scores = rows.filter((r) => r.score !== null).map((r) => r.score);
  const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
  return {
    total: rows.length,
    active: rows.filter((r) => ACTIVE.includes(r.status)).length,
    scored: scores.length,
    averageScore: avg === null ? null : Math.round(avg * 10) / 10,
    averageText: avg === null ? 'No scores yet' : (Math.round(avg * 10) / 10).toFixed(1),
  };
}

// Rough progress, from current status only. Each part is { count, percent } of `base`.
export function progress(rows) {
  const base = rows.filter((r) => REACHED_APPLIED.includes(r.status)).length;
  const part = (list) => {
    const count = rows.filter((r) => list.includes(r.status)).length;
    return { count, percent: base ? Math.round((count / base) * 100) : 0 };
  };
  return { base, replied: part(REPLIED), interviewed: part(INTERVIEWED), offered: part(OFFERED) };
}

// Score buckets, best first. `max` is the largest count (for a <meter max>).
export function scoreBuckets(rows) {
  const defs = [
    ['4.5 to 5', (s) => s >= 4.5],
    ['4.0 to 4.4', (s) => s >= 4.0 && s < 4.5],
    ['3.5 to 3.9', (s) => s >= 3.5 && s < 4.0],
    ['3.0 to 3.4', (s) => s >= 3.0 && s < 3.5],
    ['Below 3.0', (s) => s < 3.0],
  ];
  const out = defs.map(([label, test]) => ({ label, count: rows.filter((r) => r.score !== null && test(r.score)).length }));
  out.push({ label: 'No score', count: rows.filter((r) => r.score === null).length });
  const max = Math.max(1, ...out.map((b) => b.count));
  return out.map((b) => ({ ...b, max }));
}

// Strict request parsing. params: URLSearchParams or a query string (text after "?").
// Returns { q, status, sort, notes }. First value per key, other keys ignored.
export function parseListQuery(params, rows = []) {
  const p = params instanceof URLSearchParams ? params : new URLSearchParams(String(params ?? ''));
  const notes = [];
  const q = (p.get('q') ?? '').replace(CONTROL, '').trim().slice(0, MAX_Q).trim();

  let status = '';
  const wanted = (p.get('status') ?? '').replace(CONTROL, '').trim();
  if (wanted) {
    const known = new Map(STATUS_ORDER.map((s) => [s.toLowerCase(), s]));
    for (const r of rows) if (r.status) known.set(r.status.toLowerCase(), r.status);
    const hit = known.get(wanted.toLowerCase());
    if (hit) status = hit;
    else notes.push('Unknown status, showing all applications.');
  }

  const s = (p.get('sort') ?? '').trim();
  const sort = SORTS.includes(s) ? s : 'num';
  if (s && !SORTS.includes(s)) notes.push('Unknown sort, sorted by number.');
  return { q, status, sort, notes };
}

const text = (r) => [r.company, r.role, r.via, r.notes, r.status].join('\n').toLowerCase();
const byNum = (a, b) => (a.num ?? Infinity) - (b.num ?? Infinity);
const byCompany = (a, b) => a.company.toLowerCase().localeCompare(b.company.toLowerCase());

// Applies a parsed query: plain substring match (never a regular expression), then sort.
// Sorts: num ascending; date newest first; score highest first (no score last); company A to Z.
export function filterRows(rows, query) {
  const q = (query.q ?? '').toLowerCase();
  const out = rows.filter((r) => (!query.status || r.status.toLowerCase() === query.status.toLowerCase()) && (!q || text(r).includes(q)));
  const sorts = {
    num: byNum,
    date: (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || byNum(a, b),
    score: (a, b) => (b.score ?? -1) - (a.score ?? -1) || byNum(a, b),
    company: (a, b) => byCompany(a, b) || byNum(a, b),
  };
  return out.sort(sorts[query.sort] ?? byNum);
}
