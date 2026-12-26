// The "Add to calendar" controls of a job page: the Interviews card, the "next days" list and the closed notice, in
// both looks. All data is made up, in temporary folders.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { onOf } from '../src/data/calendar-events.mjs';
import { interviewCard } from '../src/pages/career-application-interview.mjs';

const TODAY = '2026-12-26';
const LOOKS = ['classic', 'route'];
const tracker = (rows) => `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([num, status, notes, company = 'Example Co']) => `| ${num} | 2026-12-01 | ${company} | Baker | 4.2/5 | ${status} | ❌ | | ${notes} |`).join('\n')}\n`;
const note = (date, time, round) => `interview booked ${date}${time ? ` ${time}` : ''}${round ? ` (round: ${round})` : ''}`;
const record = (key, saved, more = {}) => ({ uid: `u-${key}`, kind: 'interview', num: 1, company: 'Example Co', key, place: saved?.place ?? '',
  saved: saved && { on: '2026-12-24', seq: 1, stamp: '20261224T100000Z', print: 'p', time: '14:00', round: '', place: '', minutes: 60, private: false, ...saved }, ...more });

async function page(look, { rows, events, list, files = {} }) {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': tracker(rows),
    ...(events || list ? { 'ui-state/calendar.json': list ?? JSON.stringify({ version: 1, events }) } : {}),
    ...files,
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, today: TODAY, look, claudeFind: { claudePath: join(t.dataDir, 'no-claude') } });
  try {
    const res = await get(app.port, '/career/applications/1');
    assert.equal(res.status, 200);
    return res.body.replace(/[\uFDD0\uFDD1]/g, '');
  } finally { await app.close(); }
}

const card = (body) => /<section class="card" id="interview-date">[\s\S]*?<\/section>/.exec(body)[0];
const textOf = (markup) => markup.replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, '').replace(/<(form|select)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1');
const lines = (body) => [...card(body).matchAll(/<div class="cal-line">([\s\S]*?)<\/div>\n<form|<div class="cal-line">([\s\S]*?)\n<form/g)].map((m) => m[1] ?? m[2]);
const hrefOf = (key) => `/career/applications/1/calendar?what=interview&amp;on=${onOf(key)}`;

// Pages are given no clock of their own, so this one asks the card itself.
test('today keeps the button until the interview has ended', () => {
  const t = makeTemp();
  const key = note(TODAY, '14:00');
  const row = { num: 1, company: 'Example Co', role: 'Baker', status: 'Interview', notes: key };
  writeFiles(t.dataDir, { 'career/data/applications.md': tracker([[1, 'Interview', key]]) });
  const at = (now) => interviewCard(row, { csrf: 'x', dataDir: t.dataDir, today: TODAY, now: () => Date.parse(now) }, [row]).__html;
  assert.ok(at('2026-12-26T13:30:00Z').includes(hrefOf(key))); // 14:30 in Berlin
  const ended = at('2026-12-26T14:00:00Z');
  assert.ok(!ended.includes(hrefOf(key)));
  assert.match(textOf(ended), /This date has passed\./);
});

for (const look of LOOKS) {
  test(`${look}: each date has its button; no time and past say so`, async () => {
    const timed = note('2026-12-29', '14:00', 'Second round');
    const open = note('2027-01-08', '', 'Final');
    const past = note('2026-12-21', '11:00', 'First round');
    const body = await page(look, { rows: [[1, 'Interview', `${timed}; ${open}; ${past}`]] });
    const c = card(body);
    assert.match(c, /<div class="list-row cal-item"><div class="cal-line"><p class="cal-when"><span class="private">/);
    assert.match(textOf(c), /29 December, 14:00 · Second round/);
    assert.match(textOf(c), /8 January 2027, no time yet · Final/);
    assert.ok(c.includes(`<a class="btn btn-secondary btn-sm" href="${hrefOf(timed)}">Add to calendar<span class="visually-hidden">: Example Co interview, 29 December</span></a>`), 'button');
    assert.ok(c.includes(`href="${hrefOf(open)}"`));
    assert.equal(textOf(c).split('No time yet. Add it below first, or add a whole day.').length, 2);
    assert.equal(textOf(c).split('This date has passed.').length, 2);
    assert.ok(!c.includes(hrefOf(past)), 'no button for a past date');
    assert.equal(lines(body).length, 3);
    // the forms are as before
    assert.match(c, /action="\/career\/do\/interview-date"[\s\S]*name="old" value="interview booked 2026-12-21 11:00 \(round: First round\)"[\s\S]*action="\/career\/do\/interview-remove"/);
  });

  test(`${look}: added, moved and changed`, async () => {
    const same = note('2026-12-29', '14:00');
    const moved = note('2026-12-30', '16:00');
    const changed = note('2027-01-04', '10:30', 'Visit');
    const c = card(await page(look, {
      rows: [[1, 'Interview', `${same}; ${moved}; ${changed}`]],
      events: [record(same, { date: '2026-12-29' }), record(moved, { date: '2026-12-29' }),
        record(changed, { date: '2027-01-04', time: '10:30', round: 'Visit' }, { place: 'https://meet.example.com/abc' })],
    }));
    const t = textOf(c);
    assert.match(t, /Added to a calendar file on 24 December\./);
    assert.match(c, />Save it again<span class="visually-hidden">: Example Co interview, 29 December</);
    assert.match(c, /Your calendar may still have the old time: <span class="private">29 December, 14:00<\/span>\./);
    assert.match(t, /The details changed after you saved the file\./);
    assert.equal(t.split('Get the updated file').length, 3);
    assert.ok(!t.includes('Add to calendar'));
    assert.match(c, /name="where" maxlength="300" value="https:\/\/meet\.example\.com\/abc"/);
  });

  test(`${look}: a removed interview, with its button; a passed one is not named`, async () => {
    const key = note('2026-12-29', '14:00', 'Second round');
    const body = await page(look, {
      rows: [[1, 'Interview', 'hello']],
      events: [record(key, { date: '2026-12-29', round: 'Second round' }), record(note('2026-12-20', '9:00'), { date: '2026-12-20' })],
    });
    const c = card(body);
    assert.match(c, /removed: <span class="private">29 December, 14:00, Second round<\/span>\. Delete it there by hand\./);
    assert.equal(c.split('an interview you removed').length, 2);
    assert.ok(c.includes(`<form method="post" action="/career/applications/1/calendar/gone?what=interview&amp;on=${onOf(key)}" class="row-form">`));
    assert.match(c, /calendar\/gone[^>]*><input type="hidden" name="csrf" value="[0-9a-f]+">[\s\S]*?>I have deleted it</);
  });

  test(`${look}: an older note is not called removed while older notes are not read`, async () => {
    const events = [record('old 2026-12-30 09:00', { date: '2026-12-30', time: '09:00' })];
    assert.doesNotMatch(await page(look, { rows: [[1, 'Applied', 'hello']], events }), /you removed/);
    assert.match(await page(look, { rows: [[1, 'Interview', 'hello']], events }), /you removed/);
  });

  test(`${look}: an older note gets its button in the next days list`, async () => {
    const booked = note('2026-12-29', '14:00');
    const rows = [[1, 'Interview', `${booked}; phone call 2026-12-31 9:00`]];
    const body = await page(look, { rows });
    const fold = /Interviews in the next 14 days[\s\S]*?<\/details>/.exec(body)[0];
    assert.equal(fold.split('class="btn btn-secondary btn-sm"').length, 2, 'one button: the booked date has its own on the card');
    assert.ok(fold.includes(`href="${hrefOf('old 2026-12-31 09:00')}"`));
    assert.match(fold, /class="cal-line"/);
    assert.match(fold, /: Example Co interview, 31 December</);
    const plain = await page(look, { rows: [[1, 'Interview', booked]] });
    assert.doesNotMatch(/Interviews in the next 14 days[\s\S]*?<\/details>/.exec(plain)[0], /cal-line|Calendar/);
  });

  test(`${look}: a closed job says what a calendar may still have`, async () => {
    const checkin = record('cycle 0', { date: '2027-01-11', time: '' }, { kind: 'checkin' });
    const interview = record(note('2026-12-29', '14:00'), { date: '2026-12-29' });
    const rows = [[1, 'Rejected', note('2026-12-29', '14:00')]];
    const body = await page(look, { rows, events: [checkin, interview] });
    const word = look === 'classic' ? 'follow-up' : 'check-in';
    assert.ok(textOf(body).includes(`This job is closed. Your calendar may still have: interview, 29 December, 14:00; ${word}, 11 January 2027. Delete them there by hand.`), textOf(body).slice(textOf(body).indexOf('This job is closed'), textOf(body).indexOf('This job is closed') + 200));
    assert.match(body, /, <span class="private">29 December, 14:00<\/span>; /);
    assert.match(body, /action="\/career\/applications\/1\/calendar\/gone" class="row-form"[\s\S]*?>I have deleted them</);
    assert.ok(!card(body).includes('calendar?what=') && !card(body).includes('you removed'));
    const one = await page(look, { rows, events: [interview] });
    assert.match(textOf(one), /Delete it there by hand\./);
    assert.match(one, />I have deleted it</);
    assert.doesNotMatch(await page(look, { rows, events: [record('cycle 0', { date: '2026-12-01' }, { kind: 'checkin' })] }), /This job is closed/);
    // another company under the same number is never shown
    assert.doesNotMatch(await page(look, { rows, events: [{ ...interview, company: 'Other Ltd' }] }), /This job is closed/);
  });

  test(`${look}: two jobs with one number get no button`, async () => {
    const key = note('2026-12-29', '14:00');
    const body = await page(look, { rows: [[1, 'Interview', key], [1, 'Interview', 'hello', 'Other Ltd']], events: [record('gone', { date: '2026-12-29' })] });
    assert.doesNotMatch(body, /calendar\?what=|calendar\/gone/);
    assert.match(textOf(card(body)), /29 December, 14:00/);
  });

  test(`${look}: a broken list leaves the buttons`, async () => {
    const key = note('2026-12-29', '14:00');
    const body = await page(look, { rows: [[1, 'Interview', key]], list: 'not json' });
    assert.ok(card(body).includes(hrefOf(key)));
  });
}
