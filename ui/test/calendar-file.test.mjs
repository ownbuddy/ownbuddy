// The calendar file (.ics) and the clock rules behind it. Fixed clock, named zones, made up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeIcs, icsName, titleOf, descriptionOf, SAFE_ICS_NAME } from '../src/data/ics.mjs';
import { momentOf, zoneName, hasEnded, nineHasPassed, stampOf, nowOf } from '../src/data/calendar-time.mjs';

const BERLIN = 'Europe/Berlin';
const NOW = Date.parse('2026-12-26T10:54:32Z');
const iso = (m) => new Date(m.ms).toISOString().slice(0, 16);
const base = {
  uid: '3f0c1a2b-0000-4000-8000-000000000001', seq: 1, stamp: '20261226T105432Z', kind: 'interview',
  date: '2026-12-29', time: '14:00', zone: BERLIN, minutes: 60, company: 'Example Co', role: 'Engineer',
  round: 'Second round', place: 'https://meet.example.com/abc', private: false, now: NOW,
};
const ev = (over = {}) => ({ ...base, ...over });

// A small strict reader: CR LF only, at most 75 bytes a line, whole characters, balanced blocks,
// known property names, required fields. Returns { event, alarms, names }.
const KNOWN = new Set(['BEGIN', 'END', 'VERSION', 'PRODID', 'CALSCALE', 'UID', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE',
  'DTSTART', 'DTEND', 'SUMMARY', 'LOCATION', 'DESCRIPTION', 'TRANSP', 'ACTION', 'TRIGGER']);
const plain = (v) => v.replace(/\\([\\;,n])/g, (_, c) => (c === 'n' ? '\n' : c));

function read(text) {
  assert.ok(text.endsWith('\r\n'), 'last line ends with CR LF');
  const lines = text.slice(0, -2).split('\r\n');
  for (const l of lines) {
    assert.ok(!/[\r\n\u0085\u2028\u2029]/.test(l), 'no bare line end');
    assert.ok(Buffer.byteLength(l, 'utf8') <= 75, `over 75 bytes: ${l}`);
    assert.equal(Buffer.from(l, 'utf8').toString('utf8'), l, 'whole characters only');
  }
  const stack = []; const event = {}; const alarms = []; const names = [];
  for (const line of lines.join('\r\n').replace(/\r\n /g, '').split('\r\n')) {
    const m = /^([A-Z-]+)((?:;[A-Z]+=[A-Z-]+)*):(.*)$/.exec(line);
    assert.ok(m && KNOWN.has(m[1]), `unknown line: ${line}`);
    const [, name, params, value] = m;
    names.push(name);
    if (name === 'BEGIN') { stack.push(value); if (value === 'VALARM') alarms.push({}); continue; }
    if (name === 'END') { assert.equal(stack.pop(), value); continue; }
    if (['SUMMARY', 'LOCATION', 'DESCRIPTION'].includes(name)) assert.ok(!/(^|[^\\])(\\\\)*[;,]/.test(value), `not escaped: ${line}`);
    const into = stack.at(-1) === 'VALARM' ? alarms.at(-1) : stack.at(-1) === 'VEVENT' ? event : null;
    if (into) { assert.ok(!(name in into), `twice: ${name}`); into[name] = plain(value); if (params) into[`${name}${params}`] = value; }
  }
  assert.deepEqual(stack, []);
  assert.equal(names.filter((n) => n === 'BEGIN').length, 2 + alarms.length, 'one calendar, one event');
  for (const k of ['UID', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE', 'DTSTART', 'DTEND', 'SUMMARY']) assert.ok(k in event, `missing ${k}`);
  return { event, alarms, names };
}

test('a timed interview: fields, moment in UTC, two alerts', () => {
  const text = makeIcs(ev());
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Ownbuddy//Calendar//EN\r\nCALSCALE:GREGORIAN\r\nBEGIN:VEVENT\r\n'));
  const { event, alarms, names } = read(text);
  assert.ok(!names.includes('METHOD'));
  assert.equal(event.UID, base.uid);
  assert.equal(event.SEQUENCE, '1');
  assert.equal(event.DTSTAMP, base.stamp);
  assert.equal(event['LAST-MODIFIED'], base.stamp);
  assert.equal(event.DTSTART, '20261229T130000Z');
  assert.equal(event.DTEND, '20261229T140000Z');
  assert.equal(event.SUMMARY, 'Interview: Example Co, Engineer (Second round)');
  assert.equal(event.LOCATION, base.place);
  assert.equal(event.DESCRIPTION, 'Interview for Engineer at Example Co.\nRound: Second round.\nMade with Ownbuddy.');
  assert.ok(!('TRANSP' in event));
  assert.deepEqual(alarms.map((a) => a.TRIGGER), ['-P1D', '-PT1H']);
  assert.ok(alarms.every((a) => a.ACTION === 'DISPLAY' && a.DESCRIPTION === event.SUMMARY));
  assert.equal(makeIcs(ev()), text, 'same input, same bytes');
});

test('empty parts are left out', () => {
  const { event } = read(makeIcs(ev({ round: '', place: '', role: '' })));
  assert.equal(event.SUMMARY, 'Interview: Example Co');
  assert.equal(event.DESCRIPTION, 'Interview at Example Co.\nMade with Ownbuddy.');
  assert.ok(!('LOCATION' in event));
});

test('whole day: interview with no time, check-in, reminder', () => {
  const a = read(makeIcs(ev({ time: '', round: '', date: '2026-12-31' })));
  assert.equal(a.event['DTSTART;VALUE=DATE'], '20261231');
  assert.equal(a.event['DTEND;VALUE=DATE'], '20270101');
  assert.equal(a.event.SUMMARY, 'Interview: Example Co, Engineer, time to be confirmed');
  assert.equal(a.event.TRANSP, 'TRANSPARENT');
  assert.deepEqual(a.alarms.map((x) => x.TRIGGER), ['PT9H']);

  const c = read(makeIcs(ev({ kind: 'checkin', time: '' })));
  assert.equal(c.event.SUMMARY, 'Check in with Example Co');
  assert.equal(c.event.DESCRIPTION, 'About the Engineer job.\nMade with Ownbuddy.');
  assert.ok(!('LOCATION' in c.event));
  assert.equal(c.event.TRANSP, 'TRANSPARENT');

  const r = read(makeIcs({ uid: base.uid, seq: 0, stamp: base.stamp, kind: 'reminder', date: '2027-01-05', zone: BERLIN, what: 'Send the form', now: NOW }));
  assert.equal(r.event.SUMMARY, 'Send the form');
  assert.ok(!('DESCRIPTION' in r.event) && !('LOCATION' in r.event));
});

test('a whole day today has no alert after 9:00', () => {
  const today = { kind: 'checkin', time: '', date: '2026-12-26' };
  assert.equal(read(makeIcs(ev(today))).alarms.length, 0);
  assert.equal(read(makeIcs(ev({ ...today, now: Date.parse('2026-12-26T07:59:00Z') }))).alarms.length, 1);
  assert.equal(nineHasPassed('2026-12-26', BERLIN, Date.parse('2026-12-26T08:00:00Z')), true);
  assert.equal(nineHasPassed('2026-12-27', BERLIN, NOW), false);
});

test('private: only Appointment, nothing else from the job or reminder', () => {
  for (const over of [{}, { time: '' }, { kind: 'checkin', time: '' }, { kind: 'reminder', time: '', what: 'Secret errand' }]) {
    const e = ev({ ...over, private: true });
    const text = makeIcs(e);
    const { event, alarms } = read(text);
    assert.equal(event.SUMMARY, 'Appointment');
    assert.ok(!('LOCATION' in event) && !('DESCRIPTION' in event));
    assert.ok(alarms.every((a) => a.DESCRIPTION === 'Appointment'));
    assert.doesNotMatch(text, /Example|Engineer|Second|meet\.|Secret/);
    assert.equal(icsName(e), 'appointment-2026-12-29.ics');
  }
});

test('fields that must never be in the file are ignored', () => {
  const text = makeIcs(ev({ salary: 'SALARY-X', notes: 'NOTES-X', note: 'NOTE-X', score: 'SCORE-X', contacts: 'CONTACT-X', cv: 'CV-X', url: 'URL-X' }));
  assert.doesNotMatch(text, /-X/);
});

test('folding at 75 bytes keeps multi-byte characters whole', () => {
  for (const ch of ['a', '\u00fc', '\u00df', '\u20ac', '\u{1F600}']) {
    const company = ch.repeat(300);
    for (let pad = 0; pad < 4; pad += 1) {
      const { event } = read(makeIcs(ev({ company: 'x'.repeat(pad) + company })));
      assert.ok(event.SUMMARY.includes(company), 'unfolds to the same text');
    }
  }
});

test('escaping: backslash, semicolon, comma, new line, control and direction marks', () => {
  const what = 'a\\b;c,d\r\ne\rf\ng\u2028h\u2029i\u0085j\u000bk\u000cl\tm\u0000n\u007fo\u202ep\u200fq\u2066r\ud800s';
  const { event } = read(makeIcs(ev({ kind: 'reminder', time: '', what })));
  assert.equal(event.SUMMARY, 'a\\b;c,d\ne\nf\ng\nh\ni\nj\nk\nl mnopqr\ufffds');
});

test('line breaks in any field add no line', () => {
  const attack = (tag) => `${tag}\r\nATTENDEE:mailto:x@example.com\nEND:VEVENT\rBEGIN:VEVENT\u2028URL:x`;
  const clean = read(makeIcs(ev())).names;
  for (const field of ['company', 'role', 'round', 'place']) {
    const { names, event } = read(makeIcs(ev({ [field]: attack(field) })));
    assert.deepEqual(names, clean, field);
    assert.ok(`${event.SUMMARY}\n${event.LOCATION}`.includes(`${field}\nATTENDEE:`));
  }
  const r = { kind: 'reminder', time: '' };
  assert.deepEqual(read(makeIcs(ev({ ...r, what: attack('what') }))).names, read(makeIcs(ev({ ...r, what: 'x' }))).names);
  assert.deepEqual(read(makeIcs(ev({ uid: attack('u'), seq: '2\r\nX:1' }))).names, clean);
  assert.throws(() => makeIcs(ev({ stamp: attack('s') })));
  assert.throws(() => makeIcs(ev({ date: attack('d') })));
  assert.throws(() => makeIcs(ev({ time: '25:99' })));
});

test('summer, winter and other zones', () => {
  assert.equal(iso(momentOf('2026-12-29', '14:00', BERLIN)), '2026-12-29T13:00');
  assert.equal(iso(momentOf('2027-07-01', '14:00', BERLIN)), '2027-07-01T12:00');
  assert.equal(iso(momentOf('2026-12-29', '14:00', 'America/New_York')), '2026-12-29T19:00');
  assert.equal(iso(momentOf('2027-07-01', '14:00', 'America/New_York')), '2027-07-01T18:00');
  assert.equal(iso(momentOf('2026-12-29', '14:00', 'Asia/Kolkata')), '2026-12-29T08:30');
  assert.equal(iso(momentOf('2026-12-29', '14:00', 'UTC')), '2026-12-29T14:00');
  assert.equal(zoneName('2026-12-29', BERLIN), 'Central European Standard Time');
  assert.equal(zoneName('2027-07-01', BERLIN), 'Central European Summer Time');
  for (const [d, t] of [['2027-02-29', '10:00'], ['2026-12-29', '24:00'], ['2026-12-29', '25:99'], ['x', '10:00'], ['2026-12-29', '']]) assert.equal(momentOf(d, t, BERLIN), null, `${d} ${t}`);
});

test('spring forward: the skipped hour moves on', () => {
  const m = momentOf('2027-03-28', '02:30', BERLIN);
  assert.deepEqual([m.kind, m.time, iso(m)], ['skipped', '03:30', '2027-03-28T01:30']);
  const n = momentOf('2027-03-14', '02:30', 'America/New_York');
  assert.deepEqual([n.kind, n.time, iso(n)], ['skipped', '03:30', '2027-03-14T07:30']);
  assert.deepEqual([momentOf('2027-03-28', '01:59', BERLIN).kind, momentOf('2027-03-28', '03:00', BERLIN).kind], ['ok', 'ok']);
  assert.equal(read(makeIcs(ev({ date: '2027-03-28', time: '02:30' }))).event.DTSTART, '20270328T013000Z');
});

test('autumn back: the doubled hour takes the first one', () => {
  const m = momentOf('2027-10-31', '02:30', BERLIN);
  assert.deepEqual([m.kind, m.time, iso(m)], ['twice', '02:30', '2027-10-31T00:30']);
  const n = momentOf('2027-11-07', '01:30', 'America/New_York');
  assert.deepEqual([n.kind, iso(n)], ['twice', '2027-11-07T05:30']);
  assert.equal(momentOf('2027-10-31', '03:00', BERLIN).kind, 'ok');
  // Length is added to the moment, not to the wall clock.
  const { event } = read(makeIcs(ev({ date: '2027-10-31', time: '02:30', minutes: 120 })));
  assert.deepEqual([event.DTSTART, event.DTEND], ['20271031T003000Z', '20271031T023000Z']);
});

test('over midnight', () => {
  const { event } = read(makeIcs(ev({ date: '2026-12-31', time: '23:30', minutes: 90 })));
  assert.deepEqual([event.DTSTART, event.DTEND], ['20261231T223000Z', '20270101T000000Z']);
});

test('has it ended', () => {
  const at = (t) => Date.parse(t);
  const e = { date: '2026-12-26', time: '11:00', zone: BERLIN };
  assert.equal(hasEnded({ ...e, now: at('2026-12-26T10:59:00Z') }), false);
  assert.equal(hasEnded({ ...e, now: at('2026-12-26T11:00:00Z') }), true);
  assert.equal(hasEnded({ ...e, minutes: 120, now: at('2026-12-26T11:00:00Z') }), false);
  assert.equal(hasEnded({ ...e, time: '', now: at('2026-12-26T22:59:00Z') }), false);
  assert.equal(hasEnded({ ...e, time: '', now: at('2026-12-26T23:00:00Z') }), true);
});

test('now and time stamp', () => {
  assert.equal(nowOf({ now: () => NOW, today: '2027-01-01' }, BERLIN), NOW);
  assert.equal(nowOf({ today: '2026-12-26' }, BERLIN), Date.parse('2026-12-25T23:00:00Z'));
  assert.ok(Math.abs(nowOf({}, BERLIN) - Date.now()) < 5000);
  assert.equal(stampOf(NOW), '20261226T105432Z');
});

test('file names are plain and safe', () => {
  assert.equal(icsName(ev()), 'interview-example-co-2026-12-29.ics');
  assert.equal(icsName(ev({ kind: 'checkin', company: 'M\u00fcller & S\u00f6hne' })), 'check-in-muller-sohne-2026-12-29.ics');
  assert.equal(icsName(ev({ company: 'Stra\u00dfe AG' })), 'interview-strasse-ag-2026-12-29.ics');
  assert.equal(icsName(ev({ kind: 'reminder', what: 'Secret errand' })), 'reminder-2026-12-29.ics');
  assert.equal(icsName(ev({ company: '\u682a\u5f0f\u4f1a\u793e' })), 'interview-2026-12-29.ics');
  assert.equal(icsName(ev({ company: '../../etc/pass"wd\r\n' })), 'interview-etc-pass-wd-2026-12-29.ics');
  for (const company of ['a'.repeat(300), `${'a'.repeat(39)} bcd`]) {
    const name = icsName(ev({ company }));
    assert.match(name, SAFE_ICS_NAME);
    assert.doesNotMatch(name, /--/);
    assert.ok(name.length <= 'interview--2026-12-29.ics'.length + 40);
  }
  assert.equal(icsName(ev({ date: '../x' })), 'appointment.ics');
});

test('the words the check page shows are the words in the file', () => {
  const { event } = read(makeIcs(ev()));
  assert.equal(titleOf(ev()), event.SUMMARY);
  assert.equal(descriptionOf(ev()), event.DESCRIPTION);
  assert.equal(descriptionOf(ev({ private: true })), '');
});

// job-search has its own dependencies, which may not be installed: skip then.
const reader = await import('../../job-search/ics-interview.mjs').catch(() => null);

test('round trip through the job-search .ics reader', { skip: !reader && 'job-search dependencies not installed' }, () => {
  const e = ev({ company: 'M\u00fcller; S\u00f6hne, GmbH \u{1F600}'.repeat(3) });
  const { event } = reader.parseIcs(makeIcs(e), { displayZone: BERLIN });
  assert.equal(event.summary, titleOf(e));
  assert.equal(event.location, e.place);
  assert.equal(event.start.utc, '2026-12-29T13:00:00Z');
  assert.equal(event.durationMinutes, 60);
  assert.equal(event.display.start.time, '14:00');
  const day = reader.parseIcs(makeIcs(ev({ time: '' })), { displayZone: BERLIN }).event;
  assert.deepEqual([day.allDay, day.start.local], [true, '2026-12-29']);
});
