// A chosen alert and a reminder's time in the calendar. All data is made up, in temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, request } from 'node:http';
import { calendarEvents, onOf } from '../src/data/calendar-events.mjs';
import { changeList, deletedByHand, dropLooseReminders, keepTiming, readList, recordFor, saveEvent, stateOf } from '../src/data/calendar-list.mjs';
import { makeIcs } from '../src/data/ics.mjs';
import { checkPage } from '../src/pages/calendar.mjs';
import { createCalendarWiring } from '../src/calendar-wiring.mjs';
import { setModule, MODULE_KEYS } from '../src/modules.mjs';
import { makeTemp, writeFiles } from './helpers.mjs';

const TODAY = '2026-12-26';
const ZONE = 'Europe/Berlin';
const NOW = Date.parse('2026-12-26T10:54:00Z'); // 11:54 in Berlin
process.env.TZ = ZONE;
const KEY = 'interview booked 2026-12-29 14:00';
const JOB = { kind: 'interview', num: 12, company: 'Example Co' };
const BANK = { kind: 'reminder', num: null, company: null, key: 'call-the-bank' };

// calendar.json exactly as part 1 wrote it.
const part1Record = (head, print, time, minutes) => ({ ...head, place: '', saved: { on: TODAY, seq: 1, stamp: '20261226T105400Z', print, date: '2026-12-29', time, round: '', place: '', minutes, private: false } });
const PART1 = `${JSON.stringify({ version: 1, events: [
  part1Record({ uid: '6bc843c0-85af-4377-9ef3-4f21e718f3cc', ...JOB, key: KEY }, '40a489fa966e3fa21b7b25b0d4e76e2e3cc00912748539ada8b33cae35a385df', '14:00', 60),
  part1Record({ uid: '52857f97-c13e-4c2e-831d-00c7d31dcd3b', ...BANK }, 'e00b2689116375d219f3da09b552a6e431e025692c864bbc5947794f6b976381', '', null),
] }, null, 2)}\n`;

function world(t, { list, due = '2026-12-29' } = {}) {
  const temp = makeTemp();
  t.after(temp.cleanup);
  writeFiles(temp.dataDir, {
    'career/applications.md': `# Applications\n\n| # | Date | Company | Role | Score | Status | Notes |\n|---|---|---|---|---|---|---|\n| 12 | 2026-12-01 | Example Co | Baker | 4.0/5 | Interview | ${KEY} |\n`,
    'reminders.md': `# Reminders\n\n## Open\n\n| Due | What | Module | Source | Status | Note | Id | Repeat |\n|---|---|---|---|---|---|---|---|\n| ${due} | Call the bank | other | manual | open | | call-the-bank | |\n`,
  });
  for (const k of MODULE_KEYS) setModule(temp.dataDir, k, true);
  const path = join(temp.dataDir, 'ui-state', 'calendar.json');
  if (list) { mkdirSync(join(temp.dataDir, 'ui-state'), { recursive: true }); writeFileSync(path, list); }
  const events = () => calendarEvents({ dataDir: temp.dataDir, today: TODAY, now: () => NOW, zone: ZONE, scriptReads: {} });
  return {
    ...temp, path, events,
    text: () => readFileSync(path, 'utf8'),
    records: () => readList(temp.dataDir).events,
    keep: (ident, timing) => changeList(temp.dataDir, TODAY, (e) => keepTiming(e, ident, timing)),
    bank: () => events().reminder('call-the-bank'),
    interview: () => events().interview(12, onOf(KEY)),
  };
}
const state = (found) => stateOf(found.record, found.current, TODAY);
// The save press, as the wiring makes it.
const save = (w, found, more = {}) => {
  const event = { ...found.event, ...more };
  return saveEvent(w.dataDir, found.ident, {
    today: TODAY, now: new Date(NOW), date: event.date, time: event.time, round: found.current.round ?? '', place: found.current.place ?? '',
    minutes: event.minutes ?? null, private: false, alert: event.alert, build: (v) => makeIcs({ ...event, ...v }),
  });
};
const seqOf = (r) => Number(/SEQUENCE:(\d+)/.exec(r.text)[1]);
const triggers = (text) => [...text.matchAll(/TRIGGER:(\S+)/g)].map((m) => m[1]);

test('a list from part 1 says "added" and a new save writes the same bytes', (t) => {
  const w = world(t, { list: PART1 });
  for (const found of [w.interview(), w.bank()]) {
    assert.equal(state(found), 'added');
    assert.equal('alert' in found.event, false);
    assert.equal(seqOf(save(w, found)), 1);
  }
  assert.equal(w.text(), PART1);
});

test('the chosen alert is the only one in the file; without one, or without a time, the usual ones', () => {
  const event = { uid: 'u', seq: 1, stamp: '20261226T105400Z', zone: ZONE, now: NOW, private: false, kind: 'reminder', what: 'Call the bank', date: '2026-12-29', time: '15:00', minutes: 30 };
  assert.deepEqual(triggers(makeIcs(event)), ['-P1D', '-PT1H']);
  for (const [alert, trigger] of [[30, '-PT30M'], [0, 'PT0S'], [60, '-PT1H'], [90, '-PT90M'], [1440, '-P1D'], [10080, '-P7D']]) {
    assert.deepEqual(triggers(makeIcs({ ...event, alert })), [trigger]);
  }
  for (const alert of [null, -5, 1.5, 40321, '30']) assert.equal(makeIcs({ ...event, alert }), makeIcs(event));
  const day = { ...event, time: '' };
  assert.equal(makeIcs({ ...day, alert: 30 }), makeIcs(day));
  assert.match(makeIcs(event), /TRANSP:TRANSPARENT/);
  assert.match(makeIcs(event), /DTSTART:20261229T140000Z\r\nDTEND:20261229T143000Z/);
  assert.doesNotMatch(makeIcs({ ...event, kind: 'interview', company: 'Example Co' }), /TRANSP/);
});

test('a chosen alert that changes is a change: state and version', (t) => {
  const w = world(t, { list: PART1 });
  w.keep({ ...JOB, key: KEY }, { alert: 30 });
  let found = w.interview();
  assert.equal(found.current.alert, 30);
  assert.equal(state(found), 'changed');
  assert.equal(seqOf(save(w, found)), 2);
  assert.equal(state(w.interview()), 'added');
  assert.equal(seqOf(save(w, w.interview())), 2, 'a second press keeps the version');
  assert.equal(seqOf(save(w, w.interview(), { alert: 10 })), 3);
  // Back to the usual ones.
  assert.equal(seqOf(save(w, w.interview(), { alert: null })), 4);
  found = w.interview();
  assert.equal(state(found), 'added');
  assert.equal('alert' in found.record, false);
  assert.equal('alert' in found.record.saved, false);
});

test('an alert on a whole day changes neither the state nor the version', (t) => {
  const w = world(t, { list: PART1 });
  w.keep(BANK, { alert: 30 });
  assert.equal(state(w.bank()), 'added');
  assert.equal(seqOf(save(w, w.bank())), 1);
});

test('a reminder with a time: event, moved, 30 minutes, ended', (t) => {
  const w = world(t, { list: PART1 });
  w.keep(BANK, { time: '15:00' });
  const found = w.bank();
  assert.equal(found.answer, 'ok');
  assert.equal(found.current.time, '15:00');
  assert.equal(found.event.time, '15:00');
  assert.equal(found.event.minutes, 30);
  assert.equal(state(found), 'moved');
  save(w, found);
  assert.equal(state(w.bank()), 'added');

  const today = world(t, { due: TODAY });
  today.keep(BANK, { time: '11:00' }); // ended at 11:30, it is 11:54
  assert.equal(today.bank().answer, 'past');
  today.keep(BANK, { time: '11:30' });
  assert.equal(today.bank().answer, 'ok');
});

test('keepTiming: stays when not said, cleared when empty, bad values ignored, nothing to keep makes no record', (t) => {
  const w = world(t);
  w.keep(BANK, { time: '', alert: null });
  assert.deepEqual(w.records(), []);
  w.keep(BANK, { time: '15:00', alert: 0 });
  assert.equal(w.records()[0].saved, null);
  w.keep(BANK, { time: '25:00', alert: 50000 });
  w.keep(BANK, {});
  assert.deepEqual([w.records()[0].time, w.records()[0].alert], ['15:00', 0]);
  w.keep(BANK, { time: '' });
  assert.deepEqual(['time' in w.records()[0], w.records()[0].alert], [false, 0]);
  w.keep(BANK, { alert: null });
  assert.deepEqual(w.records(), []);
  w.keep({ ...JOB, key: KEY }, { time: '15:00', alert: 60 });
  assert.equal('time' in w.records()[0], false, 'only reminders keep a time');
});

test('a list with a wrong alert or time is broken', (t) => {
  for (const bad of [{ alert: -1 }, { alert: '30' }, { time: '3pm' }]) {
    const w = world(t, { list: JSON.stringify({ version: 1, events: [{ uid: 'u', ...BANK, place: '', saved: null, ...bad }] }) });
    assert.equal(readList(w.dataDir).state, 'broken', JSON.stringify(bad));
  }
});

test('a saved date that passed: the new record carries the time and alert over', (t) => {
  const w = world(t);
  w.keep(BANK, { time: '15:00', alert: 30 });
  save(w, w.bank());
  const old = w.records()[0];
  changeList(w.dataDir, TODAY, (e) => e.map((r) => ({ ...r, saved: { ...r.saved, date: '2026-12-20' } })));
  saveEvent(w.dataDir, BANK, { today: TODAY, now: new Date(NOW), date: '2026-12-29', time: '15:00', round: '', place: '', minutes: 30, private: false, build: () => 'x' });
  const fresh = recordFor(w.records(), BANK);
  assert.notEqual(fresh.uid, old.uid);
  assert.deepEqual([fresh.time, fresh.alert, fresh.saved.alert, fresh.saved.seq], ['15:00', 30, 30, 1]);
});

test('the time survives "I have deleted it" and the 90 day clean-up', (t) => {
  const w = world(t);
  w.keep(BANK, { time: '15:00' });
  save(w, w.bank());
  assert.equal(deletedByHand(w.records(), BANK, { booked: false })[0].saved, null);
  changeList(w.dataDir, '2027-12-01', (e) => [...e]);
  changeList(w.dataDir, '2027-12-01', (e) => keepTiming(e, { ...BANK, key: 'other' }, { time: '09:00' }));
  assert.deepEqual(w.records().map((r) => [r.key, r.time, r.saved]), [['call-the-bank', '15:00', null], ['other', '09:00', null]]);
});

test('records with only a time whose reminder is gone are dropped', () => {
  const r = (key, saved, kind = 'reminder') => ({ kind, key, saved });
  const events = [r('gone', null), r('here', null), r('saved', {}), r('x', null, 'interview')];
  assert.deepEqual(dropLooseReminders(events, ['here']).map((e) => e.key), ['here', 'saved', 'x']);
});

const pageOf = (found, event = found.event) => checkPage({ event, record: found.record, listState: 'ok', today: TODAY, from: 'job', backHref: '/x', addHref: '/y', action: '/z', csrf: 'c', seen: 's' }).body.__html;

test('the check page shows the "Remind me" list only when an alert was chosen and there is a time', (t) => {
  const w = world(t);
  assert.doesNotMatch(pageOf(w.interview()), /Remind me|name="alert"/);
  w.keep({ ...JOB, key: KEY }, { alert: 45 });
  const page = pageOf(w.interview());
  assert.match(page, /<dt>Reminds you<\/dt><dd><label>Remind me <select name="alert">/);
  assert.match(page, /<option value="45" selected>45 minutes before<\/option>/);
  assert.match(page, /<option value="">The usual ones<\/option>/);
  assert.match(pageOf(w.interview(), { ...w.interview().event, alert: null }), /<option value="" selected>The usual ones/);
  w.keep(BANK, { alert: 45 });
  assert.doesNotMatch(pageOf(w.bank()), /name="alert"/);
});

test('makeFile: the saved page address of the made file; null writes nothing', async (t) => {
  const w = world(t);
  w.keep(BANK, { time: '15:00', alert: 30 });
  const wiring = createCalendarWiring({ dataDir: w.dataDir, today: () => TODAY, now: () => NOW, modules: () => ({ reminders: true }) });
  const to = wiring.makeFile('/reminders/call-the-bank/calendar', w.bank());
  assert.match(to, /^\/reminders\/call-the-bank\/calendar\/saved\?f=[0-9a-f]{32}$/);
  assert.equal(w.records()[0].saved.alert, 30);
  const job = wiring.makeFile(`/career/applications/12/calendar?what=interview&on=${onOf(KEY)}`, w.interview());
  assert.match(job, /^\/career\/applications\/12\/calendar\/saved\?what=interview&on=[0-9a-f]{12}&f=[0-9a-f]{32}$/);
  const before = w.text();
  const found = w.bank();
  assert.equal(wiring.makeFile('/reminders/call-the-bank/calendar', found, { ...found.event, date: 'never' }), null);
  assert.equal(wiring.makeFile('/reminders/call-the-bank/calendar', { answer: 'missing' }), null);
  assert.equal(w.text(), before);
});

test('the posted "Remind me" choice: a new alert, a bad value, back to the usual ones', async (t) => {
  const w = world(t);
  w.keep(BANK, { time: '15:00', alert: 30 });
  const csrf = 'c'.repeat(64);
  const wiring = createCalendarWiring({ dataDir: w.dataDir, today: () => TODAY, now: () => NOW, modules: () => ({ reminders: true }) });
  const server = createServer((req, res) => {
    const life = { csrf, headers: {}, send: (status, type, text) => res.writeHead(status).end(text), page: (status, page) => res.writeHead(status).end(page.body.__html) };
    wiring.handle(req, res, req.url.split('?')[0], life);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const { port } = server.address();
  const call = (method, fields) => new Promise((ok, fail) => {
    const data = fields ? new URLSearchParams({ csrf, ...fields }).toString() : '';
    const headers = { Host: `localhost:${port}`, Origin: `http:${'//'}localhost:${port}`, Cookie: `lo_csrf=${csrf}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(data) };
    const req = request({ host: '127.0.0.1', port, path: '/reminders/call-the-bank/calendar', method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => ok({ status: res.statusCode, body }));
    });
    req.on('error', fail);
    req.end(data);
  });
  const press = async (alert) => {
    const seen = /name="seen" value="([0-9a-f]+)"/.exec((await call('GET')).body)[1];
    assert.equal((await call('POST', { seen, alert })).status, 303);
    return w.records()[0].alert;
  };
  assert.equal(await press('10080'), 10080);
  assert.equal(await press('soon'), 10080);
  assert.equal(await press(''), undefined);
});
