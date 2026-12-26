// Date helpers on plain YYYY-MM-DD strings. All arithmetic is in UTC so daylight saving never shifts a day.

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const pad = (n, w = 2) => String(n).padStart(w, '0');
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

function parse(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  return mo >= 1 && mo <= 12 && d >= 1 && d <= dim(y, mo) ? { y, mo, d } : null;
}
const fmt = (y, m, d) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const dayNum = ({ y, mo, d }) => Date.UTC(y, mo - 1, d) / 86400000;

// Today in local time (not UTC), as YYYY-MM-DD.
export function localToday(now = new Date()) {
  return fmt(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDays(iso, n) {
  const p = parse(iso);
  if (!p) return null;
  const t = new Date(Date.UTC(p.y, p.mo - 1, p.d + n));
  return fmt(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

// Whole days from a to b (b minus a). null when either is not a valid date.
export function daysBetween(a, b) {
  const pa = parse(a), pb = parse(b);
  return pa && pb ? dayNum(pb) - dayNum(pa) : null;
}

// First valid YYYY-MM-DD inside any text, else null (2026-02-30 is not valid).
export function findDate(text) {
  for (const m of String(text ?? '').matchAll(/(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)/g)) {
    if (parse(m[1])) return m[1];
  }
  return null;
}

// Reads "14 March", "14 March 1990", "1990-03-14", "03-14". Returns { month, day, year|null } or null.
export function parseBirthday(text) {
  const s = String(text ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) { const p = parse(s); return p ? { month: p.mo, day: p.d, year: p.y } : null; }
  m = /^(\d{2})-(\d{2})$/.exec(s);
  if (m) return valid(+m[1], +m[2], null);
  m = /^(\d{1,2})\s+([A-Za-z]+)\.?(?:\s+(\d{4}))?$/.exec(s);
  if (m) {
    const mo = MONTHS.findIndex((n) => n === m[2].toLowerCase() || n.slice(0, 3) === m[2].toLowerCase()) + 1;
    return mo ? valid(mo, +m[1], m[3] ? +m[3] : null) : null;
  }
  return null;
}
function valid(month, day, year) {
  return month >= 1 && month <= 12 && day >= 1 && day <= dim(year ?? 2000, month) ? { month, day, year } : null;
}

// Next birthday on or after today: { date, days, turns|null } or null when unreadable.
// 29 February counts as 28 February in years that are not leap years.
export function nextBirthday(text, today) {
  const b = parseBirthday(text);
  const t = parse(today);
  if (!b || !t) return null;
  const on = (y) => fmt(y, b.month, b.month === 2 && b.day === 29 && !isLeap(y) ? 28 : b.day);
  let year = t.y;
  let date = on(year);
  if (date < today) date = on(++year);
  return { date, days: daysBetween(today, date), turns: b.year ? year - b.year : null };
}

// "2026-12-09" -> "2026-12"
export function monthKey(iso) {
  const p = parse(iso);
  return p ? `${pad(p.y, 4)}-${pad(p.mo)}` : null;
}

// "2026-01" -> "2025-12". Accepts a month key or a full date.
export function prevMonth(key) {
  const m = /^(\d{4})-(\d{2})/.exec(String(key ?? ''));
  if (!m || +m[2] < 1 || +m[2] > 12) return null;
  const y = +m[1], mo = +m[2];
  return mo === 1 ? `${pad(y - 1, 4)}-12` : `${pad(y, 4)}-${pad(mo - 1)}`;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = MONTHS.map((m) => m[0].toUpperCase() + m.slice(1));

// "Saturday" for a YYYY-MM-DD date, or '' when it is not a valid date.
export function weekdayName(iso) {
  const p = parse(iso);
  return p ? DAYS[new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay()] : '';
}

// "Thursday 10 December" for a YYYY-MM-DD date, or '' when it is not a valid date.
export function longDate(iso) {
  const p = parse(iso);
  return p ? `${weekdayName(iso)} ${p.d} ${MONTH_NAMES[p.mo - 1]}` : '';
}

// "23 December", with the year when it is not this one. Anything that is not a date shows as written.
export function friendlyDate(iso, today) {
  const long = longDate(String(iso ?? ''));
  if (!long) return String(iso ?? '');
  const year = String(iso).slice(0, 4);
  return `${long.slice(long.indexOf(' ') + 1)}${year === String(today ?? '').slice(0, 4) ? '' : ` ${year}`}`;
}
