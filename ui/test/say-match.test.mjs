// Which job a said company means, and which existing interview. Made-up companies, fixed day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { matchJobs, sameCompany, pickInterview } from '../src/data/say-match.mjs';

const TODAY = '2026-12-26';
const job = (num, company, role, status = 'Applied', more = {}) => ({ num, company, role, status, date: `2026-11-${String((num % 28) + 1).padStart(2, '0')}`, notes: '', ...more });
const ROWS = [
  job(7, 'Sample Labs', 'Data Engineer'),
  job(12, 'Example Co', 'Senior Backend Developer'),
  job(18, 'Sample Co', 'Developer', 'Interview'),
  job(21, 'Müller & Söhne GmbH & Co. KG', 'Platform Engineer'),
  job(22, 'Café Nimbus B.V.', 'Developer'),
  job(23, 'Twin Works Ltd', 'Backend Developer'),
  job(31, 'Twin Works', 'Platform Engineer', 'Responded'),
  job(32, 'Old Harbor Inc.', 'Developer', 'Rejected'),
  job(33, 'Lantern AG', 'Developer'),
  job(34, 'Lantern AG', 'Designer', 'SKIP'),
  job(40, 'Double Number', 'Developer'),
  job(40, 'Double Number', 'Tester'),
  job(null, 'No Number', 'Developer'),
  job(50, 'Data Dog', 'Developer'),
];
const nums = (list) => list.map((j) => j.num);
const match = (company, role, rows = ROWS) => matchJobs(rows, { company, role });

test('one open job is taken, whatever the capitals, accents and company endings', () => {
  for (const [said, num] of [['example co', 12], ['EXAMPLE', 12], ['Example Company Ltd.', 12], ['Example GmbH', 12], ['muller and sohne', 21], ['Müller & Söhne', 21], ['cafe nimbus', 22], ['Café Nimbus BV', 22], ['Nimbus', 22], ['Lantern S.A.', 33], ['DataDog', 50]]) {
    const r = match(said);
    assert.equal(r.state, 'one', said);
    assert.equal(r.job.num, num, said);
  }
  assert.ok(sameCompany('Example Co.', 'example gmbh'));
  assert.ok(sameCompany('Twin Works', 'The Twin Works Group'));
  for (const said of ['ExampleCo', 'exampleco GmbH']) assert.ok(sameCompany(said, 'Example Co'), said); // heard as one word
  assert.ok(sameCompany('Twinworks', 'Twin Works'));
  assert.ok(!sameCompany('Co', 'Example Co'));
  assert.ok(!sameCompany('Example Co', 'Sample Co'));
  assert.ok(!sameCompany('', 'Example Co'));
  assert.ok(!sameCompany('GmbH', 'Example GmbH'));
});

test('two open jobs: asks, and a said role narrows', () => {
  const r = match('Twin Works');
  assert.equal(r.state, 'which');
  assert.deepEqual(nums(r.jobs), [31, 23]);
  assert.equal(match('Twin Works', 'platform engineer').job.num, 31);
  assert.equal(match('Twin Works', 'Backend').job.num, 23);
  assert.equal(match('Twin Works', 'Astronaut').state, 'which');
});

test('a closed job is listed, never chosen alone', () => {
  const r = match('Old Harbor');
  assert.equal(r.state, 'which');
  assert.deepEqual([nums(r.jobs), r.jobs[0].status], [[32], 'Rejected']);
  assert.equal(match('Lantern').job.num, 33);
  assert.equal(match('Lantern', 'Designer').state, 'which'); // the role said is the closed one
  assert.deepEqual(nums(match('Lantern', 'Designer').jobs), [33, 34]);
  assert.equal(match('Hired Place', '', [job(1, 'Hired Place', 'Developer', 'Hired')]).state, 'which');
});

test('a number used by two rows, or no number, is never offered', () => {
  for (const said of ['Double Number', 'No Number']) {
    const r = match(said);
    assert.equal(r.state, 'none', said);
    assert.ok(![...r.close, ...r.open].some((j) => j.num === 40 || j.num === null));
  }
});

test('wrong hearing gives close names; nothing similar gives none', () => {
  const r = match('Exampel Ko');
  assert.equal(r.state, 'none');
  assert.equal(r.close[0].num, 12);
  assert.ok(r.close.length <= 4);
  assert.deepEqual(match('Zyxqv').close, []);
  const many = [1, 2, 3, 4, 5, 6].map((n) => job(n, `Example ${n}x`, 'Developer'));
  assert.equal(match('Exampel', '', many).close.length, 4);
});

test('all open jobs, and the newest when no company was said', () => {
  const r = match('');
  assert.equal(r.state, 'unsaid');
  assert.equal(r.jobs.length, 4);
  assert.deepEqual(nums(r.jobs), [23, 50, 22, 21]); // by the tracker date, newest first
  assert.ok(!r.open.some((j) => ['Rejected', 'SKIP'].includes(j.status)));
  assert.equal(r.open.length, 9);
  assert.equal(match(undefined, undefined, []).state, 'unsaid');
});

test('very long and odd input stays fast', () => {
  const rows = Array.from({ length: 500 }, (_, i) => job(i + 1, `Company ${i} ${'very '.repeat(20)}`, 'Developer'));
  const start = performance.now();
  for (const said of ['a.'.repeat(200000), 'x '.repeat(200000), '&'.repeat(200000), '\ud800\u0000', 'constructor', '__proto__', '株式会社', 42, ['Example'], null]) {
    match(said, said, rows);
    sameCompany(said, said);
  }
  assert.ok(performance.now() - start < 2000);
});

// ---- which existing interview
const booked = (...notes) => job(12, 'Example Co', 'Developer', 'Interview', { notes: notes.join('; ') });
const FIRST = 'interview booked 2026-12-29 15:00 (round: Second round)';
const LATER = 'interview booked 2027-01-05 11:00 (round: Final)';
const pick = (row, said) => pickInterview(row, said, TODAY);

test('no upcoming interview: add, also when it was said to move', () => {
  for (const row of [booked(), booked('interview booked 2026-12-01 10:00')]) {
    const r = pick(row, { moved: true, round: 'Second round' });
    assert.deepEqual([r.mode, r.upcoming, r.noted], ['add', [], []]);
  }
});

test('one upcoming: moved or the same round changes it, otherwise add', () => {
  const row = booked(FIRST);
  assert.equal(pick(row, { moved: true }).mode, 'change');
  assert.equal(pick(row, { moved: true }).interview.note, FIRST);
  assert.equal(pick(row, { moved: true, round: 'Final' }).mode, 'change');
  for (const round of ['second round', '2nd', 'Round 2', 'SECOND']) assert.equal(pick(row, { round }).mode, 'change', round);
  assert.equal(pick(row, { round: 'Final' }).mode, 'add');
  assert.equal(pick(row, {}).mode, 'add');
  assert.equal(pick(row, {}).upcoming.length, 1); // so the page can say one exists
  assert.equal(pick(booked(`interview booked ${TODAY}`), { moved: true }).mode, 'change'); // today counts
});

test('two or more that could be meant: the person picks', () => {
  const row = booked(LATER, FIRST);
  const r = pick(row, { moved: true });
  assert.equal(r.mode, 'ask');
  assert.deepEqual(r.choices.map((c) => c.note), [FIRST, LATER]);
  assert.equal(pick(row, { round: 'final' }).interview.note, LATER);
  assert.equal(pick(row, { moved: true, round: 'Final' }).interview.note, LATER);
  assert.equal(pick(row, { moved: true, round: 'Third' }).mode, 'ask');
  assert.equal(pick(row, { round: 'Third' }).mode, 'add');
  assert.equal(pick(row, {}).mode, 'add');
  const same = booked(FIRST, 'interview booked 2027-01-07 (round: Second round)');
  assert.equal(pick(same, { round: 'Second round' }).mode, 'ask');
});

test('an older note is only mentioned, never changed, and only where notes are read', () => {
  const notes = ['phone call booked 2026-12-30 9:30', 'interview booked 2026-12-02 with a person', 'date taken off: 2027-01-01'];
  const r = pick(booked(...notes), { moved: true });
  assert.deepEqual([r.mode, r.upcoming, r.noted], ['add', [], ['2026-12-30']]);
  assert.deepEqual(pick({ ...booked(...notes), status: 'Applied' }, {}).noted, []);
  assert.equal(pick({ ...booked(FIRST), status: 'Applied' }, { moved: true }).mode, 'change'); // typed dates always count
});
