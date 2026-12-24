import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCadence, viewCadence, pressingSentence, SORT_KEYS } from '../src/data/cadence.mjs';

const E = (num, company, urgency, extra = {}) => ({
  num, company, role: `Role ${num}`, status: 'applied', score: 4, urgency, nextFollowupDate: '2026-12-10', daysUntilNext: num - 3,
  daysSinceApplication: 10 + num, daysSinceLastFollowup: num % 2 ? null : num, followupCount: num % 3, nextOverride: null, via: null, ...extra,
});
const META = { actionable: 5, overdue: 1, urgent: 1, waiting: 1, cold: 1, retired: 2 };
const ENTRIES = [E(1, 'Acme', 'urgent'), E(2, 'beta', 'overdue'), E(3, 'Gamma', 'waiting'), E(4, 'Delta', 'cold'), E(5, 'Zed', 'overdue')];
const TRACKER = [{ num: 1, status: 'Interview' }, { num: 2, status: 'Applied' }, { num: 2, status: 'Rejected' }];

test('each urgency is kept, counted, and the tracker status is joined by number (first row)', () => {
  const r = parseCadence({ metadata: META, entries: ENTRIES }, TRACKER);
  assert.equal(r.enabled, true);
  assert.deepEqual(r.counts, { all: 5, overdue: 2, urgent: 1, waiting: 1, cold: 1 });
  assert.equal(r.retired, 2);
  assert.equal(r.entries[0].status, 'Interview');
  assert.equal(r.entries[1].status, 'Applied');
  assert.equal(r.entries[2].status, 'applied');
  assert.equal(r.skipped, 0);
});

test('turned off, error and no-data results', () => {
  const off = parseCadence({ followupsEnabled: false, metadata: {}, entries: [] });
  assert.equal(off.enabled, false);
  assert.deepEqual(off.entries, []);
  const err = parseCadence({ error: 'No applications found in tracker.', noData: true, metadata: { retired: 0 }, entries: [] });
  assert.equal(err.error, 'No applications found in tracker.');
  assert.equal(err.noData, true);
  for (const bad of [null, 'x', [], { entries: 'no' }, {}]) assert.ok(parseCadence(bad).error, JSON.stringify(bad));
});

test('entries with missing or wrong fields are skipped and counted, never thrown', () => {
  const broken = [{ company: 'NoNum', role: 'r', urgency: 'urgent', daysSinceApplication: 1, followupCount: 0 }, E(7, '', 'urgent'),
    E(8, 'X', 'soon'), E(9, 'Y', 'cold', { daysUntilNext: 'three' }), null, 5, E(10, 'Fine', 'cold', { score: null, via: 'Agency' })];
  const r = parseCadence({ metadata: META, entries: broken });
  assert.equal(r.skipped, 6);
  assert.deepEqual(r.entries.map((e) => e.num), [10]);
  assert.equal(r.entries[0].via, 'Agency');
});

test('tabs, search and the default order', () => {
  const { entries } = parseCadence({ metadata: META, entries: ENTRIES });
  assert.deepEqual(viewCadence(entries).map((e) => e.num), [1, 2, 3, 4, 5]);
  assert.deepEqual(viewCadence(entries, { tab: 'overdue' }).map((e) => e.num), [2, 5]);
  assert.deepEqual(viewCadence(entries, { tab: 'nonsense' }).length, 5);
  assert.deepEqual(viewCadence(entries, { q: 'GAM' }).map((e) => e.num), [3]);
  assert.deepEqual(viewCadence(entries, { q: 'role 4' }).map((e) => e.num), [4]);
  assert.deepEqual(viewCadence(entries, { sort: 'bogus', dir: 'desc' }).map((e) => e.num), [5, 4, 3, 2, 1]);
});

test('sort by every key, both ways', () => {
  const { entries } = parseCadence({ metadata: META, entries: ENTRIES });
  const nums = (sort, dir) => viewCadence(entries, { sort, dir }).map((e) => e.num);
  assert.deepEqual(SORT_KEYS, ['next', 'company', 'role', 'score', 'status', 'urgency', 'days', 'count', 'last']);
  assert.deepEqual(nums('next', 'asc'), [1, 2, 3, 4, 5]);
  assert.deepEqual(nums('company', 'asc'), [1, 2, 4, 3, 5]);
  assert.deepEqual(nums('company', 'desc'), [5, 3, 4, 2, 1]);
  assert.deepEqual(nums('role', 'desc'), [5, 4, 3, 2, 1]);
  assert.deepEqual(nums('days', 'asc'), [1, 2, 3, 4, 5]);
  assert.deepEqual(nums('days', 'desc'), [5, 4, 3, 2, 1]);
  assert.deepEqual(nums('urgency', 'asc'), [1, 2, 5, 3, 4]);
  assert.deepEqual(nums('urgency', 'desc'), [4, 3, 2, 5, 1]);
  assert.deepEqual(nums('count', 'asc'), [3, 1, 4, 2, 5]);
  assert.deepEqual(nums('count', 'desc'), [2, 5, 1, 4, 3]);
  // empty values go last both ways: odd numbers have no last follow-up
  assert.deepEqual(nums('last', 'asc'), [2, 4, 1, 3, 5]);
  assert.deepEqual(nums('last', 'desc'), [4, 2, 1, 3, 5]);
  const scored = [E(1, 'A', 'cold', { score: 3.5 }), E(2, 'B', 'cold', { score: null }), E(3, 'C', 'cold', { score: 4.5 })];
  const sc = parseCadence({ metadata: META, entries: scored }).entries;
  assert.deepEqual(viewCadence(sc, { sort: 'score', dir: 'asc' }).map((e) => e.num), [1, 3, 2]);
  assert.deepEqual(viewCadence(sc, { sort: 'score', dir: 'desc' }).map((e) => e.num), [3, 1, 2]);
  const st = parseCadence({ metadata: META, entries: ENTRIES }, [{ num: 1, status: 'Offer' }, { num: 2, status: 'Applied' }]).entries;
  assert.deepEqual(viewCadence(st, { sort: 'status', dir: 'asc' }).map((e) => e.num).slice(0, 2), [2, 3]);
  assert.equal(viewCadence(st, { sort: 'status', dir: 'desc' })[0].num, 1);
});

test('the pressing sentence', () => {
  const { entries } = parseCadence({ metadata: META, entries: ENTRIES });
  assert.equal(pressingSentence(entries), 'Most pressing today: 2 overdue and 1 urgent. Start with Acme, beta and Zed.');
  assert.equal(pressingSentence(entries.filter((e) => e.num === 2)), 'Most pressing today: 1 overdue. Start with beta.');
  assert.equal(pressingSentence(entries.filter((e) => e.urgency === 'cold')), 'Nothing needs a follow-up today.');
  const many = parseCadence({ metadata: META, entries: [1, 2, 3, 4].map((n) => E(n, `C${n}`, 'urgent')) }).entries;
  assert.match(pressingSentence(many), /Start with C1, C2 and C3\.$/);
});

test('real script shape: score is text like "4.6/5", other fields may be null', () => {
  const real = (score, extra = {}) => ({ num: 3, date: '2026-11-25', appliedDate: '2026-11-25', appDateSource: 'notes', company: 'Example Co', via: null, role: 'Engineer', status: 'applied', score, notes: '', reportPath: null, contacts: [], daysSinceApplication: 14, daysSinceLastFollowup: null, followupCount: 0, followups: [], urgency: 'overdue', nextFollowupDate: '2026-12-02', nextOverride: null, daysUntilNext: -8, ...extra });
  const r = parseCadence({ metadata: META, entries: [real('4.6/5'), real('N/A'), real(null), real(''), real('4.1'), real('3,5/5'), real(7, { urgency: 'cold', nextFollowupDate: null, daysUntilNext: null })] });
  assert.equal(r.skipped, 0);
  assert.deepEqual(r.entries.map((e) => e.score), [4.6, null, null, null, 4.1, 3.5, 7]);
  assert.equal(r.entries[6].nextFollowupDate, null);
});
