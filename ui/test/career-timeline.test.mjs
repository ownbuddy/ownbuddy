import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { addDays } from '../src/dates.mjs';
import { upcomingInterviews } from '../src/data/interviews.mjs';
import { readFollowUps, pinFor } from '../src/data/follow-ups.mjs';
import { jobPlan } from '../src/data/cadence.mjs';
import { recentActivity } from '../src/data/activity.mjs';

const TODAY = '2026-12-09';
const ago = (n) => addDays(TODAY, -n);

function temp(files) {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'ownbuddy-tl-'));
  for (const [name, text] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}
const row = (num, status, date, extra = {}) => ({ num, date, company: `Co ${num}`, via: '', role: 'Engineer', score: null, scoreText: '', status, reportNum: null, notes: '', ...extra });
const log = (appNum, date) => ({ appNum, date, channel: 'Email', contact: 'a@example.com', notes: '' });

test('a pin is consumed only by a log row strictly after its set date', () => {
  const pins = [{ appNum: 1, date: addDays(TODAY, 20), set: ago(3) }];
  const inForce = (logs, list = pins) => pinFor({ log: logs, pins: list }, 1).inForce;
  assert.equal(inForce([log(1, ago(3))]), true);
  assert.equal(inForce([log(1, ago(2))]), false);
  assert.equal(inForce([]), true);
  assert.equal(inForce([log(1, ago(4))]), true);
  assert.equal(inForce([log(2, ago(1))]), true); // a log for another application does not count
  assert.equal(pinFor({ log: [], pins }, 2), null);
  // a pin with no set date uses its own date as the set date: a log row before it keeps it, one after it uses it up
  const noSet = [{ appNum: 1, date: addDays(TODAY, 2), set: addDays(TODAY, 2) }];
  assert.equal(inForce([log(1, ago(1))], noSet), true);
  assert.equal(inForce([log(1, addDays(TODAY, 3))], noSet), false);
});

test('readFollowUps reads the log table and the pin lines', () => {
  const t = temp({
    'career/data/follow-ups.md': `# Follow-ups

| num | appNum | date | company | role | channel | contact | notes |
|---|---|---|---|---|---|---|---|
| 1 | 7 | 2026-12-01 | Example Co | Engineer | Email | Pat Example | first one |
| 2 | x | 2026-12-02 | Sample Ltd | Lead | Phone | | bad number |
| 3 | 8 | not a date | Demo Inc | Lead | Email | | skipped |

- next #7 2026-12-20 (set 2026-12-01)
- next #8 2026-12-21
* next #9 2026-12-22 (set 2026-12-03)
- next #x 2026-12-23
- next #10 2026-02-30
- next #11 2026-12-24 (set 2026-02-30)
`,
  });
  try {
    const fu = readFollowUps(t.dir);
    assert.deepEqual(fu.log, [
      { appNum: 7, date: '2026-12-01', channel: 'Email', contact: 'Pat Example', notes: 'first one' },
      { appNum: null, date: '2026-12-02', channel: 'Phone', contact: '', notes: 'bad number' },
    ]);
    assert.deepEqual(fu.pins, [
      { appNum: 7, date: '2026-12-20', set: '2026-12-01' },
      { appNum: 8, date: '2026-12-21', set: '2026-12-21' },
      { appNum: 9, date: '2026-12-22', set: '2026-12-03' },
    ]);
    assert.equal(fu.badPins, 1); // the impossible set date; the impossible pinned date is just not a pin
  } finally { t.done(); }
});

test('readFollowUps: no file is null, old location is read, empty file is empty', () => {
  const none = temp({});
  const old = temp({ 'career/follow-ups.md': '- next #1 2026-12-20 (set 2026-12-01)\n' });
  const empty = temp({ 'career/data/follow-ups.md': '# Follow-ups\n' });
  try {
    assert.equal(readFollowUps(none.dir), null);
    assert.equal(readFollowUps(old.dir).pins.length, 1);
    assert.deepEqual(readFollowUps(empty.dir), { log: [], pins: [], cleared: [], badDates: 0, badPins: 0 });
  } finally { none.done(); old.done(); empty.done(); }
});

test('interviews: 9:30 sorts before 10:00 and times are padded', () => {
  const t = temp({
    'career/data/active-interviews.md': `| Company | Role | Round | Date/Time |
|---|---|---|---|
| Example Co | Engineer | 1 | ${addDays(TODAY, 2)} 10:00 |
| Sample Ltd | Engineer | 1 | ${addDays(TODAY, 2)} 9:30 |
| Demo Inc | Lead | 2 | ${addDays(TODAY, 2)} |
| Old Corp | Lead | 1 | ${ago(1)} 9:00 |
| Far Corp | Lead | 1 | ${addDays(TODAY, 15)} 9:00 |
`,
  });
  try {
    const r = upcomingInterviews(t.dir, [], TODAY);
    assert.deepEqual(r.map((i) => [i.company, i.time]), [['Demo Inc', ''], ['Sample Ltd', '09:30'], ['Example Co', '10:00']]);
  } finally { t.done(); }
});

test('interviews: tracker notes, 14 day edge, de-duplication, active statuses only', () => {
  const t = temp({
    'career/data/active-interviews.md': `| Company | Role | Round | Date/Time |
|---|---|---|---|
| Demo Inc | Lead | 1 | ${addDays(TODAY, 3)} |
`,
  });
  try {
    const rows = [
      row(1, 'Interview', ago(5), { company: 'Demo Inc', notes: `phone call booked ${addDays(TODAY, 3)} 9:05; other` }),
      row(2, 'Responded', ago(5), { company: 'Edge Co', notes: `interview ${addDays(TODAY, 14)} 14:00` }),
      row(3, 'Rejected', ago(5), { company: 'Gone Co', notes: `interview ${addDays(TODAY, 1)} 14:00` }),
      row(4, 'Applied', ago(5), { company: 'Late Co', notes: `call ${addDays(TODAY, 15)}` }),
    ];
    const r = upcomingInterviews(t.dir, rows, TODAY);
    assert.deepEqual(r.map((i) => [i.company, i.date, i.time]), [
      ['Demo Inc', addDays(TODAY, 3), '09:05'],
      ['Edge Co', addDays(TODAY, 14), '14:00'],
    ]);
    assert.deepEqual(upcomingInterviews(t.dir, null, 'bad'), []);
  } finally { t.done(); }
});

test('activity: 30 day window, newest first, limit', () => {
  const rows = [row(1, 'Applied', ago(30)), row(2, 'Applied', ago(31)), row(3, 'Applied', addDays(TODAY, 1)), row(4, 'Applied', ago(2))];
  const fu = { log: [log(1, ago(1)), log(99, ago(3))], pins: [] };
  const reports = [{ num: 4, date: ago(2), title: 'Example report' }, { num: 5, date: ago(40), title: 'Old' }];
  const a = recentActivity(rows, fu, reports, TODAY);
  assert.deepEqual(a.map((x) => [x.date, x.kind, x.text, x.num]), [
    [ago(1), 'follow-up', 'Co 1 (Email)', 1],
    [ago(2), 'added', 'Co 4: Engineer', 4],
    [ago(2), 'report', 'Report 4: Example report', 4],
    [ago(3), 'follow-up', 'Application 99 (Email)', 99],
    [ago(30), 'added', 'Co 1: Engineer', 1],
  ]);
  const many = Array.from({ length: 20 }, (_, i) => row(i + 1, 'Applied', ago(i % 10)));
  assert.equal(recentActivity(many, null, [], TODAY).length, 15);
  assert.equal(recentActivity(many, null, [], TODAY, { limit: 3 }).length, 3);
  assert.deepEqual(recentActivity([], null, [], TODAY), []);
  assert.deepEqual(recentActivity(null, null, null, TODAY), []);
});

test('pin without a set date: its date is its set date, and the later line wins', () => {
  const seeded = { appNum: 1, date: '2026-12-10', set: '2026-12-05' };
  const hand = { appNum: 1, date: '2026-12-15', set: '2026-12-15' };
  assert.equal(pinFor({ log: [], pins: [seeded, hand] }, 1).pin.date, '2026-12-15');
  // and the other way round, the later line still wins
  assert.equal(pinFor({ log: [], pins: [hand, seeded] }, 1).pin.date, '2026-12-10');
});

test('cleared: says so until a follow-up is logged strictly after it, for that application only', () => {
  const read = { failed: null, error: null, enabled: true, entries: [], skipped: 0 };
  const cleared = [{ appNum: 1, date: ago(2) }];
  const state = (num, logs) => jobPlan(read, row(num, 'Applied', ago(30)), { log: logs, pins: [], cleared }).state;
  assert.equal(state(1, []), 'cleared');
  assert.equal(state(1, [log(1, ago(2))]), 'cleared'); // a log on the cleared date does not lift it
  assert.equal(state(1, [log(1, ago(1))]), 'none');
  assert.equal(state(2, []), 'none');
});

test('readFollowUps reads cleared lines and pin lines with a trailing reason', () => {
  const t = temp({
    'career/data/follow-ups.md': `- next #7 2026-12-20 (set 2026-12-01) \u2014 waiting for a reply
- next #8 2026-12-21 \u2014 call after the holiday
- cleared #7 2026-12-03
- cleared #9 2026-12-04 \u2014 not interested
- cleared #x 2026-12-04
- cleared #9 2026-02-30
`,
  });
  try {
    const fu = readFollowUps(t.dir);
    assert.deepEqual(fu.pins, [
      { appNum: 7, date: '2026-12-20', set: '2026-12-01' },
      { appNum: 8, date: '2026-12-21', set: '2026-12-21' },
    ]);
    assert.deepEqual(fu.cleared, [{ appNum: 7, date: '2026-12-03' }, { appNum: 9, date: '2026-12-04' }]);
  } finally { t.done(); }
});

test('readFollowUps: headers in any case, and rows with an unreadable date are counted', () => {
  const t = temp({
    'career/data/follow-ups.md': `| AppNum | Date | Channel | Contact | Notes |
|---|---|---|---|---|
| 7 | 2026-12-01 | Email | a@example.com | good |
| 7 | 2026-13-45 | Email | a@example.com | bad month |
| 7 | 31/12/2026 | Email | a@example.com | bad format |
| 8 |  | Email | a@example.com | blank |
`,
  });
  try {
    const fu = readFollowUps(t.dir);
    assert.deepEqual(fu.log.map((l) => [l.appNum, l.date, l.channel, l.notes]), [[7, '2026-12-01', 'Email', 'good']]);
    assert.equal(fu.badDates, 3);
  } finally { t.done(); }
});

test('interviews: word boundaries, Interviewer / callback / recall notes do not match', () => {
  const d = addDays(TODAY, 3);
  const none = temp({});
  try {
    const rows = [
      row(1, 'Interview', ago(5), { company: 'A Co', notes: `Interviewer asked on ${d}` }),
      row(2, 'Interview', ago(5), { company: 'B Co', notes: `callback ${d}` }),
      row(3, 'Interview', ago(5), { company: 'C Co', notes: `recall ${d}` }),
      row(4, 'Interview', ago(5), { company: 'D Co', notes: `Call ${d} 11:00` }),
    ];
    const r = upcomingInterviews(none.dir, rows, TODAY);
    assert.deepEqual(r.map((i) => i.company), ['D Co']);
  } finally { none.done(); }
});
