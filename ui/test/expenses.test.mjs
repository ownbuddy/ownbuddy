import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCents, formatCents, loadExpenses } from '../src/data/expenses.mjs';
import { makeTemp, writeFiles, startApp, get } from './helpers.mjs';

const MAP = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'project-map.md'), 'utf8');
const HEAD = 'date,amount,currency,category,merchant,note,source\n';
const CSV = HEAD + [
  '2026-12-01,0.10,EUR,Food,Shop A,,manual',
  '2026-12-02,0.20,EUR,Food,Shop B,,manual',
  '2026-12-03,-5.00,EUR,Food,Shop A,refund,manual',
  '2026-12-04,12.5,EUR,Travel,Rail,"ticket, return",receipt',
  '2026-12-05,7.25,USD,Software,Tool Co,,manual',
  '2026-11-20,40.00,EUR,Food,Shop A,,manual',
  '2026-11-21,3.00,USD,Software,Tool Co,,manual',
  '2026-10-15,999.00,EUR,Food,Old Shop,,manual',
  'not-a-date,1.00,EUR,Food,Bad Date,,manual',
  '2026-12-06,abc,EUR,Food,Bad Amount,,manual',
  '2026-12-07,1.234,EUR,Food,Too Precise,,manual',
].join('\n');

test('parseCents and formatCents are exact', () => {
  assert.equal(parseCents('0.10') + parseCents('0.20'), 30);
  assert.equal(parseCents('12.5'), 1250);
  assert.equal(parseCents('-5'), -500);
  for (const b of ['', 'abc', '1.234', '1,5', '1e3', '.5']) assert.equal(parseCents(b), null);
  assert.equal(formatCents(30), '0.30');
  assert.equal(formatCents(-5), '-0.05');
  assert.equal(formatCents(-500), '-5.00');
});

test('totals per month, currency and category; older month excluded; bad rows counted', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'expenses/transactions.csv': CSV });
    const d = loadExpenses(t.dataDir, '2026-12-09');
    assert.equal(d.bad, 3);
    assert.deepEqual(d.months.map((m) => m.key), ['2026-12', '2026-11']);
    const [dec, nov] = d.months;
    const eur = dec.totals.find((x) => x.currency === 'EUR');
    assert.equal(eur.total, 10 + 20 - 500 + 1250);
    assert.deepEqual(eur.categories, [{ category: 'Food', total: -470 }, { category: 'Travel', total: 1250 }]);
    assert.equal(dec.totals.find((x) => x.currency === 'USD').total, 725);
    assert.equal(dec.rows.length, 5);
    assert.equal(nov.totals.find((x) => x.currency === 'EUR').total, 4000);
    assert.equal(nov.totals.find((x) => x.currency === 'USD').total, 300);
  } finally { t.cleanup(); }
});

test('page shows totals, bad row note, and recurring', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP });
  writeFiles(t.dataDir, {
    'expenses/transactions.csv': CSV,
    'expenses/recurring.md': '# Recurring\n\n- Phone plan, 10 EUR monthly\n',
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/expenses');
    assert.equal(r.status, 200);
    assert.match(r.body, /spent 7\.80 EUR, plus 1 row waiting for a rate/);
    assert.match(r.body, /3 rows could not be read/);
    assert.match(r.body, /ticket, return/);
    assert.match(r.body, /Rate needed/);
    assert.match((await get(app.port, '/expenses?month=2026-11')).body, /spent 40\.00 EUR, plus 1 row waiting/);
    assert.doesNotMatch(r.body, /Phase 4/);
    assert.doesNotMatch(r.body, /Old Shop|Bad Date/);
  } finally { await app.close(); t.cleanup(); }
});

test('markup in a merchant is escaped', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD + '2026-12-01,1.00,EUR,Food,<script>x</script>,,manual\n' });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const b = (await get(app.port, '/expenses')).body;
    assert.match(b, /&lt;script&gt;x/);
    assert.doesNotMatch(b, /<script>x/);
  } finally { await app.close(); t.cleanup(); }
});

test('missing files show friendly empty states; empty months too', async () => {
  const app = await startApp();
  try {
    const r = await get(app.port, '/expenses');
    assert.equal(r.status, 200);
    assert.match(r.body, /No expenses yet/);
    assert.match((await get(app.port, '/expenses/bills')).body, /No recurring bills yet/);
  } finally { await app.close(); }
  const t = makeTemp();
  writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD });
  const app2 = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const b = (await get(app2.port, '/expenses')).body;
    assert.match(b, /No expenses yet/);
  } finally { await app2.close(); t.cleanup(); }
});

test('January looks back to December of the year before', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD + '2026-12-31,2.00,EUR,Food,A,,manual\n2027-01-02,1.00,EUR,Food,B,,manual\n' });
    const d = loadExpenses(t.dataDir, '2027-01-10');
    assert.deepEqual(d.months.map((m) => m.key), ['2027-01', '2026-12']);
    assert.equal(d.months[1].totals[0].total, 200);
  } finally { t.cleanup(); }
});

test('a stray quote keeps earlier totals right and counts the lost lines as bad', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD
      + '2026-12-01,10.00,EUR,Food,Shop A,,manual\n'
      + '2026-12-02,5.00,EUR,Food,"Shop B,,manual\n'
      + '2026-12-03,1.00,EUR,Food,Shop C,,manual\n' });
    const d = loadExpenses(t.dataDir, '2026-12-09');
    assert.equal(d.bad, 2);
    assert.equal(d.months[0].rows.length, 1);
    assert.equal(d.months[0].totals[0].total, 1000);
  } finally { t.cleanup(); }
});

test('a quote in the middle of a field is literal and the row counts', () => {
  const t = makeTemp();
  try {
    writeFiles(t.dataDir, { 'expenses/transactions.csv': HEAD + '2026-12-01,10.00,EUR,Food,5" pizza,,manual\n' });
    const d = loadExpenses(t.dataDir, '2026-12-09');
    assert.equal(d.bad, 0);
    assert.equal(d.months[0].rows[0].merchant, '5" pizza');
  } finally { t.cleanup(); }
});

test('a file over 5 MB shows the too-big note and the page still renders', async () => {
  const t = makeTemp();
  writeFiles(t.dataDir, {
    'expenses/transactions.csv': HEAD + 'x'.repeat(5 * 1024 * 1024 + 10),
    'expenses/recurring.md': '- Phone plan\n',
  });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/expenses');
    assert.equal(r.status, 200);
    assert.match(r.body, /too big to show/);
    assert.match(r.body, /transactions\.csv/);
  } finally { await app.close(); t.cleanup(); }
});

test('mask: the month line and every amount are marked', async () => {
  const t = makeTemp();
  writeFiles(t.rootDir, { 'project/PROJECT-MAP.md': MAP });
  writeFiles(t.dataDir, { 'expenses/transactions.csv': CSV });
  const app = await startApp({ dataDir: t.dataDir, rootDir: t.rootDir });
  try {
    const r = await get(app.port, '/expenses');
    assert.match(r.body, /<span class="sens"><span>December 2026: spent 7\.80 EUR/);
    assert.match(r.body, /<span class="tx-amount"><span class="sens"><span>12\.50 EUR<\/span><\/span><\/span>/);
  } finally { await app.close(); }
});
