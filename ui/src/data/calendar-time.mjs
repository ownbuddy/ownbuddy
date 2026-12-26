// Clock rules for the calendar file: a typed date and time in a named zone as an exact moment. Pure.
import { addDays } from '../dates.mjs';

const DAY_MS = 86400000;
const pad = (n) => String(n).padStart(2, '0');

export const machineZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

// The wall time of a moment in a zone, written as if it were UTC (milliseconds).
function wallAt(ms, zone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

// The typed wall time as if it were UTC, or null when it is not a real date and time.
function typed(date, time) {
  const d = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(String(date));
  const t = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(time));
  if (!d || !t) return null;
  const ms = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]);
  return new Date(ms).toISOString().startsWith(date) ? ms : null;
}

// { ms, kind: 'ok' | 'skipped' | 'twice', time } or null. time is the wall time the moment really has:
// a skipped 02:30 moves to 03:30, a doubled one takes the first of the two.
export function momentOf(date, time, zone) {
  const wall = typed(date, time);
  if (wall === null) return null;
  const offset = (ms) => wallAt(ms, zone) - ms;
  const before = offset(wall - DAY_MS);
  const fits = [...new Set([before, offset(wall + DAY_MS)])].map((o) => wall - o).filter((ms) => wallAt(ms, zone) === wall);
  const ms = fits.length ? Math.min(...fits) : wall - before;
  const real = new Date(wallAt(ms, zone));
  return { ms, kind: fits.length === 0 ? 'skipped' : fits.length === 1 ? 'ok' : 'twice', time: `${pad(real.getUTCHours())}:${pad(real.getUTCMinutes())}` };
}

// "Central European Summer Time" for that day in that zone.
export function zoneName(date, zone, time = '12:00') {
  const m = momentOf(date, time || '12:00', zone);
  if (!m) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'long' }).formatToParts(new Date(m.ms)).find((p) => p.type === 'timeZoneName').value;
}

// A timed entry ends after its length (60 minutes when none); a whole day ends at the next midnight.
export function hasEnded({ date, time, minutes, zone, now }) {
  if (time) return momentOf(date, time, zone).ms + (minutes || 60) * 60000 <= now;
  return momentOf(addDays(date, 1), '00:00', zone).ms <= now;
}

export const nineHasPassed = (date, zone, now) => now >= momentOf(date, '09:00', zone).ms;

// The moment as the file writes it: 20261226T105432Z.
export const stampOf = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;

// "Now": the app's clock when given; else the start of a fixed test day; else the real clock.
export function nowOf({ now, today } = {}, zone = machineZone()) {
  if (now) return Number(now());
  return today ? momentOf(today, '00:00', zone).ms : Date.now();
}
