// The list of calendar events ({DATA}/ui-state/calendar.json). All data is made up, in temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  changeList, checkPlace, deletedByHand, keepInterview, readList, recordFor, recordsFor, removeInterview, saveEvent, stateOf,
} from '../src/data/calendar-list.mjs';
import { MAX_BYTES } from '../src/files.mjs';
import { makeTemp } from './helpers.mjs';

const TODAY = '2026-12-26';
const NOW = new Date('2026-12-26T10:54:32Z');
const LATER = new Date('2026-12-27T08:00:00Z');
const LINK = 'https://meet.example.com/abc?pwd=secret123';
const A = 'interview booked 2026-12-29 14:00';
const B = 'interview booked 2026-12-30 15:00';
const job = { kind: 'interview', num: 12, company: 'Example Co' };
const ident = (key, more = {}) => ({ ...job, key, ...more });

function world(t) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  const dir = join(temp.dataDir, 'ui-state');
  return { dataDir: temp.dataDir, dir, path: join(dir, 'calendar.json') };
}
const put = (w, text) => { mkdirSync(w.dir, { recursive: true }); writeFileSync(w.path, text); };

// A stand-in for the file maker: the same fields a real one has, plus what varies.
const fileText = (v, body) => `UID:${v.uid}\r\nDTSTAMP:${v.stamp}\r\nLAST-MODIFIED:${v.stamp}\r\nSEQUENCE:${v.seq}\r\n${body}\r\n`;
function save(w, id, more = {}) {
  const { now = NOW, today = TODAY, date = '2026-12-29', time = '14:00', round = '', place = '', minutes = 60, title = 'Interview' } = more;
  return saveEvent(w.dataDir, id, {
    today, now, date, time, round, place, minutes, private: false,
    build: (v) => fileText(v, `SUMMARY:${title} ${date} ${time} ${round} ${place} ${minutes}`),
  });
}
const uidOf = (r) => /UID:(\S+)/.exec(r.text)[1];
const seqOf = (r) => Number(/SEQUENCE:(\d+)/.exec(r.text)[1]);
const events = (w) => readList(w.dataDir).events;
const change = (w, fn, today = TODAY) => changeList(w.dataDir, today, fn);

test('a missing list is empty and reading makes nothing', (t) => {
  const w = world(t);
  assert.deepEqual(readList(w.dataDir), { state: 'ok', events: [] });
  assert.equal(existsSync(w.dir), false);
});

test('a change that changes nothing does not create the file', (t) => {
  const w = world(t);
  assert.deepEqual(change(w, (e) => keepInterview(e, { ...job, from: null, to: A, place: '' })), { ok: true });
  assert.deepEqual(change(w, (e) => removeInterview(e, ident(A))), { ok: true });
  assert.equal(existsSync(w.path), false);
});

const record = { uid: 'u1', kind: 'interview', num: 12, company: 'Example Co', key: A, place: '', saved: null };
const saved = { on: TODAY, seq: 1, stamp: '20261226T105432Z', print: 'a'.repeat(64), date: '2026-12-29', time: '14:00', round: '', place: '', minutes: 60, private: false };
const list = (over, version = 1) => JSON.stringify({ version, events: [{ ...record, ...over }] });

test('a good record is read, also a saved one and a reminder', (t) => {
  const w = world(t);
  put(w, JSON.stringify({ version: 1, events: [{ ...record, saved }, { ...record, uid: 'u2', kind: 'reminder', num: null, company: null, key: 'abc' }] }));
  assert.equal(readList(w.dataDir).state, 'ok');
  assert.equal(events(w).length, 2);
});

const broken = {
  'not JSON': '{"version":1,"events":[',
  'an empty file': '',
  'a newer version': list({}, 2),
  'no events': '{"version":1}',
  'events not a list': '{"version":1,"events":{}}',
  'top level null': 'null',
  'a record that is null': '{"version":1,"events":[null]}',
  'no identity': list({ uid: '' }),
  'an unknown kind': list({ kind: 'birthday' }),
  'a job number as text': list({ num: '12' }),
  'no company': list({ company: null }),
  'no key': list({ key: 7 }),
  'a place that is not text': list({ place: null }),
  'saved missing': list({ saved: undefined }),
  'saved of the wrong shape': list({ saved: { ...saved, seq: '1' } }),
  'a saved date that is not a date': list({ saved: { ...saved, date: '2026-13-40' } }),
  'a time stamp with a line break': list({ saved: { ...saved, stamp: '20261226T105432Z\r\nX:1' } }),
  'over 5 MB': `${list({})}${' '.repeat(MAX_BYTES)}`,
};
for (const [name, text] of Object.entries(broken)) {
  test(`${name}: broken, and never written`, (t) => {
    const w = world(t);
    put(w, text);
    assert.equal(readList(w.dataDir).state, 'broken');
    assert.deepEqual(change(w, (e) => keepInterview(e, { ...job, from: null, to: B, place: LINK })), { ok: false, reason: 'broken' });
    const r = save(w, ident(A));
    assert.equal(r.noted, false, 'the file is still made');
    assert.equal(seqOf(r), 1);
    assert.equal(readFileSync(w.path, 'utf8'), text);
  });
}

test('a path that exists but cannot be read is broken', (t) => {
  const w = world(t);
  mkdirSync(w.path, { recursive: true });
  assert.equal(readList(w.dataDir).state, 'broken');
  assert.equal(save(w, ident(A)).noted, false);
  assert.equal(statSync(w.path).isDirectory(), true);
});

test('a failed write keeps the old list, leaves no temporary file and says so without the link', (t) => {
  const w = world(t);
  put(w, list({}));
  chmodSync(w.dir, 0o500);
  try {
    assert.deepEqual(change(w, (e) => keepInterview(e, { ...job, from: A, to: B, place: LINK })), { ok: false, reason: 'write' });
    const r = save(w, ident(A), { place: LINK });
    assert.equal(r.ok, true);
    assert.equal(r.noted, false);
    assert.match(r.text, /SUMMARY/);
    assert.equal(readFileSync(w.path, 'utf8'), list({}));
    assert.deepEqual(readdirSync(w.dir), ['calendar.json']);
  } finally {
    chmodSync(w.dir, 0o700);
  }
});

test('a list that would grow past 5 MB is not written', (t) => {
  const w = world(t);
  put(w, list({}));
  assert.deepEqual(change(w, (e) => [...e, { ...record, uid: 'u2', place: 'x'.repeat(MAX_BYTES) }]), { ok: false, reason: 'write' });
  assert.equal(readFileSync(w.path, 'utf8'), list({}));
});

test('a file that cannot be built writes nothing', (t) => {
  const w = world(t);
  assert.throws(() => saveEvent(w.dataDir, ident(A), { today: TODAY, now: NOW, date: '2026-12-29', time: '', round: '', place: '', minutes: null, private: false, build: () => { throw new Error('no'); } }));
  assert.equal(existsSync(w.path), false);
});

test('first save: a random identity, version 1, private file mode', (t) => {
  const w = world(t);
  const r = save(w, ident(A), { place: LINK });
  assert.equal(r.noted, true);
  assert.match(uidOf(r), /^[0-9a-f-]{36}$/);
  assert.equal(seqOf(r), 1);
  const [rec] = events(w);
  assert.equal(rec.place, LINK);
  assert.deepEqual({ ...rec.saved, print: '' }, { on: TODAY, seq: 1, stamp: '20261226T105432Z', print: '', date: '2026-12-29', time: '14:00', round: '', place: LINK, minutes: 60, private: false });
  assert.match(rec.saved.print, /^[0-9a-f]{64}$/);
  assert.equal(statSync(w.path).mode & 0o777, 0o600);
});

test('the same content again gives the same bytes; changed content raises the version', (t) => {
  const w = world(t);
  const one = save(w, ident(A));
  const again = save(w, ident(A), { now: LATER, today: '2026-12-27' });
  assert.equal(again.text, one.text);
  assert.equal(events(w)[0].saved.on, '2026-12-27');
  const two = save(w, ident(A), { now: LATER, minutes: 90 });
  assert.equal(uidOf(two), uidOf(one));
  assert.equal(seqOf(two), 2);
  assert.match(two.text, /DTSTAMP:20261227T080000Z/);
  assert.equal(events(w).length, 1);
});

test('an alert that drops out later the same day does not raise the version', (t) => {
  const w = world(t);
  const alarm = 'BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:PT9H\r\nEND:VALARM\r\n';
  const press = (now, extra) => saveEvent(w.dataDir, ident(A), {
    today: TODAY, now, date: TODAY, time: '', round: '', place: '', minutes: null, private: false,
    build: (v) => `BEGIN:VEVENT\r\n${fileText(v, 'SUMMARY:Interview')}${extra}END:VEVENT\r\n`,
  });
  const before = press(NOW, alarm);
  const after = press(LATER, '');
  assert.equal(seqOf(after), 1);
  assert.equal(after.text, before.text.replace(alarm, ''));
});

test('interview changed in the form: identity kept across the move, place kept, cleared or set', (t) => {
  const w = world(t);
  const one = save(w, ident(A), { place: LINK });
  change(w, (e) => keepInterview(e, { ...job, from: A, to: B }));
  assert.equal(recordFor(events(w), ident(A)), null);
  assert.equal(recordFor(events(w), ident(B)).place, LINK);
  const two = save(w, ident(B), { date: '2026-12-30', time: '15:00', place: LINK });
  assert.equal(uidOf(two), uidOf(one));
  assert.equal(seqOf(two), 2);
  change(w, (e) => keepInterview(e, { ...job, from: B, to: B, place: '' }));
  assert.equal(recordFor(events(w), ident(B)).place, '');
  assert.equal(events(w).length, 1);
});

test('a new interview with a place gets a record that was never saved', (t) => {
  const w = world(t);
  change(w, (e) => keepInterview(e, { ...job, from: null, to: A, place: 'Room 4' }));
  const [rec] = events(w);
  assert.equal(rec.place, 'Room 4');
  assert.equal(rec.saved, null);
  assert.equal(uidOf(save(w, ident(A))), rec.uid);
});

test('moving onto the note of a removed interview leaves one record, the one a calendar knows', (t) => {
  const w = world(t);
  const old = save(w, ident(B), { date: '2026-12-30', time: '15:00' });
  change(w, (e) => keepInterview(e, { ...job, from: null, to: A, place: 'Room 4' }));
  change(w, (e) => keepInterview(e, { ...job, from: A, to: B }));
  assert.equal(events(w).length, 1);
  assert.equal(events(w)[0].uid, uidOf(old));
});

test('interview removed: a never saved record is dropped, a saved one stays for the warning', (t) => {
  const w = world(t);
  change(w, (e) => keepInterview(e, { ...job, from: null, to: B, place: 'Room 4' }));
  change(w, (e) => removeInterview(e, ident(B)));
  assert.deepEqual(events(w), []);
  const one = save(w, ident(A));
  change(w, (e) => removeInterview(e, ident(A)));
  assert.equal(stateOf(events(w)[0], null, TODAY), 'gone');
  // The same interview added again later, or a note taken out and put back by hand: the same identity.
  assert.equal(save(w, ident(A)).text, one.text);
});

test('a note changed outside the app is removed plus new', (t) => {
  const w = world(t);
  const one = save(w, ident(A));
  assert.equal(recordFor(events(w), ident(B)), null);
  assert.notEqual(uidOf(save(w, ident(B), { date: '2026-12-30' })), uidOf(one));
  assert.equal(events(w).length, 2);
});

test('check-in: moved keeps the identity, a logged one starts a new identity, removing it brings the old back', (t) => {
  const w = world(t);
  const cycle = (n) => ({ ...job, kind: 'checkin', key: `cycle ${n}` });
  const one = save(w, cycle(0), { time: '' });
  assert.equal(uidOf(save(w, cycle(0), { time: '', date: '2027-01-04' })), uidOf(one));
  assert.notEqual(uidOf(save(w, cycle(1), { time: '', date: '2027-01-08' })), uidOf(one));
  assert.equal(uidOf(save(w, cycle(0), { time: '', date: '2027-01-04' })), uidOf(one));
});

test('reminder: snoozed keeps the identity, the next repeat has its own', (t) => {
  const w = world(t);
  const rem = (key) => ({ kind: 'reminder', num: null, company: null, key });
  const one = save(w, rem('r1'), { time: '' });
  assert.equal(uidOf(save(w, rem('r1'), { time: '', date: '2027-01-02' })), uidOf(one));
  assert.notEqual(uidOf(save(w, rem('r2'), { time: '', date: '2027-01-29' })), uidOf(one));
  assert.equal(readList(w.dataDir).state, 'ok');
});

test('old date passed and the new one is later: a new identity', (t) => {
  const w = world(t);
  const one = save(w, ident(A));
  change(w, (e) => keepInterview(e, { ...job, from: A, to: B }), '2026-12-30');
  const two = save(w, ident(B), { today: '2026-12-30', date: '2026-12-30', time: '15:00' });
  assert.notEqual(uidOf(two), uidOf(one));
  assert.equal(seqOf(two), 1);
  assert.equal(events(w).length, 1);
});

test('a job number used again never shows another job dates', (t) => {
  const w = world(t);
  const one = save(w, ident(A));
  const other = ident(A, { company: 'Other Co' });
  assert.equal(recordFor(events(w), other), null);
  assert.deepEqual(recordsFor(events(w), 12, 'Other Co'), []);
  assert.equal(recordsFor(events(w), 12, 'Example Co').length, 1);
  assert.notEqual(uidOf(save(w, other)), uidOf(one));
});

test('state of an event', () => {
  const rec = { ...record, saved: { ...saved, round: 'First', place: 'Room 4' } };
  const now = { date: '2026-12-29', time: '14:00', round: 'First', place: 'Room 4' };
  assert.equal(stateOf(null, now, TODAY), 'none');
  assert.equal(stateOf(record, now, TODAY), 'none');
  assert.equal(stateOf(rec, now, TODAY), 'added');
  assert.equal(stateOf(rec, { ...now, date: '2026-12-30' }, TODAY), 'moved');
  assert.equal(stateOf(rec, { ...now, time: '' }, TODAY), 'moved');
  assert.equal(stateOf(rec, { ...now, round: 'Second' }, TODAY), 'changed');
  assert.equal(stateOf(rec, { ...now, place: '' }, TODAY), 'changed');
  assert.equal(stateOf(rec, null, '2026-12-29'), 'gone');
  assert.equal(stateOf(rec, null, '2026-12-30'), 'none');
  assert.equal(stateOf(rec, { ...now, date: '2027-01-05' }, '2026-12-30'), 'none');
});

test('"I have deleted it": a booked interview keeps its place, anything else is dropped', (t) => {
  const w = world(t);
  save(w, ident(A), { place: LINK });
  change(w, (e) => deletedByHand(e, ident(A), { booked: true }));
  assert.equal(events(w)[0].saved, null);
  assert.equal(events(w)[0].place, LINK);
  save(w, ident(A), { place: LINK });
  change(w, (e) => deletedByHand(e, ident(A), { booked: false }));
  assert.deepEqual(events(w), []);
});

test('each write drops records more than 90 days past, never a later date', (t) => {
  const w = world(t);
  const rec = (uid, key, date) => ({ ...record, uid, key, saved: date ? { ...saved, date } : null });
  put(w, JSON.stringify({ version: 1, events: [
    rec('old-saved', 'interview booked 2026-09-26', '2026-09-26'),
    rec('edge', 'interview booked 2026-09-27', '2026-09-27'),
    rec('old-unsaved', 'old 2026-01-02 10:00'),
    rec('moved-later', 'interview booked 2027-01-05', '2026-01-02'),
    { ...rec('no-date', 'cycle 2'), kind: 'checkin' },
  ] }));
  change(w, (e) => keepInterview(e, { ...job, from: null, to: B, place: 'Room 4' }));
  assert.deepEqual(events(w).map((e) => e.uid).slice(0, -1), ['edge', 'moved-later', 'no-date']);
});

test('checkPlace: plain addresses and whole links are accepted and cleaned', () => {
  for (const text of ['', 'Hauptstr. 5/2, 10115 Berlin', 'Zoom, the link comes later', 'Room 4', 'Bldg.A', 'Data: room 4', LINK, 'http://meet.example.com/x', 'HTTPS://meet.example.com']) {
    assert.deepEqual(checkPlace(text), { ok: true, place: text }, text);
  }
  assert.deepEqual(checkPlace('  Room 4\r\nsecond\tfloor\u0000 '), { ok: true, place: 'Room 4  second floor' });
  assert.deepEqual(checkPlace(undefined), { ok: true, place: '' });
  assert.equal(checkPlace('x'.repeat(300)).ok, true);
});

test('checkPlace: each bad link form is refused without repeating it', () => {
  for (const text of ['ftp://example.com/a', 'zoommtg://zoom.example/join', 'javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'mailto:sam@example.com', 'www.example.com', 'meet.example.com/abc', 'büro.example/raum', 'example.com:8080/x', '://example.com']) {
    const r = checkPlace(text);
    assert.equal(r.ok, false, text);
    assert.match(r.error, /^That link does not start with/);
    assert.equal(r.error.includes(text), false);
  }
  assert.equal(checkPlace('x'.repeat(301)).error, 'The meeting link or place is too long. Use 300 characters or fewer. Nothing was saved.');
});

test('checkPlace: invisible characters are taken out before the check and not stored', () => {
  for (const mark of ['\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069', '\u00ad', '\u200b', '\u200c', '\u200d', '\u2060', '\ufeff']) {
    const code = `U+${mark.codePointAt(0).toString(16)}`;
    assert.equal(checkPlace(`java${mark}script:alert(1)`).ok, false, code);
    assert.equal(checkPlace(`www${mark}.example.com`).ok, false, code);
    assert.deepEqual(checkPlace(`${mark}Room${mark} 4${mark}`), { ok: true, place: 'Room 4' }, code);
  }
  assert.equal(checkPlace(`${'x'.repeat(300)}\u200b`).ok, true);
});

test('checkPlace: a script-like scheme is refused, also with capitals and spaces', () => {
  for (const scheme of ['javascript', 'data', 'vbscript', 'blob', 'file']) {
    const upper = scheme.toUpperCase();
    const forms = [`${scheme}:x`, `${upper}:x`, `${scheme}:x y`, `  ${scheme}:x`, `${scheme} :x`, `${scheme} : x`,
      `${scheme[0]} ${scheme.slice(1)}:x`, `${[...upper].join(' ')} : x`, `${scheme}\u00a0:x`];
    // "data: room 4" and "file: blue folder" are places; the other three are never one.
    if (scheme !== 'data' && scheme !== 'file') forms.push(`${scheme}: x`, `${scheme}: alert(1)`, `${scheme}:\nx`);
    for (const text of forms) assert.equal(checkPlace(text).ok, false, JSON.stringify(text));
  }
  for (const text of ['Data: room 4', 'data: room 4', 'FILE: blue folder', 'Data science lab: room 2', 'Profile: desk 3', 'The data: room 4', 'Blob Cafe: first floor']) {
    assert.deepEqual(checkPlace(text), { ok: true, place: text }, text);
  }
});

test('a meeting link reaches the list only, never a log', (t) => {
  const w = world(t);
  const said = [];
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) t.mock.method(console, m, (...a) => said.push(a.join(' ')));
  save(w, ident(A), { place: LINK });
  change(w, (e) => keepInterview(e, { ...job, from: A, to: B, place: LINK }));
  put(w, `{"version":1,"events":[{"place":"${LINK}"`);
  save(w, ident(B), { place: LINK });
  change(w, (e) => e);
  assert.deepEqual(said, []);
  assert.deepEqual(readdirSync(w.dir), ['calendar.json']);
});
