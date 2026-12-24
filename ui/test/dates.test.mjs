import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localToday, addDays, daysBetween, findDate, nextBirthday, parseBirthday, monthKey, prevMonth } from '../src/dates.mjs';

test('localToday uses local parts', () => {
  assert.equal(localToday(new Date(2026, 11, 9, 23, 59)), '2026-12-09');
  assert.equal(localToday(new Date(2026, 0, 1, 0, 1)), '2026-01-01');
});

test('addDays crosses month, year and leap day', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('nope', 1), null);
});

test('daysBetween', () => {
  assert.equal(daysBetween('2026-12-09', '2026-12-09'), 0);
  assert.equal(daysBetween('2026-12-09', '2027-01-01'), 23);
  assert.equal(daysBetween('2026-12-09', '2026-12-01'), -8);
  assert.equal(daysBetween('2026-03-01', '2026-10-30'), 243);
  assert.equal(daysBetween('x', '2026-12-01'), null);
});

test('findDate finds the first valid date', () => {
  assert.equal(findDate('call booked 2026-12-14 10:00'), '2026-12-14');
  assert.equal(findDate('bad 2026-02-30 then 2026-03-02'), '2026-03-02');
  assert.equal(findDate('none here'), null);
  assert.equal(findDate('12026-12-14'), null);
});

test('parseBirthday formats', () => {
  assert.deepEqual(parseBirthday('14 March'), { month: 3, day: 14, year: null });
  assert.deepEqual(parseBirthday('14 March 1990'), { month: 3, day: 14, year: 1990 });
  assert.deepEqual(parseBirthday('1990-03-14'), { month: 3, day: 14, year: 1990 });
  assert.deepEqual(parseBirthday('03-14'), { month: 3, day: 14, year: null });
  assert.equal(parseBirthday('31 April'), null);
  assert.equal(parseBirthday('sometime'), null);
});

test('nextBirthday: today, later this year, already passed', () => {
  assert.deepEqual(nextBirthday('09 December', '2026-12-09'), { date: '2026-12-09', days: 0, turns: null });
  assert.deepEqual(nextBirthday('1990-12-24', '2026-12-09'), { date: '2026-12-24', days: 15, turns: 36 });
  assert.deepEqual(nextBirthday('1990-03-14', '2026-12-09'), { date: '2027-03-14', days: 95, turns: 37 });
});

test('nextBirthday: 29 February is 28 February in non-leap years', () => {
  assert.equal(nextBirthday('2000-02-29', '2026-12-09').date, '2027-02-28');
  assert.equal(nextBirthday('29 February', '2026-01-10').date, '2026-02-28');
  assert.equal(nextBirthday('29 February', '2027-03-01').date, '2028-02-29');
  assert.equal(nextBirthday('02-29', '2028-02-28').date, '2028-02-29');
});

test('nextBirthday: year end and unreadable', () => {
  assert.equal(nextBirthday('01 January', '2026-12-31').date, '2027-01-01');
  assert.equal(nextBirthday('31 December', '2026-12-31').days, 0);
  assert.equal(nextBirthday('soon', '2026-12-09'), null);
});

test('monthKey and prevMonth at boundaries', () => {
  assert.equal(monthKey('2026-12-09'), '2026-12');
  assert.equal(monthKey('garbage'), null);
  assert.equal(prevMonth('2026-12'), '2026-11');
  assert.equal(prevMonth('2026-01'), '2025-12');
  assert.equal(prevMonth('2026-03-31'), '2026-02');
  assert.equal(prevMonth('2026-13'), null);
});
