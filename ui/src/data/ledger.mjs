// The expenses ledger: {DATA}/expenses/transactions.csv. Columns date,amount,currency,category,merchant,note,source, plus
// home_amount,home_currency,rate,rate_date for a row in another currency (the amount in the home currency, "1 currency = rate home"
// and the day of that rate). Other columns are kept as found. Unreadable rows are kept and counted, never in a total.
// Each row has an id made from its text and place, so an edit or delete of a row that changed since the page was read
// is refused. Money is integer cents.
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readData } from '../files.mjs';
import { parseCsv } from '../csv.mjs';
import { monthKey } from '../dates.mjs';
import { writeData, csvField, unguarded } from './table-write.mjs';
import { csvCents, formatCents, CURRENCY } from './money.mjs';

export const COLS = Object.freeze(['date', 'amount', 'currency', 'category', 'merchant', 'note', 'source', 'home_amount', 'home_currency', 'rate', 'rate_date']);
export const ROW_ID = '[0-9a-f]{10}';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const clip = (s, n) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);

// A row object from one CSV record. ok: false when date, amount or currency cannot be read.
function rowOf(rec, home) {
  const cents = csvCents(rec.amount);
  const currency = String(rec.currency ?? '').trim().toUpperCase();
  const ok = DAY.test(rec.date ?? '') && cents !== null && CURRENCY.test(currency);
  const hc = csvCents(rec.home_amount);
  const homeCents = !ok ? null : currency === home ? cents : String(rec.home_currency ?? '').trim().toUpperCase() === home ? hc : null;
  return { rec, ok, date: rec.date, cents, currency, category: String(rec.category ?? '').trim(), merchant: unguarded(rec.merchant).trim(), note: unguarded(rec.note).trim(), source: String(rec.source ?? '').trim(), homeCents, rate: String(rec.rate ?? '').trim(), rateDate: DAY.test(rec.rate_date ?? '') ? rec.rate_date : '' };
}

// loadLedger(dataDir, home) -> { found, extra: [column names], rows: [row], bad }. Throws FileTooBigError over 5 MB.
export function loadLedger(dataDir, home = 'EUR') {
  const text = readData(join(dataDir, 'expenses', 'transactions.csv'));
  const recs = text === null ? [] : parseCsv(text);
  const first = String(text ?? '').split(/\r?\n/, 1)[0].replace(/^\uFEFF/, '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  const extra = first.filter((h) => !COLS.includes(h));
  const seen = new Map();
  const rows = recs.map((rec) => {
    const r = rowOf(rec, home);
    const key = JSON.stringify([...COLS, ...extra].map((c) => rec[c] ?? ''));
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, id: createHash('sha1').update(`${key}#${n}`).digest('hex').slice(0, 10) };
  });
  return { found: text !== null, extra, rows, bad: rows.filter((r) => !r.ok).length };
}

const recOf = (r) => {
  const has = r.ok && r.currency !== r.home && r.homeCents !== null && r.homeCents !== undefined;
  return {
    ...r.rec, date: r.date, amount: r.ok ? formatCents(r.cents) : r.rec.amount, currency: r.currency, category: r.category, merchant: r.merchant, note: r.note, source: r.source,
    // a row not converted to this home currency keeps what it had (for example the amount in an earlier home currency)
    home_amount: has ? formatCents(r.homeCents) : r.currency === r.home ? '' : r.rec.home_amount ?? '',
    home_currency: has ? r.home : r.currency === r.home ? '' : r.rec.home_currency ?? '',
    rate: has ? r.rate ?? '' : r.currency === r.home ? '' : r.rec.rate ?? '', rate_date: has ? r.rateDate ?? '' : r.currency === r.home ? '' : r.rec.rate_date ?? '',
  };
};
export function serializeLedger(ledger, home) {
  const cols = [...COLS, ...ledger.extra];
  const lines = ledger.rows.map((r) => {
    const rec = r.ok ? recOf({ ...r, home }) : r.rec;
    return cols.map((c) => csvField(rec[c] ?? '')).join(',');
  });
  return `${cols.join(',')}\n${lines.join('\n')}${lines.length ? '\n' : ''}`;
}
export function changeLedger(dataDir, home, fn) {
  const ledger = loadLedger(dataDir, home);
  const out = fn(ledger);
  writeData(dataDir, ['expenses', 'transactions.csv'], serializeLedger(ledger, home));
  return out;
}
export const findRow = (ledger, id) => ledger.rows.find((r) => r.id === id && r.ok) ?? null;
// The edit form shows the saved bank amount, which belongs to the old amount: once the amount or the currency changes, only a newly typed one counts.
export const chargedFor = (was, now, charged) => (was && was.homeCents !== null && charged === Math.abs(was.homeCents)
  && (Math.abs(was.cents) !== Math.abs(now.cents) || was.currency !== now.currency) ? null : charged);

// A new row from checked values: { date, cents, currency, category, merchant, note, source, homeCents, rate, rateDate }.
export function newRow(v) {
  return { rec: {}, ok: true, id: '', date: v.date, cents: v.cents, currency: v.currency, category: v.category, merchant: clip(v.merchant, 120), note: clip(v.note, 300), source: clip(v.source || 'manual', 120), homeCents: v.homeCents ?? null, rate: v.rate ?? '', rateDate: v.rateDate ?? '' };
}

// Same day, same amount and currency, same merchant (case and spaces ignored): already saved.
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
export const sameRow = (a, b) => a.date === b.date && a.cents === b.cents && a.currency === b.currency && norm(a.merchant) === norm(b.merchant);
export const isDuplicate = (rows, r) => rows.some((x) => x.ok && sameRow(x, r));
// The rows of a bank file: true for each one that is saved already. Two equal lines in a file are two payments, so the
// second one counts as saved only when two are saved.
export const savedAlready = (rows, list) => list.map((r, i) => rows.filter((x) => x.ok && sameRow(x, r)).length > list.slice(0, i).filter((x) => sameRow(x, r)).length);

// The amount of a row in the home currency (null when the rate is still needed).
export const homeOf = (r, home) => (r.currency === home ? r.cents : r.homeCents ?? null);

// month(rows, key, home) -> { rows (newest first), spent, byCat: Map(key -> cents), needRate, uncategorised }
export function month(rows, key, home) {
  const list = rows.filter((r) => r.ok && monthKey(r.date) === key).sort((a, b) => b.date.localeCompare(a.date));
  const byCat = new Map();
  let spent = 0; let needRate = 0;
  for (const r of list) {
    const h = homeOf(r, home);
    if (h === null) { needRate += 1; continue; }
    spent += h;
    const c = r.category || 'uncategorised';
    byCat.set(c, (byCat.get(c) ?? 0) + h);
  }
  return { key, rows: list, spent, byCat, needRate, uncategorised: list.filter((r) => !r.category || r.category === 'uncategorised').length };
}
// Rows that need a category (from a bank import, or typed without one).
export const needsCategory = (rows) => rows.filter((r) => r.ok && (!r.category || r.category.toLowerCase() === 'uncategorised'));
// Rows still waiting for a rate.
export const needsRate = (rows, home) => rows.filter((r) => r.ok && r.currency !== home && r.homeCents === null);
