// Dates that repeat keep their own day, and a letter that is opened again gets its reminder back. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBook, serialize, addTo, markDone, undo } from '../src/data/reminders-book.mjs';
import { advance, parseBills, serializeBills } from '../src/data/bills.mjs';

import { checkPerson } from '../src/data/people-book.mjs';
import { mergeHistory } from '../src/data/history.mjs';
import { summarizeDoctor } from '../src/data/setup.mjs';

const T = '2026-12-22';
const openDue = (b) => b.open.map((r) => r.due);

test('a monthly reminder on the 31st goes back to the 31st after February', () => {
  let b = parseBook('# Reminders\n');
  addTo(b, T, { what: 'Pay rent', due: '2026-12-31', repeat: 'monthly' });
  const seen = [];
  for (let i = 0; i < 4; i += 1) { markDone(b, T, b.open[0].id); seen.push(...openDue(b)); b = parseBook(serialize(b)); }
  assert.deepEqual(seen, ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  undo(b, T, b.done.at(-1).id);
  assert.deepEqual(openDue(b), ['2027-03-31'], 'undo takes the next one back');
});

test('a reminder on the 28th stays on the 28th, a yearly one on 29 February comes back in a leap year', () => {
  const b = parseBook('# Reminders\n');
  addTo(b, T, { what: 'Backup', due: '2027-02-28', repeat: 'monthly' });
  markDone(b, T, b.open[0].id);
  assert.deepEqual(openDue(b), ['2027-03-28']);
  const c = parseBook('# Reminders\n');
  addTo(c, T, { what: 'Leap', due: '2028-02-29', repeat: 'yearly' });
  for (let i = 0; i < 4; i += 1) markDone(c, T, c.open[0].id);
  assert.deepEqual(openDue(c), ['2032-02-29']);
});

test('a bill keeps its own day in the file', () => {
  assert.equal(advance('2027-02-28', 'month', 31), '2027-03-31');
  assert.equal(advance('2027-02-28', 'month'), '2027-03-28');
  assert.equal(advance('2027-03-15', 'month', 31), '2027-04-15');
  const bill = { id: 'rent', name: 'Rent', cents: 90000, currency: 'EUR', every: 'month', next: '2027-02-28', category: 'home', day: 31 };
  assert.equal(parseBills(serializeBills([bill]), T)[0].day, 31);
});

test('a birthday in the future is refused, one on 29 February is fine', () => {
  const book = { rows: [] };
  assert.throws(() => checkPerson({ name: 'Mia', day: '5', month: '3', year: '2090' }, book), /in the future/);
  assert.equal(checkPerson({ name: 'Mia', day: '29', month: '2', year: '1992' }, book).birthday, '29 February 1992');
});

test('History: a status changed in the app is listed by its time, next to the other things done that day', () => {
  const day = (h) => new Date(2026, 11, 22, h).toISOString();
  const rows = mergeHistory([{ num: 1, date: '2026-12-22', from: 'Applied', to: 'Interview', source: 'web' }], [{ num: 1, company: 'Example GmbH', role: 'Dev' }], [
    { id: 'a', action: 'followup', ok: true, time: day(9), sentence: 'Logged a follow-up.' },
    { id: 'b', action: 'status', ok: true, time: day(11), change: { num: 1, to: 'Interview' } },
  ]);
  assert.deepEqual(rows.map((r) => r.kind), ['status', 'other']);
});

test('the setup check does not repeat file names and section codes', () => {
  const s = summarizeDoctor({ unpersonalized: [{ path: 'modes/_profile.md', reason: 'x' }], warnings: ['modes/_profile.md still has 8 unfilled sections (targetRoles, adaptiveFraming)', 'Something real'] });
  assert.deepEqual(s.warnings, ['Something real']);
});
