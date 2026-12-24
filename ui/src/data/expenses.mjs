// Expenses data: reads {DATA}/expenses/transactions.csv and recurring.md. Read only.
// Money is summed in integer cents, never floats.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { parseCsvDetailed } from '../csv.mjs';
import { monthKey, prevMonth } from '../dates.mjs';

// "12.5" -> 1250, "-3.00" -> -300, "0.10" -> 10. null when not a plain amount.
export function parseCents(text) {
  const m = /^(-)?(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const cents = +m[2] * 100 + +((m[3] ?? '').padEnd(2, '0') || 0);
  return m[1] ? -cents : cents;
}

// 1250 -> "12.50", -5 -> "-0.05"
export function formatCents(cents) {
  const sign = cents < 0 ? '-' : '';
  const a = Math.abs(cents);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

// Returns { missing, months: [{ key, rows, totals: [{currency, total, categories:[{category,total}]}] }], bad }.
// bad counts unreadable rows plus lines lost to a quote that never closes. Throws FileTooBigError when the file is over 5 MB.
// Months are this month and last month. Older and future months are left out.
export function loadExpenses(dataDir, today) {
  const dir = join(dataDir, 'expenses');
  const csv = readData(join(dir, 'transactions.csv'));
  const thisKey = monthKey(today);
  const keys = [thisKey, prevMonth(thisKey)].filter(Boolean);
  const byMonth = new Map(keys.map((k) => [k, []]));
  let bad = 0;
  if (csv !== null) {
    const parsed = parseCsvDetailed(csv);
    bad += parsed.bad;
    for (const r of parsed.rows) {
      const key = /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? monthKey(r.date) : null;
      const cents = parseCents(r.amount);
      const currency = String(r.currency ?? '').toUpperCase();
      if (!key || cents === null || !/^[A-Z]{3}$/.test(currency)) { bad++; continue; }
      if (!byMonth.has(key)) continue;
      byMonth.get(key).push({
        date: r.date, cents, currency, category: r.category || 'Uncategorised',
        merchant: r.merchant, note: r.note,
      });
    }
  }
  const months = keys.map((key) => {
    const rows = byMonth.get(key).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const cur = new Map();
    for (const r of rows) {
      if (!cur.has(r.currency)) cur.set(r.currency, { total: 0, cats: new Map() });
      const c = cur.get(r.currency);
      c.total += r.cents;
      c.cats.set(r.category, (c.cats.get(r.category) ?? 0) + r.cents);
    }
    const totals = [...cur.keys()].sort().map((currency) => ({
      currency, total: cur.get(currency).total,
      categories: [...cur.get(currency).cats].sort((a, b) => a[0].localeCompare(b[0])).map(([category, total]) => ({ category, total })),
    }));
    return { key, rows, totals };
  });
  return { missing: csv === null, months, bad };
}

// recurring.md text, or null when missing. Throws FileTooBigError when over 5 MB.
export function loadRecurring(dataDir) {
  return readData(join(dataDir, 'expenses', 'recurring.md'));
}
