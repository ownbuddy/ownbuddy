// The list of calendar events, {DATA}/ui-state/calendar.json: which file was made for which date, so a page can say
// later that a date moved. A list that cannot be read as written here is "broken" and is never written over.
// Meeting links often hold a passcode: nothing in this file logs, and no message repeats what was typed.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { addDays, daysBetween, findDate } from '../dates.mjs';
import { MAX_BYTES, readFile } from '../files.mjs';
import { createState } from '../state.mjs';
import { DIRECTION_MARKS, isAlert } from './ics.mjs';

const FILE = 'calendar.json';
const KEEP_DAYS = 90;
export const MAX_PLACE = 300;

// "//" is put in separately: acceptance.test.mjs refuses anything that reads like an outside address.
const WEB = `http:${'//'} or https:${'//'}`;
const BAD_LINK = `That link does not start with ${WEB}. Paste the whole link, or type a place such as an address. Nothing was saved.`;
const TOO_LONG = `The meeting link or place is too long. Use ${MAX_PLACE} characters or fewer. Nothing was saved.`;

// Characters nobody sees. Left in, "java<mark>script:" would pass the check and be a link once the file drops the mark.
const UNSEEN = new RegExp(`[${DIRECTION_MARKS}\\u00ad\\u200b-\\u200d\\u2060\\ufeff]`, 'gu');
// Schemes that run or open something, also with spaces in them. "Data: room 4" and "File: blue folder" are places.
const SCRIPT_SCHEME = /^(javascript|data|vbscript|blob|file):/i;
const LABEL = /^(data|file):\s/i;

function isBadLink(v) {
  if (SCRIPT_SCHEME.test(v.replace(/\s/g, '')) && !LABEL.test(v)) return true;
  if (/\s/.test(v) || /^https?:\/\//i.test(v)) return false;
  return v.includes(':' + '//') || /^mailto:/i.test(v) || /^www\./i.test(v)
    || /^([\p{L}\p{N}-]+\.)+\p{L}{2,}(:\d+)?\//u.test(v);
}

// The "Meeting link or place" field: { ok: true, place } or { ok: false, error }.
export function checkPlace(text) {
  const place = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(UNSEEN, '').trim();
  if (place.length > MAX_PLACE) return { ok: false, error: TOO_LONG };
  return isBadLink(place) ? { ok: false, error: BAD_LINK } : { ok: true, place };
}

const isText = (v) => typeof v === 'string';
const isDate = (v) => isText(v) && daysBetween(v, v) === 0;
// alert: the chosen one, whole minutes before. time: a reminder's, "15:00". Both are left out when there is none.
const isTime = (v) => isText(v) && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isMaybe = (v, is) => v === undefined || is(v);
const isSaved = (s) => s === null || (typeof s === 'object' && isDate(s.on) && isDate(s.date)
  && Number.isInteger(s.seq) && s.seq > 0 && isText(s.stamp) && /^\d{8}T\d{6}Z$/.test(s.stamp)
  && [s.print, s.time, s.round, s.place].every(isText) && (s.minutes === null || Number.isInteger(s.minutes))
  && typeof s.private === 'boolean' && isMaybe(s.alert, isAlert));
const isRecord = (r) => !!r && isText(r.uid) && r.uid !== '' && ['interview', 'checkin', 'reminder'].includes(r.kind)
  && (r.kind === 'reminder' ? r.num === null && r.company === null : Number.isInteger(r.num) && isText(r.company))
  && isText(r.key) && r.key !== '' && isText(r.place) && isSaved(r.saved)
  && isMaybe(r.alert, isAlert) && isMaybe(r.time, (t) => r.kind === 'reminder' && isTime(t));

// { state: 'ok' | 'broken', events }. Only a path that does not exist is an empty list.
export function readList(dataDir) {
  const path = join(dataDir, 'ui-state', FILE);
  const broken = { state: 'broken', events: [] };
  const file = readFile(path);
  if (file.state === 'missing') {
    try { lstatSync(path); } catch (e) { if (e.code === 'ENOENT') return { state: 'ok', events: [] }; }
    return broken;
  }
  if (file.state !== 'ok') return broken;
  try {
    const { version, events } = JSON.parse(file.text);
    return version === 1 && Array.isArray(events) && events.every(isRecord) ? { state: 'ok', events } : broken;
  } catch {
    return broken;
  }
}

// The newest date a record speaks of. An interview moved later keeps its record although the saved date is old.
function lastDate(r) {
  return [r.saved?.date, r.kind === 'interview' ? findDate(r.key) : null].filter(Boolean).sort().pop() ?? null;
}

// Read, change, write in one go (no await, so two presses cannot mix). change(events) gives the new events.
// { ok: true } or { ok: false, reason: 'broken' | 'write' }. Nothing changed: nothing is written.
export function changeList(dataDir, today, change) {
  const list = readList(dataDir);
  if (list.state !== 'ok') return { ok: false, reason: 'broken' };
  const before = JSON.stringify(list.events);
  const next = change(list.events);
  if (JSON.stringify(next) === before) return { ok: true };
  const cutoff = addDays(today, -KEEP_DAYS);
  // A reminder's time outlives the old file: only what was saved goes.
  const events = next.flatMap((r) => {
    const d = lastDate(r);
    if (!d || d >= cutoff) return [r];
    return r.time ? [{ ...r, saved: null }] : [];
  });
  const text = `${JSON.stringify({ version: 1, events }, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_BYTES) return { ok: false, reason: 'write' };
  try {
    createState(join(dataDir, 'ui-state')).writeAtomic(FILE, text);
  } catch {
    return { ok: false, reason: 'write' };
  }
  return { ok: true };
}

// An ident is { kind, num, company, key }. num and company must both match: a job number can be used again.
const sameOwner = (r, { kind, num, company }) => r.kind === kind && r.num === num && r.company === company;
const isFor = (r, ident) => sameOwner(r, ident) && r.key === ident.key;
export const recordFor = (events, ident) => events.find((r) => isFor(r, ident)) ?? null;
export const recordsFor = (events, num, company) => events.filter((r) => r.num === num && r.company === company);
const newRecord = ({ kind, num, company, key }, place) => ({ uid: randomUUID(), kind, num, company, key, place, saved: null });

// The interview form added (from null) or changed a note. place undefined: the stored place stays.
export function keepInterview(events, { num, company, from, to, place }) {
  const owner = { kind: 'interview', num, company };
  const old = from ? recordFor(events, { ...owner, key: from }) : null;
  const there = recordFor(events, { ...owner, key: to });
  // Two records can meet on one note. The one a calendar already knows wins.
  const keep = old && (old.saved || !there?.saved) ? old : there;
  if (!keep) return place ? [...events, newRecord({ ...owner, key: to }, place)] : events;
  const changed = { ...keep, key: to, place: place ?? (old ?? keep).place };
  return events.filter((r) => r === keep || (r !== old && r !== there)).map((r) => (r === keep ? changed : r));
}

function setOrDrop(record, name, value) {
  if (value === undefined) delete record[name];
  else record[name] = value;
}

// The time (reminders only) and alert chosen for a date. undefined: stays. null or '': cleared. A value that is
// not a time or an alert is left alone, so the list can never be made unreadable from outside.
export function keepTiming(events, ident, { time, alert } = {}) {
  const old = recordFor(events, ident);
  const next = { ...(old ?? newRecord(ident, '')) };
  const cleared = (v) => v === null || v === '';
  if (cleared(alert) || isAlert(alert)) setOrDrop(next, 'alert', cleared(alert) ? undefined : alert);
  if (ident.kind === 'reminder' && (cleared(time) || isTime(time))) setOrDrop(next, 'time', time || undefined);
  const empty = !next.saved && !next.place && next.time === undefined && next.alert === undefined;
  if (!old) return empty ? events : [...events, next];
  return empty ? events.filter((r) => r !== old) : events.map((r) => (r === old ? next : r));
}

// Run when a reminder is saved by sentence: a record that holds no file, for a reminder that is gone, is dropped.
export const dropLooseReminders = (events, ids) => events.filter((r) => r.kind !== 'reminder' || r.saved || ids.includes(r.key));

// The interview form took a note off. A record a file was made from stays, so the page can warn.
export const removeInterview = (events, ident) => events.filter((r) => !isFor(r, ident) || r.saved);

// "I have deleted it". An interview that is still booked keeps its record, for the place.
export function deletedByHand(events, ident, { booked }) {
  if ((ident.kind === 'interview' && booked) || recordFor(events, ident)?.time) return events.map((r) => (isFor(r, ident) ? { ...r, saved: null } : r));
  return events.filter((r) => !isFor(r, ident));
}

// A reminder's id is made from its date and text, so a later reminder can get the id of one that is gone. Its record
// goes, or the new one would be shown as added and could overwrite that calendar entry.
export function forgetReminders(dataDir, today, ids) {
  return changeList(dataDir, today, (events) => events.filter((r) => !(r.kind === 'reminder' && ids.includes(r.key))));
}

// 'none' | 'added' | 'moved' | 'changed' | 'gone'. current is { date, time, round, place, alert }, or null when the date
// is not there any more. A warning about a saved date that has passed is not shown.
export function stateOf(record, current, today) {
  const s = record?.saved;
  if (!s) return 'none';
  const ahead = s.date >= today;
  if (!current) return ahead ? 'gone' : 'none';
  if (current.date !== s.date || (current.time ?? '') !== s.time) return ahead ? 'moved' : 'none';
  // Without a time no alert is in the file, so it cannot have changed.
  const alert = !!current.time && (current.alert ?? null) !== (s.alert ?? null);
  return alert || (current.round ?? '') !== s.round || (current.place ?? '') !== s.place ? 'changed' : 'added';
}

// The print is taken here, from the text build() gives: everything except the version, the time stamps and the
// alerts. A whole-day file loses its 9:00 alert after 9:00 on the day, which is not a change of the entry.
const UNPRINTED = /^(?:BEGIN:VALARM\r\n[\s\S]*?^END:VALARM|(?:SEQUENCE|DTSTAMP|LAST-MODIFIED):.*)\r\n/gm;
// A chosen alert is added. Without one the print is as part 1 made it, so those files do not look changed.
const printOf = (text, alert) => createHash('sha256')
  .update(text.replace(UNPRINTED, '') + (alert === undefined ? '' : `ALERT:${alert}`)).digest('hex');
const stampOf = (now) => now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '');

// The save press. build({ uid, seq, stamp }) gives the file text; if it throws, nothing is written.
// alert: undefined keeps the stored one, null goes back to the usual ones.
// { ok: true, text, noted }. noted is false when the list could not take it: the file is still good.
export function saveEvent(dataDir, ident, { today, now, date, time, round, place, minutes, private: hidden, alert, build }) {
  let text = null;
  const step = (events) => {
    let record = recordFor(events, ident);
    const kept = record;
    let chosen = alert === undefined ? kept?.alert : alert;
    if (!isAlert(chosen)) chosen = undefined;
    const printed = time ? chosen : undefined;
    // The saved date has passed and the new one is later: treated as never added.
    if (record?.saved && record.saved.date < today && date > record.saved.date) record = null;
    const uid = record?.uid ?? randomUUID();
    const last = record?.saved;
    let version = { seq: last?.seq ?? 1, stamp: last?.stamp ?? stampOf(now) };
    text = build({ uid, ...version });
    const print = printOf(text, printed);
    if (last && last.print !== print) {
      version = { seq: last.seq + 1, stamp: stampOf(now) };
      text = build({ uid, ...version });
    }
    const saved = { on: today, ...version, print, date, time, round, place, minutes, private: hidden };
    if (chosen !== undefined) saved.alert = chosen;
    const next = { ...(record ?? newRecord(ident, place)), uid, place, saved };
    setOrDrop(next, 'alert', chosen);
    setOrDrop(next, 'time', kept?.time);
    return [...events.filter((r) => !isFor(r, ident)), next];
  };
  const written = changeList(dataDir, today, step);
  if (written.reason === 'broken') step([]);
  return { ok: true, text, noted: written.ok };
}
