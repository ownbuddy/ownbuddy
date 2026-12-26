// The calendar file (.ics, RFC 5545) for one interview, check-in or reminder. Pure: nothing is read or written.
// event: { uid, seq, stamp, kind: 'interview' | 'checkin' | 'reminder', date, time ('' is a whole day), zone,
//   minutes, company, role, round, place, what (reminder text), private, now (ms; drops a passed 9:00 alert),
//   alert (chosen alert in whole minutes before, only for a timed entry; missing or null: the usual ones) }
import { addDays } from '../dates.mjs';
import { momentOf, machineZone, nineHasPassed, stampOf } from './calendar-time.mjs';
import { slugOf } from './people-book.mjs';
import { parseAlert } from './say-values.mjs';

export const SAFE_ICS_NAME = /^[a-z0-9][a-z0-9-]{0,80}\.ics$/;
const PRIVATE_TITLE = 'Appointment';
const MADE = 'Made with Ownbuddy.';

export function titleOf(event) {
  if (event.private) return PRIVATE_TITLE;
  const { kind, company, role, round, time, what } = event;
  if (kind === 'reminder') return String(what ?? '');
  if (kind === 'checkin') return `Check in with ${company}`;
  return `Interview: ${[company, role].filter(Boolean).join(', ')}${round ? ` (${round})` : ''}${time ? '' : ', time to be confirmed'}`;
}

export function descriptionOf(event) {
  const { kind, company, role, round } = event;
  if (event.private || kind === 'reminder') return '';
  if (kind === 'checkin') return [role && `About the ${role} job.`, MADE].filter(Boolean).join('\n');
  return [role ? `Interview for ${role} at ${company}.` : `Interview at ${company}.`, round && `Round: ${round}.`, MADE].filter(Boolean).join('\n');
}

// Marks that turn the reading direction. Nobody sees them, so no text in the file keeps them. checkPlace uses this too.
export const DIRECTION_MARKS = '\\u061c\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069';
const REMOVED = new RegExp(`(?!\\n)[\\p{Cc}${DIRECTION_MARKS}]`, 'gu');

// Every text goes through here, so typed text can never start a line of its own.
const escapeText = (value) => String(value)
  .replace(/\p{Surrogate}/gu, '\ufffd')
  .replace(/\r\n|[\r\v\f\u0085\u2028\u2029]/g, '\n')
  .replace(/\t/g, ' ')
  .replace(REMOVED, '')
  .replace(/[\\;,]/g, '\\$&')
  .replace(/\n/g, '\\n');

// At most 75 bytes a line, cut between whole characters; the next line starts with one space.
function fold(line) {
  let out = '';
  let bytes = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > 75) { out += '\r\n '; bytes = 1; }
    out += ch;
    bytes += size;
  }
  return out;
}

const dayOnly = (date) => date.replaceAll('-', '');

export const isAlert = (v) => v !== null && parseAlert(v) === v;

// -P1D, -PT1H, -PT30M, or PT0S for "at the time".
function triggerOf(minutes) {
  if (minutes === 0) return 'PT0S';
  if (minutes % 1440 === 0) return `-P${minutes / 1440}D`;
  return minutes % 60 === 0 ? `-PT${minutes / 60}H` : `-PT${minutes}M`;
}

// DTSTART, DTEND and the alerts. Throws when the date or time is not real, so no half file is made.
function timesOf({ date, time, minutes, alert, zone = machineZone(), now }) {
  if (time) {
    const start = momentOf(date, time, zone);
    if (!start) throw new Error('not a real date and time');
    return { lines: [`DTSTART:${stampOf(start.ms)}`, `DTEND:${stampOf(start.ms + (Number(minutes) || 60) * 60000)}`], alerts: isAlert(alert) ? [triggerOf(alert)] : ['-P1D', '-PT1H'] };
  }
  if (!momentOf(date, '12:00', zone)) throw new Error('not a real date');
  const passed = now !== undefined && nineHasPassed(date, zone, now);
  return { lines: [`DTSTART;VALUE=DATE:${dayOnly(date)}`, `DTEND;VALUE=DATE:${dayOnly(addDays(date, 1))}`], alerts: passed ? [] : ['PT9H'] };
}

export function makeIcs(event) {
  if (!/^\d{8}T\d{6}Z$/.test(event.stamp)) throw new Error('not a time stamp');
  const { lines: when, alerts } = timesOf(event);
  const title = escapeText(titleOf(event));
  const place = event.private || event.kind !== 'interview' ? '' : event.place;
  const texts = [['LOCATION', place], ['DESCRIPTION', descriptionOf(event)]];
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ownbuddy//Calendar//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${escapeText(event.uid)}`, `DTSTAMP:${event.stamp}`, `LAST-MODIFIED:${event.stamp}`, `SEQUENCE:${Math.max(0, Math.trunc(Number(event.seq)) || 0)}`,
    ...when,
    `SUMMARY:${title}`,
    ...texts.filter(([, value]) => value).map(([name, value]) => `${name}:${escapeText(value)}`),
    ...(event.time && event.kind !== 'reminder' ? [] : ['TRANSP:TRANSPARENT']),
    ...alerts.flatMap((trigger) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${title}`, `TRIGGER:${trigger}`, 'END:VALARM']),
    'END:VEVENT', 'END:VCALENDAR',
  ].map((line) => `${fold(line)}\r\n`).join('');
}

// interview-<company>-<date>.ics and the like: plain letters, digits and hyphens only.
export function icsName(event) {
  const { kind, date } = event;
  const first = event.private ? 'appointment' : kind === 'checkin' ? 'check-in' : kind;
  const company = event.private || kind === 'reminder' ? '' : slugOf(String(event.company).replace(/ß/g, 'ss')).replace(/-+$/, '');
  const name = `${[first, company, date].filter(Boolean).join('-')}.ics`;
  return SAFE_ICS_NAME.test(name) ? name : 'appointment.ics';
}
