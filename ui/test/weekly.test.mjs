// When the weekly backup is due, over dates, closed weeks and a clock set back. Local days, so any time zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyDue, weeklyNext } from '../src/today/weekly.mjs';

const at = (day, hour = 12) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour); };

test('due and next date', () => {
  const table = [
    // now, on, last good, last try, due, next
    ['2026-12-27', false, undefined, undefined, false, null],
    ['2026-12-27', true, undefined, undefined, true, '2026-12-27'],
    ['2026-12-27', true, undefined, '2026-12-27', false, '2026-12-28'],
    ['2026-12-27', true, '2026-12-21', undefined, false, '2026-12-28'],
    ['2026-12-28', true, '2026-12-21', '2026-12-21', true, '2026-12-28'],
    ['2027-01-20', true, '2026-12-21', '2026-12-21', true, '2027-01-20'], // three weeks closed: one, today
    ['2026-12-27', true, '2026-12-27', '2026-12-27', false, '2027-01-03'],
    ['2026-12-27', true, '2027-03-01', undefined, true, '2026-12-27'], // the clock was set back
    ['2026-12-28', true, '2026-12-20', '2026-12-28', false, '2026-12-29'], // failed today
    ['2027-03-29', true, '2027-03-22', undefined, true, '2027-03-29'], // over the summer time change
    ['2027-11-01', true, '2027-10-26', undefined, false, '2027-11-02'],
    ['2026-12-27', true, 'rubbish', undefined, true, '2026-12-27'],
  ];
  for (const [day, on, lastGoodDay, lastTryDay, due, next] of table) {
    for (const hour of [0, 12, 23]) {
      const o = { now: at(day, hour), on, lastGoodDay, lastTryDay };
      assert.equal(weeklyDue(o), due, `${day} ${hour} ${lastGoodDay} ${lastTryDay}`);
      assert.equal(weeklyNext(o), next, `next ${day} ${lastGoodDay} ${lastTryDay}`);
    }
  }
});
