// What the app works out itself from a spoken or typed sentence: links out and back in, days, "at 3", alerts. Pure.
// The AI only names a day, an hour and an alert; every sum is done here, counted from the moment the sentence was sent.
import { addDays, daysBetween, friendlyDate, weekdayName } from '../dates.mjs';

const pad = (n) => String(n).padStart(2, '0');

// "Now" as the local date and time of a zone, the form kept with a run: { date, time }.
export function atOf(ms, zone) {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// ---- Links. Every test reads a long input once.
const SCHEME = /:(?:\/\/|\\\\|\/\\|\\\/)(?=.)/; // also typed with backslashes
const WWW = /(?<![\p{L}\p{N}])www\.(?=[\p{L}\p{N}])/iu;
const OPAQUE = /(?<![a-z])(?:msteams|skype|webex|zoommtg):(?=.)/i; // a meeting address without "//"
const SEPARATOR = /[/?#\\]/;
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu; // characters nobody sees can sit inside an address
const WRAPPING = /^(?:[({<'"‘“«‚„]|\[(?![0-9a-f]{0,4}:))*/i; // not the "[" of an IPv6 address
const AFTER = new Set('.,;:!?\'"”“’»>]}…。');
const PLACE = /\[link (\d{1,6})\]/g;

// Does the text end with a host name, an IP address or localhost? A port and a closing dot may follow.
function endsWithHost(part) {
  const host = part.slice(-300).replace(/:\d{0,6}$/, '').replace(/\.$/, '');
  return /[\p{L}\p{N}_-]\.(?:\p{L}{2,}|xn--[a-z0-9-]{2,60})$/iu.test(host) || /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}$/.test(host)
    || /(?<![\p{L}\p{N}])localhost$/iu.test(host) || /\[[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\]$/i.test(host);
}

// A host followed by / ? # or \ makes the whole word an address, with a name and passcode before an "@".
function hasHost(text) {
  const parts = text.split(SEPARATOR);
  return parts.slice(0, -1).some(endsWithHost);
}

function linkStart(word) {
  const found = [WWW, OPAQUE].map((re) => word.search(re)).filter((i) => i >= 0);
  const colon = word.search(SCHEME);
  let head = word; // what stands before a scheme
  if (colon >= 0) {
    let i = colon;
    while (i > 0 && /[a-z0-9+.-]/i.test(word[i - 1])) i--;
    while (i < colon && !/[a-z]/i.test(word[i])) i++;
    if (i < colon) { found.push(i); head = word.slice(0, i); }
  }
  if (hasHost(head)) found.push(WRAPPING.exec(word)[0].length);
  return found.length ? Math.min(...found) : -1;
}

// Punctuation after an address is not part of it. A ")" is, when the address opened it.
function linkEnd(word, start) {
  let open = 0;
  for (let i = start; i < word.length; i++) open += word[i] === '(' ? 1 : word[i] === ')' ? -1 : 0;
  let end = word.length;
  while (end > start) {
    const c = word[end - 1];
    if (c === ')' && open < 0) open++;
    else if (!AFTER.has(c)) break;
    end--;
  }
  return end;
}

// Every web address becomes "[link n]". `known` are the links already taken from the same sentence.
// A placeholder that was typed becomes "(link n)", so it can never stand for a link.
export function takeLinks(text, known = []) {
  const links = [...known];
  // U+FEFF counts as a space, so it has to go before the words are cut apart.
  const out = String(text ?? '').replace(/\uFEFF/g, '').replace(PLACE, '(link $1)').replace(/\S+/g, (typed) => {
    const word = typed.replace(UNSEEN, '');
    const start = linkStart(word);
    if (start < 0) return typed;
    const end = linkEnd(word, start);
    links.push(word.slice(start, end));
    return `${word.slice(0, start)}[link ${links.length}]${word.slice(end)}`;
  });
  return { text: out, links };
}

// Links back where their placeholders stand. With append, a link that has no place goes at the end.
export function putLinks(text, links, { append = false } = {}) {
  const used = new Set();
  let out = String(text ?? '').replace(PLACE, (mark, n) => {
    if (links[n - 1] === undefined) return mark;
    used.add(n - 1);
    return links[n - 1];
  });
  if (append) for (const [i, link] of links.entries()) if (!used.has(i)) out = out ? `${out} ${link}` : link;
  return out;
}

// ---- Days
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MONTHS_30 = new Set([4, 6, 9, 11]);
const HALF_YEAR = 183;
const lengthOf = (y, m) => (m === 2 ? (addDays(`${y}-02-28`, 1).endsWith('29') ? 29 : 28) : MONTHS_30.has(m) ? 30 : 31);
const clamped = (y, m, d) => `${y}-${pad(m)}-${pad(Math.min(d, lengthOf(y, m)))}`;
const weekdayOf = (iso) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday is 0

// The first such weekday after today, or with "next" the one in the next week, Monday to Sunday.
function weekday(today, target, nextWeek) {
  const now = weekdayOf(today);
  return addDays(today, nextWeek ? 7 - now + target : (target - now + 7) % 7 || 7);
}

// day is "2026-12-29", "12-29", "+1d", "+2w", "tue", "next tue" or "tue +2w" (the coming Tuesday, today included, and two weeks). at is { date, time } of sending.
// { date } or { why: 'none' } or { why: 'passed', date } or { why: 'missing', year, month, day }.
export function resolveDay(day, at) {
  const s = typeof day === 'string' && day.length <= 20 ? day.trim().toLowerCase() : '';
  let m = /^\+(\d{1,3})([dw])$/.exec(s);
  if (m) return { date: addDays(at.date, Number(m[1]) * (m[2] === 'w' ? 7 : 1)) };
  m = /^(next )?(mon|tue|wed|thu|fri|sat|sun)$/.exec(s);
  if (m) return { date: weekday(at.date, WEEKDAYS.indexOf(m[2]), !!m[1]) };
  m = /^(mon|tue|wed|thu|fri|sat|sun) \+(\d{1,2})w$/.exec(s);
  if (m) return { date: addDays(at.date, ((WEEKDAYS.indexOf(m[1]) - weekdayOf(at.date) + 7) % 7) + Number(m[2]) * 7) };
  m = /^(?:([1-9]\d{3})-)?(\d{2})-(\d{2})$/.exec(s);
  if (!m) return { why: 'none' };
  const [month, dom] = [Number(m[2]), Number(m[3])];
  if (month < 1 || month > 12 || dom < 1 || dom > 31) return { why: 'none' };
  let year = Number(m[1] ?? at.date.slice(0, 4));
  if (!m[1] && daysBetween(clamped(year, month, dom), at.date) > HALF_YEAR) year++;
  if (dom > lengthOf(year, month)) return { why: 'missing', year, month, day: dom };
  const date = clamped(year, month, dom);
  return date < at.date ? { why: 'passed', date } : { date };
}

// ---- The hour. half is "am", "pm" or empty. Without it, 1 to 6 is afternoon, 7 to 11 morning, 12 noon.
const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;

// { time: "15:00" or '', taken: null or { said, part, other } when morning or afternoon was chosen here }
export function resolveTime({ hour, minute, half } = {}) {
  const min = minute ?? 0;
  if (!whole(hour, 23) || !whole(min, 59)) return { time: '', taken: null };
  let h = hour;
  let taken = null;
  if (hour >= 1 && hour <= 12) {
    if (half === 'am') h = hour % 12;
    else if (half === 'pm') h = (hour % 12) + 12;
    else {
      h = hour <= 6 ? hour + 12 : hour;
      const part = hour <= 6 ? 'afternoon' : hour === 12 ? 'noon' : 'morning';
      taken = { said: hour, part, other: `${pad((h + 12) % 24)}:${pad(min)}` };
    }
  }
  return { time: `${pad(h)}:${pad(min)}`, taken };
}

// ---- Day and time together, with the question to ask when the day will not do
const WORDS = { '+0d': 'Today', '+1d': 'Tomorrow', '+2d': 'The day after tomorrow' };
const written = (iso) => friendlyDate(iso, ''); // with the year
const choice = (label, date) => ({ label, date });

function question(found, at, kind) {
  const tomorrow = addDays(at.date, 1);
  if (found.why === 'none') {
    return {
      question: kind === 'reminder' ? 'Which day?' : 'Which day is the interview?',
      choices: [choice('Tomorrow', tomorrow), choice('Next Monday', weekday(at.date, 0, true)), choice('In one week', addDays(at.date, 7))],
    };
  }
  if (found.why === 'passed') {
    const [y, m, d] = found.date.split('-').map(Number);
    let year = y + 1;
    while (clamped(year, m, d) < at.date) year++;
    const again = clamped(year, m, d);
    const next = weekday(at.date, weekdayOf(found.date), false);
    return {
      question: `${written(found.date)} has passed. Which day did you mean?`,
      choices: [choice(written(again), again), choice(`Next ${weekdayName(next)}, ${friendlyDate(next, at.date)}`, next), choice('Tomorrow', tomorrow)],
    };
  }
  const { month, day } = found;
  let { year } = found;
  while (clamped(year, month, 31) < at.date) year++;
  const last = clamped(year, month, 31);
  const first = addDays(last, 1);
  const name = written(`2000-${pad(month)}-01`).split(' ')[1];
  return { question: `There is no ${day} ${name}. Which day did you mean?`, choices: [choice(written(last), last), choice(written(first), first)] };
}

// said is { day, hour, minute, half }; at is when it was sent; kind is "interview" or "reminder".
// { date, time, taken, midnight } or, when the person must be asked, { date: '', time, taken, ask: { question, choices } }.
export function resolveWhen(said, at, kind) {
  const soon = /^\+(\d{1,3})([hm])$/.exec(String(said?.day ?? '').trim().toLowerCase()); // "in two hours": the day and the time in one
  if (soon) {
    const then = new Date(Date.parse(`${at.date}T${at.time}:00Z`) + Number(soon[1]) * (soon[2] === 'h' ? 60 : 1) * 60000).toISOString();
    return { date: then.slice(0, 10), time: then.slice(11, 16), taken: null, midnight: null };
  }
  const { time, taken } = resolveTime(said);
  const found = resolveDay(said?.day, at);
  if (found.why) return { date: '', time, taken, ask: question(found, at, kind) };
  const { date } = found;
  if (time && date === at.date && time <= at.time) {
    const ask = { question: `${time} today has passed. When is it?`, choices: [{ label: `Tomorrow at ${time}`, date: addDays(date, 1), time }] };
    return { date: '', time, taken, ask };
  }
  const word = at.time < '04:00' ? WORDS[String(said.day).trim()] : undefined;
  return { date, time, taken, midnight: word ? { word, date, from: at.date } : null };
}

// ---- Alerts, as whole minutes before
export const MAX_ALERT = 40320; // four weeks
export const ALERT_CHOICES = Object.freeze([0, 10, 30, 60, 120, 1440, 10080]);
const UNITS = { m: 1, h: 60, d: 1440, w: 10080 };

// 45, "45m", "1h", "2d", "1w" or 0. Anything else is null: the usual alerts.
export function parseAlert(v) {
  let minutes = v;
  if (typeof v === 'string') {
    const m = /^-?(\d{1,6})\s?([mhdw]?)$/.exec(v.length <= 20 ? v.trim().toLowerCase() : '');
    minutes = m && (m[2] || Number(m[1]) === 0) ? Number(m[1]) * (UNITS[m[2]] ?? 1) : null;
  }
  return whole(minutes, MAX_ALERT) ? minutes : null;
}

export function alertLabel(minutes) {
  if (minutes === 0) return 'At the time';
  const [size, unit] = [[10080, 'week'], [1440, 'day'], [60, 'hour'], [1, 'minute']].find(([n]) => minutes % n === 0);
  const count = minutes / size;
  return `${count} ${unit}${count === 1 ? '' : 's'} before`;
}

// The list to choose from, with a spoken alert that is not in it added in its place.
export function alertOptions(spoken) {
  const extra = whole(spoken, MAX_ALERT) && !ALERT_CHOICES.includes(spoken) ? [spoken] : [];
  return [...ALERT_CHOICES, ...extra].sort((a, b) => a - b);
}
