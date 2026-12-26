// Fix round 3: interviews at one company, too-big career files, pins, the application page, plurals, status 500.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTemp, writeFiles, startApp, get, TODAY } from './helpers.mjs';
import { addDays } from '../src/dates.mjs';
import { upcomingInterviews } from '../src/data/interviews.mjs';
import { readTracker } from '../src/data/tracker.mjs';
import { readReminders } from '../src/data/reminders.mjs';
import { plural } from '../src/text.mjs';

const plain = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const BIG = 'x'.repeat(5 * 1024 * 1024 + 10);
const HEAD = '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |\n|---|---|---|---|---|---|---|---|---|\n';
const DAY = addDays(TODAY, 3);

// A made-up answer of the follow-up script. dates: { jobNumber: [date, picked date or null] }.
const scriptSays = (dates = {}) => ({ clear() {}, companyHistory: async () => ({ ok: false }), keywordMatch: async () => ({ ok: false }),
  followupCadence: async () => ({ ok: true, data: { followupsEnabled: true, entries: Object.entries(dates).map(([num, [date, picked]]) => ({
    num: Number(num), company: 'Acme Example', role: 'Dev', status: 'Applied', urgency: 'waiting', nextFollowupDate: date, nextOverride: picked,
    daysSinceApplication: 5, followupCount: 0 })) } }) });

async function withApp(files, fn, opts = {}) {
  const app = await startApp(opts);
  try {
    writeFiles(app.temp.dataDir, files);
    return await fn(app, app.temp.dataDir);
  } finally { await app.close(); }
}

test('plural helper', () => {
  assert.equal(plural(1, 'day'), '1 day');
  assert.equal(plural(0, 'day'), '0 days');
  assert.equal(plural(2, 'row has', 'rows have'), '2 rows have');
});

// Interviews: two applications at one company on one day

const TWO = HEAD
  + `| 1 | 2026-12-01 | Same Co | Dev | 4/5 | Interview | | | interview booked ${DAY} 10:00 |\n`
  + `| 2 | 2026-12-02 | Same Co | Lead | 4/5 | Interview | | | interview booked ${DAY} 14:00 |\n`;

test('interviews: two applications at one company on one day, different times, both stay', async () => {
  await withApp({ 'career/data/applications.md': TWO }, async (app, dir) => {
    const list = upcomingInterviews(dir, readTracker(dir), TODAY);
    assert.deepEqual(list.map((i) => [i.num, i.time]), [[1, '10:00'], [2, '14:00']]);
    const dash = plain((await get(app.port, '/career')).body);
    assert.match(dash, /Same Co Dev 10:00/);
    assert.match(dash, /Same Co Lead 14:00/);
    const one = (await get(app.port, '/career/applications/1')).body;
    assert.match(one, /10:00/);
    assert.doesNotMatch(one, /14:00/);
    const two = (await get(app.port, '/career/applications/2')).body;
    assert.match(two, /14:00/);
    assert.doesNotMatch(two, /10:00/);
  });
});

test('interviews: numbers that do not conflict still merge', async () => {
  const rows = HEAD + `| 1 | 2026-12-01 | Same Co | Dev | 4/5 | Interview | | | interview booked ${DAY} |\n`;
  const active = `| Company | Role | Date/Time | Round |\n|---|---|---|---|\n| Same Co | Dev | ${DAY} 9:30 | Phone |\n| same co | Dev | ${DAY} | Phone |\n`;
  await withApp({ 'career/data/applications.md': rows, 'career/data/active-interviews.md': active }, async (app, dir) => {
    const list = upcomingInterviews(dir, readTracker(dir), TODAY);
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].num, list[0].time], [1, '09:30']);
  });
  // both numbers empty: merged
  await withApp({ 'career/data/active-interviews.md': active }, async (app, dir) => {
    assert.equal(upcomingInterviews(dir, [], TODAY).length, 1);
  });
});

// Too-big career files

const TRACK1 = HEAD + '| 1 | 2026-12-01 | Acme Example | Dev | 4/5 | Applied | | | |\n';

test('a follow-ups.md over 5 MB: the dashboard shows the note and still draws the rest', async () => {
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': BIG }, async (app) => {
    const r = await get(app.port, '/career');
    assert.equal(r.status, 200);
    const t = plain(r.body);
    assert.match(t, /too big to show \(over 5 MB\)[^<]*follow-ups\.md/);
    assert.match(t, /Pipeline by status/);
    assert.match(t, /Acme Example/);
    assert.match(t, /Unknown Follow-ups due/);
    assert.doesNotMatch(t, /No follow-ups due/);
  });
});

test('an active-interviews.md over 5 MB: the dashboard shows the note in the interviews part only', async () => {
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/active-interviews.md': BIG }, async (app) => {
    const r = await get(app.port, '/career');
    assert.equal(r.status, 200);
    const t = plain(r.body);
    assert.match(t, /Upcoming interviews This file is too big to show \(over 5 MB\)[^<]*active-interviews\.md/);
    assert.match(t, /Follow-ups due/);
    assert.match(t, /Pipeline by status/);
  });
});

test('the application page with a too-big follow-ups.md or active-interviews.md still shows the details', async () => {
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': BIG, 'career/data/active-interviews.md': BIG }, async (app) => {
    const r = await get(app.port, '/career/applications/1');
    assert.equal(r.status, 200);
    const t = plain(r.body);
    assert.match(t, /Acme Example/);
    assert.match(t, /Follow-ups This file is too big[^.]*follow-ups\.md/);
    assert.match(t, /Interviews in the next 14 days This file is too big[^.]*active-interviews\.md/);
    assert.match(t, /Report No report linked/);
  });
});

// Reports window

test('the dashboard does not open a too-big report that is outside the activity window', async () => {
  await withApp({
    'career/data/applications.md': TRACK1,
    'career/reports/009-old-2026-01-01.md': `# Old\n${BIG}`,
  }, async (app) => {
    const t = plain((await get(app.port, '/career')).body);
    assert.doesNotMatch(t, /too big/);
  });
});

// Pins

test('pins: impossible set dates are skipped and counted in the dashboard warnings', async () => {
  const fu = '- next #1 2026-12-20 (set 2026-02-30)\n- next #1 2026-12-21 (set 2026-13-01)\n- next #1 2026-12-22 (set 2026-12-05)\n';
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': fu }, async (app) => {
    const t = plain((await get(app.port, '/career')).body);
    assert.match(t, /2 pin lines have an impossible set date and were skipped\./);
    const a = plain((await get(app.port, '/career/applications/1')).body);
    assert.match(a, /Next follow-up: 2026-12-22 \(pinned date\)/); // the valid line is still read
  }, { scriptReads: scriptSays({ 1: ['2026-12-22', '2026-12-22'] }) });
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': '- next #1 2026-12-20 (set 2026-02-30)\n' }, async (app) => {
    const t = plain((await get(app.port, '/career')).body);
    assert.match(t, /1 pin line has an impossible set date and was skipped\./);
  });
});

test('pins: the last pin line wins, and a pin with no set date uses its own date', async () => {
  const fu = '| appNum | date | channel | contact | notes |\n|---|---|---|---|---|\n| 1 | 2026-12-10 | email | a@example.com | n |\n\n'
    + '- next #1 2026-12-30 (set 2026-12-09)\n- next #1 2026-12-08\n';
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': fu }, async (app) => {
    const t = plain((await get(app.port, '/career/applications/1')).body);
    // the last line (2026-12-08, set 2026-12-08) was used up by the log row of 2026-12-10, so the rule applies
    assert.match(t, /Next follow-up: 2026-12-17 \(by the rule\)/);
    assert.match(t, /Pinned date: 2026-12-08 \(not used: a follow-up was logged after its set date\)/);
  }, { scriptReads: scriptSays({ 1: ['2026-12-17', null] }) });
});

// Application page

test('application page: a cleared application does not show the pin as in force', async () => {
  const fu = '- next #1 2026-12-20 (set 2026-12-02)\n- cleared #1 2026-12-05\n';
  await withApp({ 'career/data/applications.md': TRACK1, 'career/data/follow-ups.md': fu }, async (app) => {
    const t = plain((await get(app.port, '/career/applications/1')).body);
    assert.match(t, /Pinned date: 2026-12-20 \(not used: the application was cleared and nothing has been logged since\)/);
    assert.doesNotMatch(t, /Next follow-up: 2026-12-20/);
  }, { scriptReads: scriptSays() });
});

test('application page: a pin on a status that is not active is not in force', async () => {
  const rows = HEAD + '| 1 | 2026-12-01 | Acme Example | Dev | 4/5 | Rejected | | | |\n';
  await withApp({ 'career/data/applications.md': rows, 'career/data/follow-ups.md': '- next #1 2026-12-20 (set 2026-12-02)\n' }, async (app) => {
    const t = plain((await get(app.port, '/career/applications/1')).body);
    assert.match(t, /Pinned date: 2026-12-20 \(not used: the status is not active\)/);
    assert.match(t, /No follow-up is planned for this status\./);
  });
});

test('application page: an Applied row with no valid date and no log says so', async () => {
  const rows = HEAD + '| 1 | not a date | Acme Example | Dev | 4/5 | Applied | | | |\n';
  await withApp({ 'career/data/applications.md': rows, 'career/data/follow-ups.md': '# Follow-ups\n' }, async (app) => {
    const t = plain((await get(app.port, '/career/applications/1')).body);
    assert.match(t, /No follow-up date: the tracker row has no valid date\./);
    assert.doesNotMatch(t, /No follow-up is planned for this status/);
  }, { scriptReads: scriptSays() });
});

// Plurals

test('plurals: Due in 1 day, Of 1 application, 1 of 1 application', async () => {
  const LHEAD = '| Received | Sender | Subject | Ref no. | Action | Deadline | Status | File |\n|---|---|---|---|---|---|---|---|\n';
  const reg = (d) => `${LHEAD}| 2026-12-01 | S | s | 1 | x | ${d} | open | f |\n`;
  await withApp({ 'letters/register.md': reg(addDays(TODAY, 1)) }, async (app) => {
    const t = plain((await get(app.port, '/letters')).body);
    assert.match(t, /Due in 1 day(?!s)/);
  });
  await withApp({ 'letters/register.md': reg(addDays(TODAY, 2)) }, async (app) => {
    assert.match(plain((await get(app.port, '/letters')).body), /Due in 2 days/);
  });
  await withApp({ 'career/data/applications.md': TRACK1 }, async (app) => {
    assert.match(plain((await get(app.port, '/career')).body), /Of 1 application that reached/);
    assert.match(plain((await get(app.port, '/career/applications')).body), /1 of 1 application\./);
  });
});

// Reminders header, status 500

test('reminders: the What header matches in any case', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'reminders.md': '## Open\n\n| due | WHAT | module | source | status | note |\n|---|---|---|---|---|---|\n| 2026-12-10 | Pay rent | x | y | open | n |\n' });
    const { open } = readReminders(t.dataDir);
    assert.equal(open.length, 1);
    assert.equal(open[0].What, 'Pay rent');
    assert.equal(open[0].Due, '2026-12-10');
  } finally { t.cleanup(); }
});

test('a coding error on a page gives the error page with status 500, a too-big file stays 200', async () => {
  const bad = { toString() { throw new Error('boom'); } };
  const quiet = console.error;
  console.error = () => {};
  const app = await startApp({ today: bad });
  try {
    const r = await get(app.port, '/');
    assert.equal(r.status, 500);
    assert.match(r.body, /This page could not be built/);
    assert.doesNotMatch(r.body, /boom/);
  } finally { console.error = quiet; await app.close(); }
});
