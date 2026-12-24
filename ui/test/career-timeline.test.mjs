import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { addDays } from '../src/dates.mjs';
import { upcomingInterviews } from '../src/data/interviews.mjs';
import { FOLLOWUP_RULE, readFollowUps, followupsDue, nextFollowUp, pinFor } from '../src/data/follow-ups.mjs';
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
const dueOf = (rows, fu) => followupsDue(rows, fu, TODAY);

test('rule constants', () => {
  assert.deepEqual(FOLLOWUP_RULE, { appliedDays: 7, respondedDays: 5, maxFollowups: 2, windowDays: 7 });
});

test('Applied at 6, 7 and 8 days', () => {
  const r = dueOf([row(1, 'Applied', ago(6)), row(2, 'Applied', ago(7)), row(3, 'Applied', ago(8))], null).due;
  assert.deepEqual(r.map((d) => [d.num, d.next, d.urgency]), [
    [3, addDays(TODAY, -1), 'overdue'],
    [2, TODAY, 'today'],
    [1, addDays(TODAY, 1), 'soon'],
  ]);
  assert.equal(r[0].reason, 'rule');
  assert.equal(r[0].last, ago(8));
});

test('window edge: due when next is today + 7, not later', () => {
  assert.equal(dueOf([row(1, 'Applied', TODAY)], null).due.length, 1);
  assert.equal(dueOf([row(1, 'Applied', addDays(TODAY, 1))], null).due.length, 0);
});

test('Responded is due 5 days after last contact', () => {
  const r = dueOf([row(1, 'Responded', ago(5)), row(2, 'Responded', ago(4))], null).due;
  assert.deepEqual(r.map((d) => [d.num, d.next, d.urgency]), [[1, TODAY, 'today'], [2, addDays(TODAY, 1), 'soon']]);
});

test('last contact is the later of tracker date and the newest logged follow-up', () => {
  const fu = { log: [log(1, ago(2)), log(1, ago(9))], pins: [] };
  const n = nextFollowUp(row(1, 'Responded', ago(30)), fu);
  assert.equal(n.last, ago(2));
  assert.equal(n.next, addDays(ago(2), 5));
  // log for another application does not count
  assert.equal(nextFollowUp(row(1, 'Responded', ago(30)), { log: [log(2, ago(1))], pins: [] }).last, ago(30));
});

test('two logged follow-ups on Applied means quiet, not due', () => {
  const fu = { log: [log(1, ago(20)), log(1, ago(13))], pins: [] };
  assert.deepEqual(dueOf([row(1, 'Applied', ago(30))], fu), { due: [], quiet: 1 });
  // one follow-up is still due
  const one = dueOf([row(1, 'Applied', ago(30))], { log: [log(1, ago(8))], pins: [] });
  assert.equal(one.quiet, 0);
  assert.equal(one.due.length, 1);
  // Responded has no quiet rule
  assert.equal(dueOf([row(1, 'Responded', ago(30))], fu).due.length, 1);
});

test('a pin overrides the rule, on any active status', () => {
  const fu = { log: [], pins: [{ appNum: 1, date: addDays(TODAY, 3), set: ago(1) }, { appNum: 2, date: addDays(TODAY, 20), set: ago(1) }] };
  const r = dueOf([row(1, 'Applied', ago(30)), row(2, 'Applied', ago(30)), row(3, 'Interview', ago(30))], fu);
  assert.deepEqual(r.due.map((d) => [d.num, d.next, d.reason, d.urgency]), [[1, addDays(TODAY, 3), 'pinned', 'soon']]);
  const iv = dueOf([row(3, 'Interview', ago(30))], { log: [], pins: [{ appNum: 3, date: TODAY, set: ago(1) }] });
  assert.equal(iv.due[0].reason, 'pinned');
  // a pin does not make a quiet row due or quiet
  const q = dueOf([row(1, 'Applied', ago(30))], { log: [log(1, ago(20)), log(1, ago(10))], pins: [{ appNum: 1, date: TODAY, set: ago(25) }] });
  assert.equal(q.quiet, 1);
});

test('a pin is consumed only by a log row strictly after its set date', () => {
  const pins = [{ appNum: 1, date: addDays(TODAY, 20), set: ago(3) }];
  const same = nextFollowUp(row(1, 'Applied', ago(30)), { log: [log(1, ago(3))], pins });
  assert.equal(same.reason, 'pinned');
  assert.equal(same.next, addDays(TODAY, 20));
  const after = nextFollowUp(row(1, 'Applied', ago(30)), { log: [log(1, ago(2))], pins });
  assert.equal(after.reason, 'rule');
  assert.equal(after.next, addDays(ago(2), 7));
  assert.equal(pinFor({ log: [log(1, ago(2))], pins }, 1).inForce, false);
  assert.equal(pinFor({ log: [], pins }, 1).inForce, true);
  assert.equal(pinFor({ log: [], pins }, 2), null);
  const before = nextFollowUp(row(1, 'Applied', ago(30)), { log: [log(1, ago(4))], pins });
  assert.equal(before.reason, 'pinned');
  // a pin with no set date uses its own date as the set date: a log row before it keeps it, one after it uses it up
  const noSet = nextFollowUp(row(1, 'Applied', ago(30)), { log: [log(1, ago(1))], pins: [{ appNum: 1, date: addDays(TODAY, 2), set: addDays(TODAY, 2) }] });
  assert.equal(noSet.reason, 'pinned');
  const noSetUsed = nextFollowUp(row(1, 'Applied', ago(30)), { log: [log(1, addDays(TODAY, 3))], pins: [{ appNum: 1, date: addDays(TODAY, 2), set: addDays(TODAY, 2) }] });
  assert.equal(noSetUsed.reason, 'rule');
});

test('the last pin line in the file wins, whatever the set dates are', () => {
  const a = { appNum: 1, date: '2026-12-10', set: '2026-12-05' };
  const b = { appNum: 1, date: '2026-12-12', set: '2026-12-02' };
  assert.equal(nextFollowUp(row(1, 'Applied', ago(1)), { log: [], pins: [a, b] }).next, '2026-12-12');
  assert.equal(nextFollowUp(row(1, 'Applied', ago(1)), { log: [], pins: [b, a] }).next, '2026-12-10');
});

test('other statuses never get a follow-up, even with a pin', () => {
  const fu = { log: [], pins: [{ appNum: 1, date: TODAY, set: ago(1) }, { appNum: 2, date: TODAY, set: ago(1) }] };
  const rows = [row(1, 'Rejected', ago(30)), row(2, 'Evaluated', ago(30)), row(3, 'Hired', ago(30)), row(4, 'Discarded', ago(30)), row(5, 'Applied', ago(30), { num: null })];
  assert.deepEqual(dueOf(rows, fu), { due: [], quiet: 0 });
});

test('status match ignores case; row without any date is skipped', () => {
  assert.equal(dueOf([row(1, 'applied', ago(8))], null).due.length, 1);
  assert.equal(dueOf([row(1, 'Applied', '')], null).due.length, 0);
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
  assert.equal(nextFollowUp(row(1, 'Applied', ago(1)), { log: [], pins: [seeded, hand] }).next, '2026-12-15');
  // and the other way round, the later line still wins
  assert.equal(nextFollowUp(row(1, 'Applied', ago(1)), { log: [], pins: [hand, seeded] }).next, '2026-12-10');
});

test('cleared: not due and not quiet until a follow-up is logged strictly after it', () => {
  const cleared = [{ appNum: 1, date: ago(2) }];
  const old = row(1, 'Applied', ago(30));
  assert.deepEqual(dueOf([old], { log: [], pins: [], cleared }), { due: [], quiet: 0 });
  // two logged follow-ups would be quiet, but cleared hides it
  const quietLogs = [log(1, ago(20)), log(1, ago(13))];
  assert.deepEqual(dueOf([old], { log: quietLogs, pins: [], cleared }), { due: [], quiet: 0 });
  // a log on the cleared date does not lift it
  assert.equal(dueOf([old], { log: [log(1, ago(2))], pins: [], cleared }).due.length, 0);
  // a log after the cleared date lifts it
  const lifted = dueOf([old], { log: [log(1, ago(1))], pins: [], cleared }).due;
  assert.equal(lifted.length, 1);
  assert.equal(lifted[0].next, addDays(ago(1), 7));
  // other applications are not affected
  assert.equal(dueOf([row(2, 'Applied', ago(30))], { log: [], pins: [], cleared }).due.length, 1);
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
