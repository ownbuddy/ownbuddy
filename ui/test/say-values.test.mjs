// What the app works out itself from a spoken sentence: links, days, "at 3", alerts. Fixed clock and zone, made-up data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { takeLinks, putLinks, resolveDay, resolveTime, resolveWhen, parseAlert, alertLabel, alertOptions, atOf, ALERT_CHOICES } from '../src/data/say-values.mjs';
import { momentOf } from '../src/data/calendar-time.mjs';

const ZONE = 'Europe/Berlin';
// Saturday 26 December 2026, 14:05
const AT = { date: '2026-12-26', time: '14:05' };
const day = (d, at = AT) => resolveDay(d, at);
const on = (date) => ({ date, time: '10:00' });
const when = (v, at = AT, kind = 'interview') => resolveWhen(v, at, kind);
const labels = (r) => r.ask.choices.map((c) => c.label);
const dates = (r) => r.ask.choices.map((c) => c.date);

test('the moment of sending as local date and time', () => {
  assert.deepEqual(atOf(Date.UTC(2026, 11, 31, 23, 30), ZONE), { date: '2027-01-01', time: '00:30' });
  assert.deepEqual(atOf(Date.UTC(2027, 6, 1, 12, 5), ZONE), { date: '2027-07-01', time: '14:05' });
});

test('relative days', () => {
  assert.equal(day('+0d').date, '2026-12-26');
  assert.equal(day('+1d').date, '2026-12-27');
  assert.equal(day('+2d').date, '2026-12-28');
  assert.equal(day('+2w').date, '2027-01-09');
  assert.equal(day('+1w', on('2027-02-22')).date, '2027-03-01');
  assert.equal(day('+1d', on('2027-04-30')).date, '2027-05-01');
});

test('weekdays: the first one after today, and "next" is the one of the next week', () => {
  assert.equal(day('tue').date, '2026-12-29');
  assert.equal(day('sat').date, '2027-01-02'); // said on a Saturday
  assert.equal(day('sun').date, '2026-12-27');
  assert.equal(day('next fri').date, '2027-01-01');
  assert.equal(day('next sun').date, '2027-01-03'); // not tomorrow: weeks run Monday to Sunday
  const monday = on('2026-12-28');
  assert.equal(day('fri', monday).date, '2027-01-01');
  assert.equal(day('next fri', monday).date, '2027-01-08');
  assert.equal(day('mon', monday).date, '2027-01-04');
  assert.equal(day('next mon', on('2027-01-03')).date, '2027-01-04'); // said on a Sunday
});

test('a weekday in some weeks: the coming one, today included, and the weeks', () => {
  assert.equal(day('mon +2w', on('2027-01-02')).date, '2027-01-18'); // a Saturday: Monday the 4th and two weeks
  assert.equal(day('fri +1w', on('2027-01-04')).date, '2027-01-15');
  assert.equal(day('mon +2w', on('2027-01-04')).date, '2027-01-18'); // said on a Monday
  assert.deepEqual(day('mon +2d'), { why: 'none' });
});

test('"in two hours" is a day and a time, counted from sending, also over midnight', () => {
  assert.deepEqual(when({ day: '+2h' }), { date: '2026-12-26', time: '16:05', taken: null, midnight: null });
  assert.equal(when({ day: '+30m', hour: 9 }).time, '14:35'); // an hour beside it is not used
  const late = when({ day: '+3h' }, { date: '2026-12-31', time: '22:30' }, 'reminder');
  assert.deepEqual([late.date, late.time], ['2027-01-01', '01:30']);
});

test('a day with a year, and without', () => {
  assert.equal(day('2026-12-29').date, '2026-12-29');
  assert.equal(day('12-29').date, '2026-12-29');
  assert.equal(day('01-03').date, '2027-01-03'); // passed by more than half a year
  assert.deepEqual(day('12-23'), { why: 'passed', date: '2026-12-23' });
  assert.deepEqual(day('2026-12-23'), { why: 'passed', date: '2026-12-23' });
  assert.equal(day('12-31', on('2027-01-01')).date, '2027-12-31');
});

test('leap day and days that do not exist', () => {
  assert.equal(day('02-29', on('2028-01-10')).date, '2028-02-29');
  assert.equal(day('2028-02-29').date, '2028-02-29');
  assert.equal(day('+1d', on('2028-02-28')).date, '2028-02-29');
  assert.deepEqual(day('02-29'), { why: 'missing', month: 2, day: 29, year: 2027 });
  assert.deepEqual(day('02-30'), { why: 'missing', month: 2, day: 30, year: 2027 });
  assert.deepEqual(day('2027-04-31'), { why: 'missing', month: 4, day: 31, year: 2027 });
});

test('what is not a day counts as no day', () => {
  for (const d of ['', undefined, null, 5, ['tue'], 'someday', '13-01', '00-10', '+9999d', 'next', 'tuesday week', 'constructor']) {
    assert.deepEqual(day(d), { why: 'none' }, String(d));
  }
});

test('no day: asks with likely answers and keeps the time', () => {
  const r = when({ day: '', hour: 3 });
  assert.equal(r.ask.question, 'Which day is the interview?');
  assert.deepEqual(labels(r), ['Tomorrow', 'Next Monday', 'In one week']);
  assert.deepEqual(dates(r), ['2026-12-27', '2026-12-28', '2027-01-02']);
  assert.equal(r.time, '15:00');
  assert.equal(when({}, AT, 'reminder').ask.question, 'Which day?');
});

test('a passed day asks with three answers', () => {
  const r = when({ day: '12-23', hour: 3 });
  assert.equal(r.ask.question, '23 December 2026 has passed. Which day did you mean?');
  assert.deepEqual(labels(r), ['23 December 2027', 'Next Wednesday, 30 December', 'Tomorrow']);
  assert.deepEqual(dates(r), ['2027-12-23', '2026-12-30', '2026-12-27']);
  assert.equal(r.date, '');
  // 29 February has no "same day next year": the last day of that month stands in
  assert.equal(when({ day: '2028-02-29' }, on('2028-03-05')).ask.choices[0].date, '2029-02-28');
});

test('a day that does not exist asks for the last day or the first of the next month', () => {
  const r = when({ day: '02-30' });
  assert.equal(r.ask.question, 'There is no 30 February. Which day did you mean?');
  assert.deepEqual(labels(r), ['28 February 2027', '1 March 2027']);
  assert.deepEqual(dates(r), ['2027-02-28', '2027-03-01']);
});

test('a time that has passed today', () => {
  const r = when({ day: '+0d', hour: 9 });
  assert.equal(r.ask.question, '09:00 today has passed. When is it?');
  assert.deepEqual(r.ask.choices, [{ label: 'Tomorrow at 09:00', date: '2026-12-27', time: '09:00' }]);
  assert.equal(when({ day: '+0d', hour: 14, minute: 5 }).ask.question, '14:05 today has passed. When is it?');
  assert.equal(when({ day: '+0d', hour: 3 }).time, '15:00');
  assert.equal(when({ day: '+0d', hour: 3 }).ask, undefined);
  assert.equal(when({ day: '+0d' }).date, '2026-12-26'); // no time: today is fine
});

test('morning or afternoon', () => {
  const take = (hour, half = '') => resolveTime({ hour, half });
  for (let h = 1; h <= 6; h++) assert.equal(take(h).time, `${h + 12}:00`);
  for (let h = 7; h <= 11; h++) assert.equal(take(h).time, `${String(h).padStart(2, '0')}:00`);
  assert.equal(take(12).time, '12:00');
  assert.deepEqual(take(3).taken, { said: 3, part: 'afternoon', other: '03:00' });
  assert.deepEqual(take(9).taken, { said: 9, part: 'morning', other: '21:00' });
  assert.deepEqual(take(12).taken, { said: 12, part: 'noon', other: '00:00' });
  assert.deepEqual([take(3, 'am').time, take(3, 'pm').time, take(9, 'pm').time], ['03:00', '15:00', '21:00']);
  assert.deepEqual([take(12, 'am').time, take(12, 'pm').time, take(15, 'pm').time], ['00:00', '12:00', '15:00']);
  assert.equal(take(3, 'am').taken, null);
  assert.equal(take(15).taken, null);
  assert.equal(take(0).time, '00:00');
  assert.equal(resolveTime({ hour: 3, minute: 30 }).time, '15:30');
});

test('an hour or minute that makes no sense gives no time', () => {
  for (const v of [{}, { hour: 24 }, { hour: -1 }, { hour: 3.5 }, { hour: '3' }, { hour: null }, { hour: 3, minute: 60 }, { hour: 3, minute: 'x' }]) {
    assert.deepEqual(resolveTime(v), { time: '', taken: null }, JSON.stringify(v));
  }
  assert.equal(resolveTime({ hour: 3, minute: null }).time, '15:00');
});

test('just after midnight the relative word is explained', () => {
  const at = { date: '2026-12-31', time: '00:20' };
  assert.deepEqual(when({ day: '+1d', hour: 3 }, at).midnight, { word: 'Tomorrow', date: '2027-01-01', from: '2026-12-31' });
  assert.equal(when({ day: '+0d' }, at).midnight.word, 'Today');
  assert.equal(when({ day: '+2d' }, at).midnight.word, 'The day after tomorrow');
  assert.equal(when({ day: '+3d' }, at).midnight, null);
  assert.equal(when({ day: 'fri' }, at).midnight, null);
  assert.equal(when({ day: '+1d' }, { date: '2026-12-31', time: '04:00' }).midnight, null);
  assert.equal(when({ day: '+1d' }).midnight, null);
});

test('both clock changes: days are counted as days, and the hour stays as said', () => {
  for (const [from, date, hour, kind] of [['2027-03-27', '2027-03-28', 2, 'skipped'], ['2027-10-30', '2027-10-31', 2, 'twice']]) {
    const at = atOf(momentOf(from, '23:30', ZONE).ms, ZONE);
    assert.equal(at.date, from);
    const r = when({ day: '+1d', hour, minute: 30, half: 'am' }, at);
    assert.deepEqual([r.date, r.time], [date, '02:30']);
    assert.equal(momentOf(r.date, r.time, ZONE).kind, kind);
    assert.equal(when({ day: '+1w' }, at).date, from === '2027-03-27' ? '2027-04-03' : '2027-11-06');
  }
});

test('every alert form', () => {
  for (const [v, min] of [[0, 0], [45, 45], ['0', 0], ['10m', 10], ['30m', 30], ['1h', 60], ['2h', 120], ['1d', 1440], ['1w', 10080], ['4w', 40320], ['-15m', 15], [' 2H ', 120], [40320, 40320]]) {
    assert.equal(parseAlert(v), min, String(v));
  }
  for (const v of [undefined, null, '', 'soon', -5, 1.5, 40321, '5w', '1y', '1', '999999999999h', [10], {}, true, NaN]) {
    assert.equal(parseAlert(v), null, String(v));
  }
});

test('alert words and the list to choose from', () => {
  assert.deepEqual(ALERT_CHOICES.map(alertLabel), ['At the time', '10 minutes before', '30 minutes before', '1 hour before', '2 hours before', '1 day before', '1 week before']);
  assert.deepEqual([1, 45, 90, 180, 2880, 20160].map(alertLabel), ['1 minute before', '45 minutes before', '90 minutes before', '3 hours before', '2 days before', '2 weeks before']);
  assert.deepEqual(alertOptions(60), [...ALERT_CHOICES]);
  assert.deepEqual(alertOptions(null), [...ALERT_CHOICES]);
  assert.deepEqual(alertOptions(45), [0, 10, 30, 45, 60, 120, 1440, 10080]);
});

test('links come out and go back exactly', () => {
  const text = 'interview on Tuesday, https://meet.example.com/a?pwd=placeholder. Also (www.example.org/x) and zoom.example.us/j/123, ok\n  "HTTP://Example.com/(a)" end';
  const { text: safe, links } = takeLinks(text);
  assert.deepEqual(links, ['https://meet.example.com/a?pwd=placeholder', 'www.example.org/x', 'zoom.example.us/j/123', 'HTTP://Example.com/(a)']);
  assert.equal(safe, 'interview on Tuesday, [link 1]. Also ([link 2]) and [link 3], ok\n  "[link 4]" end');
  assert.equal(putLinks(safe, links), text);
});

test('other link forms leave nothing behind', () => {
  for (const s of ['link:https://example.com/j/placeholder', 'seehttps://example.com/placeholder', 'zoommtg://example.com/join?pwd=placeholder', 'WWW.example.com', 'bücher.example/x?pwd=placeholder', 'example.com?pwd=placeholder', 'example.com:8080/placeholder', '<https://example.com/placeholder>', 'a,https://example.com/placeholder']) {
    const out = takeLinks(`join ${s} please`);
    assert.equal(out.links.length, 1, s);
    assert.ok(!/example|placeholder/.test(out.text), `${s} -> ${out.text}`);
    assert.equal(putLinks(out.text, out.links), `join ${s} please`);
  }
});

test('ordinary words are not links', () => {
  const s = 'Tuesday at 3.30, e.g. on Zoom. Version 2.0/3 and/or Example Co... at 10:00: yes.Then www. http://';
  assert.deepEqual(takeLinks(s), { text: s, links: [] });
});

test('links of a typed answer are numbered on, and a typed placeholder is only words', () => {
  const first = takeLinks('see https://a.example/1');
  const second = takeLinks('and https://b.example/2', first.links);
  assert.equal(second.text, 'and [link 2]');
  assert.deepEqual(second.links, ['https://a.example/1', 'https://b.example/2']);
  assert.deepEqual(first.links, ['https://a.example/1']);
  assert.deepEqual(takeLinks('put [link 1] here https://a.example/1'), { text: 'put (link 1) here [link 1]', links: ['https://a.example/1'] });
});

test('putting back into what the reminder is about', () => {
  const links = ['https://a.example/1', 'https://b.example/$&'];
  assert.equal(putLinks('read [link 2] today', links, { append: true }), 'read https://b.example/$& today https://a.example/1');
  assert.equal(putLinks('read the page', ['https://a.example/1'], { append: true }), 'read the page https://a.example/1');
  assert.equal(putLinks('keep [link 7]', links), 'keep [link 7]');
});

test('very long and odd input stays fast', () => {
  const start = performance.now();
  for (const s of ['.'.repeat(200000) + 'a', 'a.'.repeat(100000), 'a'.repeat(200000) + '://', 'a.b/' + ')'.repeat(200000), '('.repeat(200000), '[link '.repeat(30000), 'www.'.repeat(50000), ' '.repeat(100000), '\u0000\ud800 x://y ' + '-'.repeat(100000) + '.com/']) {
    const r = takeLinks(s);
    assert.ok(typeof r.text === 'string');
    putLinks(r.text, r.links, { append: true });
    day(s); parseAlert(s);
  }
  assert.ok(performance.now() - start < 2000);
});

test('hidden and unusual addresses leave nothing behind', () => {
  const zw = '\u200b';
  const forms = [`zoom.us${zw}/j/secretpart`, `zoom${zw}.us/j/secretpart`, 'zoom.us\ufeff/j/secretpart', 'zoom.us\u00ad/j/secretpart', '...zoom.us/j/secretpart',
    '192.168.1.20/j/secretpart', '10.0.0.1:8080?secretpart', 'localhost/j/secretpart', 'localhost:3000#secretpart', '[fe80::1]/secretpart',
    'msteams:/l/meetup-join/secretpart', 'MSTEAMS:secretpart', 'skype:secretpart?call', 'Webex:secretpart', 'zoommtg:secretpart', 'https:\\\\zoom.us\\j\\secretpart', 'zoom.us\\j\\secretpart', 'zoom.us./j/secretpart',
    'user:secretpart@meet.example.com/x', 'secretpart:x@192.168.0.1/x', 'zoom.us/j?next=https://secretpart.example/', '.zoom.us:443/secretpart'];
  for (const f of forms) {
    const out = takeLinks(`join ${f} now`);
    assert.equal(out.links.length, 1, JSON.stringify(f));
    assert.equal(out.text, 'join [link 1] now', JSON.stringify(f));
  }
  const s = 'skype: call Sam, webex: no. On 12/29 take 1/2 and/or 2.0/3, a.m./p.m. e.g./i.e. etc./or Tuesday/Wednesday, mail sam@example.com, 24/7 \ud83d\udc68\u200d\ud83d\udc69 ok';
  assert.deepEqual(takeLinks(s), { text: s, links: [] });
});

test('64 KB of awkward input stays fast', () => {
  const start = performance.now();
  const n = 65536;
  for (const part of ['a.', '.', 'a.bb/', 'a/', '/', '\\', '1.', '[', '[::', 'localhost', ':', '@', 'msteams', '\u200b', 'a.\u200b', 'www.', 'x://', 'ab.cd']) {
    for (const tail of ['', '/', '.com/']) takeLinks(part.repeat(Math.ceil(n / part.length)) + tail);
  }
  assert.ok(performance.now() - start < 2000, String(performance.now() - start));
});
