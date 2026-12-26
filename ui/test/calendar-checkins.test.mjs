// The "Add to calendar" link of check-in rows (Check-ins page) and of the job page's Check-ins section, in both looks.
// All data is made up, in temporary folders.
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';
import { onOf } from '../src/data/calendar-events.mjs';

const TODAY = '2026-12-26';
const LOOKS = ['classic', 'route'];
const tracker = (rows) => `# Applications Tracker\n\n| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|------|---------|------|-------|--------|-----|--------|-------|\n${rows.map(([num, date, status, company = 'Example Co']) => `| ${num} | ${date} | ${company} | Baker | 4.2/5 | ${status} | ❌ | | hello |`).join('\n')}\n`;
const entry = (num, date, urgency = 'waiting') => ({ num, company: `Company ${num}`, role: 'Baker', status: 'Applied', urgency, nextFollowupDate: date, daysUntilNext: null, daysSinceApplication: 5, followupCount: 0 });
const record = (num, saved, key = 'cycle 0') => ({ uid: `u-${num}-${key}`, kind: 'checkin', num, company: `Company ${num}`, key, place: '',
  saved: { on: '2026-12-24', seq: 1, stamp: '20261224T100000Z', print: 'p', time: '', round: '', place: '', minutes: null, private: false, ...saved } });

// Applied 7 days before the job page's next date: 21 December gives 28 December.
const rowsOf = (nums, status = 'Applied') => nums.map((n) => [n, '2026-12-21', status, `Company ${n}`]);

async function open(look, path, { rows, entries, events }) {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'career/data/applications.md': tracker(rows),
    'career/data/follow-ups.md': '# Follow-ups\n',
    ...(events ? { 'ui-state/calendar.json': JSON.stringify({ version: 1, events }) } : {}),
  });
  let asked = 0;
  const scriptReads = { followupCadence: async () => { asked += 1; return { ok: true, data: { followupsEnabled: true, entries } }; }, companyHistory: async () => ({ ok: false, message: 'none' }), clear() {} };
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir, today: TODAY, look, scriptReads });
  try {
    const res = await get(app.port, path);
    assert.equal(res.status, 200);
    return { body: res.body.replace(/[\uFDD0\uFDD1]/g, ''), asked };
  } finally { await app.close(); }
}

const textOf = (markup) => markup.replace(/<span class="visually-hidden">[\s\S]*?<\/span>/g, '').replace(/<(form|select)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1');
const rowOf = (body, look, num) => new RegExp(look === 'route' ? `<li class="ci-row" id="checkin-${num}">[\\s\\S]*?</li>` : `<tr id="checkin-${num}">[\\s\\S]*?</tr>`).exec(body)[0];
const href = (num, from = '&amp;from=list') => `/career/applications/${num}/calendar?what=checkin${from}`;
const section = (body) => /<h2>Check-ins<\/h2>[\s\S]*?All check-ins/.exec(body)?.[0] ?? /Follow-ups<\/summary>[\s\S]*?<\/details>/.exec(body)[0];

for (const look of LOOKS) {
  test(`${look}: rows can add, say added or moved, and overdue, today or undated have nothing`, async () => {
    const { body } = await open(look, '/career/follow-ups', {
      rows: rowsOf([1, 2, 3, 4, 5, 6]),
      entries: [entry(1, '2027-01-04'), entry(2, '2027-01-04'), entry(3, '2027-01-11'), entry(4, '2026-12-23', 'overdue'), entry(5, TODAY), entry(6, null, 'cold')],
      events: [record(2, { date: '2027-01-04' }), record(3, { date: '2027-01-04' })],
    });
    assert.ok(rowOf(body, look, 1).includes(`<p class="cal-line"><a class="rf-link" href="${href(1)}">Add to calendar<span class="visually-hidden">: check in with Company 1, 4 January 2027</span></a></p>`), rowOf(body, look, 1));
    assert.match(textOf(rowOf(body, look, 2)), /Added to a calendar file on 24 December\. Save it again/);
    assert.match(textOf(rowOf(body, look, 3)), /Calendar may have the old date Get the updated file/);
    assert.match(rowOf(body, look, 3), /class="tag tag-warning"/);
    for (const num of [4, 5, 6]) assert.doesNotMatch(rowOf(body, look, num), /calendar|cal-line/i, `row ${num}`);
  });

  // The job page's date is the script's now, so there is no second date that could differ from the calendar's.
  test(`${look}: the job page shows and links the script's date`, async () => {
    for (const [date, words] of [['2026-12-28', '28 December'], ['2026-12-30', '30 December']]) {
      const page = await open(look, '/career/applications/1', { rows: rowsOf([1]), entries: [entry(1, date)] });
      const s = section(page.body);
      assert.ok(s.includes(`<p class="cal-line"><a class="rf-link" href="${href(1, '')}">Add to calendar<span class="visually-hidden">: check in with Company 1, ${words}</span></a></p>`), s);
      assert.ok(textOf(s).includes(look === 'route' ? `Next check-in: ${words}.` : `Next follow-up: ${date} `), textOf(s));
    }
    const moved = await open(look, '/career/applications/1', { rows: rowsOf([1]), entries: [entry(1, '2026-12-28')], events: [record(1, { date: '2026-12-30' })] });
    assert.match(textOf(section(moved.body)), /Calendar may have the old date Get the updated file/);
    assert.doesNotMatch(moved.body, /may still have a/);
  });

  test(`${look}: a check-in that is not planned any more, with its button`, async () => {
    const word = look === 'classic' ? 'follow-up' : 'check-in';
    const words = `Your calendar may still have a ${word} on 4 January 2027. Delete it there by hand.`;
    const events = [record(1, { date: '2027-01-04' })];
    const stopped = await open(look, '/career/applications/1', { rows: rowsOf([1], 'Interview'), entries: [], events });
    assert.ok(textOf(section(stopped.body)).includes(words.split(' Delete')[0]), textOf(section(stopped.body)));
    assert.match(section(stopped.body), /action="\/career\/applications\/1\/calendar\/gone\?what=checkin&amp;on=[0-9a-f]{12}" class="row-form"><input type="hidden" name="csrf" value="[0-9a-f]+">[\s\S]*?>I have deleted it</);
    // a check-in was logged: the older cycle's date is not planned, and the new one can be added
    const logged = await open(look, '/career/applications/1', { rows: rowsOf([1]), entries: [entry(1, '2026-12-28')], events: [record(1, { date: '2027-01-04' }, 'cycle 3')] });
    assert.match(logged.body, /may still have a/);
    assert.match(logged.body, /calendar\?what=checkin">Add to calendar/);
    // passed: said no more
    const passed = await open(look, '/career/applications/1', { rows: rowsOf([1], 'Interview'), entries: [], events: [record(1, { date: '2026-12-20' })] });
    assert.doesNotMatch(passed.body, /may still have a/);
    assert.equal(passed.asked, 1, 'an interview job asks once, for its own date');
    const evaluated = await open(look, '/career/applications/1', { rows: rowsOf([1], 'Evaluated'), entries: [], events: [record(1, { date: '2026-12-20' })] });
    assert.equal(evaluated.asked, 0, 'the script is not run when there is nothing to say');
    // a job number used twice: words only
    const twice = await open(look, '/career/applications/1', { rows: [...rowsOf([1], 'Interview'), [1, '2026-12-21', 'Interview', 'Other Ltd']], entries: [], events });
    assert.match(twice.body, /may still have a/);
    assert.doesNotMatch(twice.body, /calendar\/gone/);
  });
}

test('"I have deleted it" forgets only the check-in the notice is about', async (t) => {
  const temp = makeTemp();
  writeFiles(temp.dataDir, {
    'career/data/applications.md': tracker(rowsOf([1])), 'career/data/follow-ups.md': '# Follow-ups\n',
    'ui-state/calendar.json': JSON.stringify({ version: 1, events: [record(1, { date: '2026-12-28' }), record(1, { date: '2027-01-04' }, 'cycle 3')] }),
  });
  const token = 'b'.repeat(64);
  const scriptReads = { followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: [entry(1, '2026-12-28')] } }), companyHistory: async () => ({ ok: false }), clear() {} };
  const app = await startApp({ dataDir: temp.dataDir, rootDir: temp.rootDir, today: TODAY, csrfToken: token, scriptReads });
  t.after(async () => { await app.close(); temp.cleanup(); });
  const body = (await get(app.port, '/career/applications/1')).body;
  const action = /action="([^"]*calendar\/gone[^"]*)"/.exec(body)[1].replaceAll('&amp;', '&');
  assert.equal(action, `/career/applications/1/calendar/gone?what=checkin&on=${onOf('cycle 3')}`);
  const data = `csrf=${token}`;
  const status = await new Promise((ok, fail) => {
    const req = request({ host: '127.0.0.1', port: app.port, path: action, method: 'POST', setHost: false, headers: {
      Host: `localhost:${app.port}`, Origin: `http://localhost:${app.port}`, 'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: `lo_csrf=${token}`, 'Content-Length': data.length } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode)); });
    req.on('error', fail); req.end(data);
  });
  assert.equal(status, 303);
  const left = JSON.parse(readFileSync(join(temp.dataDir, 'ui-state', 'calendar.json'), 'utf8')).events.map((e) => e.key);
  assert.deepEqual(left, ['cycle 0']);
});
