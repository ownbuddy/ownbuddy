// Money owed between the founder and the people in Friends & family: {DATA}/expenses/owed.csv, one row per event:
// date,person,amount,currency,direction,note,kind,how. person is a people id; amount is positive; direction says which
// way the row pushes the balance: they_owe (the person owes me more, or I paid them back) or i_owe (I owe more, or they
// paid me back). kind is lend, borrow, split or payment; how is how a payment was made (bank, cash, paypal, upi).
// Balances are computed from the rows, never stored, and each currency stays separate.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { parseCsv } from '../csv.mjs';
import { writeData, csvField, unguarded } from './table-write.mjs';
import { csvCents, formatCents, CURRENCY } from './money.mjs';

export const OWED_COLS = Object.freeze(['date', 'person', 'amount', 'currency', 'direction', 'note', 'kind', 'how']);
export const KINDS = Object.freeze(['lend', 'borrow', 'split', 'payment']);
export const HOWS_PAID = Object.freeze([['bank', 'Bank transfer'], ['cash', 'Cash'], ['paypal', 'PayPal'], ['upi', 'UPI'], ['other', 'Other']]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

export function parseOwed(text) {
  return parseCsv(text ?? '').map((r) => ({
    date: r.date, person: String(r.person ?? '').trim(), cents: csvCents(r.amount), currency: String(r.currency ?? '').trim().toUpperCase(),
    direction: r.direction, note: unguarded(r.note).trim(), kind: KINDS.includes(r.kind) ? r.kind : 'lend', how: String(r.how ?? '').trim(),
  })).filter((r) => DAY.test(r.date ?? '') && ID.test(r.person) && r.cents > 0 && CURRENCY.test(r.currency) && ['they_owe', 'i_owe'].includes(r.direction));
}
export const loadOwed = (dataDir) => parseOwed(readData(join(dataDir, 'expenses', 'owed.csv')));
export function addOwed(dataDir, list) {
  const text = readData(join(dataDir, 'expenses', 'owed.csv'));
  const lines = list.map((r) => [r.date, r.person, formatCents(r.cents), r.currency, r.direction, String(r.note ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200), r.kind, r.how ?? ''].map(csvField).join(','));
  const head = text && text.trim() ? text.replace(/\n*$/, '\n') : `${OWED_COLS.join(',')}\n`;
  writeData(dataDir, ['expenses', 'owed.csv'], `${head}${lines.join('\n')}\n`);
}

// balances(rows) -> Map(person -> Map(currency -> cents)); positive: they owe me, negative: I owe them. Zero is dropped.
export function balances(rows) {
  const out = new Map();
  for (const r of rows) {
    const p = out.get(r.person) ?? new Map();
    p.set(r.currency, (p.get(r.currency) ?? 0) + (r.direction === 'they_owe' ? r.cents : -r.cents));
    out.set(r.person, p);
  }
  for (const [k, p] of out) { for (const [c, v] of p) if (v === 0) p.delete(c); if (!p.size) out.delete(k); }
  return out;
}
// The totals across people, per currency: { owedToMe: Map, iOwe: Map }.
export function totals(bal) {
  const owedToMe = new Map(); const iOwe = new Map();
  for (const p of bal.values()) for (const [c, v] of p) { const m = v > 0 ? owedToMe : iOwe; m.set(c, (m.get(c) ?? 0) + Math.abs(v)); }
  return { owedToMe, iOwe };
}

// Splits a bill of `cents` between me and others. how: equal | exact | percent; parts: one number per person, me first
// (cents for exact, hundredths of a percent for percent). Returns [cents per person, me first] adding up to the bill,
// or throws Error with a plain sentence. Equal and percent give the odd cents to the first people.
export function splitBill(cents, how, n, parts = []) {
  if (!Number.isInteger(cents) || cents <= 0) throw new Error('Type the amount of the bill.');
  if (!Number.isInteger(n) || n < 2 || n > 20) throw new Error('Pick at least one other person.');
  if (how === 'equal') {
    const base = Math.floor(cents / n);
    return Array.from({ length: n }, (_, i) => base + (i < cents - base * n ? 1 : 0));
  }
  if (parts.length !== n || parts.some((x) => !Number.isInteger(x) || x < 0)) throw new Error('Fill in a share for everyone.');
  if (how === 'exact') {
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum !== cents) throw new Error(`The shares add up to ${formatCents(sum)}, the bill is ${formatCents(cents)}.`);
    return parts;
  }
  if (how === 'percent') {
    const sum = parts.reduce((a, b) => a + b, 0);
    if (sum !== 10000) throw new Error(`The percentages add up to ${(sum / 100).toString()}%, they must add up to 100%.`);
    const raw = parts.map((p) => (cents * p) / 10000);
    const out = raw.map(Math.floor);
    let left = cents - out.reduce((a, b) => a + b, 0);
    const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [, i] of order) { if (!left) break; out[i] += 1; left -= 1; }
    return out;
  }
  throw new Error('Pick how to split.');
}
// Only the saved names that the typed words mention go to Claude: a name matches when one of its words (3+ letters) is there.
export const namesIn = (text, names) => { const t = String(text ?? '').toLowerCase(); return names.filter((n) => n.toLowerCase().split(/\s+/).some((w) => w.length > 2 && t.includes(w))).slice(0, 20); };
