// Recurring bills: {DATA}/expenses/recurring.md, one table: | Id | Name | Amount | Currency | Every | Next | Category |.
// The older table (Name, Amount, Currency, Day of month, Account, Notes) still reads: every month, next on that day.
// The app writes the new table the first time it saves. Each bill's next date also shows in Reminders.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { tables, clean } from '../md.mjs';
import { addDays } from '../dates.mjs';
import { writeData, cellText } from './table-write.mjs';
import { parseCents, formatCents, CURRENCY } from './money.mjs';
import { slugOf } from './people-book.mjs';

export const EVERY = Object.freeze([['month', 'Monthly'], ['quarter', 'Every 3 months'], ['year', 'Yearly'], ['week', 'Weekly']]);
export const BILL_ID = '[a-z0-9][a-z0-9-]{0,40}';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HEAD = '| Id | Name | Amount | Currency | Every | Next | Category | Day of month |\n|---|---|---|---|---|---|---|---|\n';

// The day after `date` moved on by one period. Month ends stay inside the month (31 Jan -> 28 Feb).
// `day` is the bill's own day: a bill on the 31st goes to 28 Feb and then back to 31 Mar.
export function advance(date, every, day = 0) {
  if (every === 'week') return addDays(date, 7);
  const n = every === 'year' ? 12 : every === 'quarter' ? 3 : 1;
  const [y, m, dd] = date.split('-').map(Number);
  const d = addDays(date, 1).slice(8) === '01' ? Math.max(dd, day) : dd;
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
// The next date on day-of-month `day`, today or later.
function nextOnDay(day, today) {
  const [y, m] = today.split('-').map(Number);
  const pick = (yy, mm) => { const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate(); return `${yy}-${String(mm).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`; };
  const a = pick(y, m);
  return a >= today ? a : pick(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
}

export function parseBills(text, today) {
  const t = tables(text ?? '')[0];
  if (!t) return [];
  const ids = new Set();
  return t.rows.map((raw) => {
    const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [clean(k).toLowerCase(), clean(v)]));
    const cents = parseCents(String(r.amount ?? '').replace(/[^\d.,-]/g, ''));
    const every = EVERY.some(([k]) => k === r.every) ? r.every : 'month';
    const day = Number.parseInt(r['day of month'], 10);
    const next = DAY.test(r.next ?? '') ? r.next : day >= 1 && day <= 31 ? nextOnDay(day, today) : '';
    let id = /^[a-z0-9][a-z0-9-]{0,40}$/.test(r.id ?? '') ? r.id : slugOf(r.name) || 'bill';
    if (ids.has(id)) { let n = 2; while (ids.has(`${id}-${n}`)) n += 1; id = `${id}-${n}`; }
    ids.add(id);
    const currency = String(r.currency ?? '').toUpperCase();
    return { id, name: r.name ?? '', cents, currency: CURRENCY.test(currency) ? currency : 'EUR', every, next, category: r.category ?? '', day: day >= 1 && day <= 31 ? day : 0 };
  }).filter((b) => b.name);
}
export function serializeBills(bills) {
  return `# Recurring bills\n\n${HEAD}${bills.map((b) => `| ${[b.id, b.name, b.cents === null ? '' : formatCents(b.cents), b.currency, b.every, b.next, b.category, b.day || ''].map((x) => cellText(x, 120)).join(' | ')} |`).join('\n')}\n`;
}
export const loadBills = (dataDir, today) => parseBills(readData(join(dataDir, 'expenses', 'recurring.md')), today);
export function changeBills(dataDir, today, fn) {
  const bills = loadBills(dataDir, today);
  const out = fn(bills);
  writeData(dataDir, ['expenses', 'recurring.md'], serializeBills(bills));
  return out;
}
export const sameBill = (a, b) => a.name.toLowerCase() === b.name.toLowerCase() && a.cents === b.cents && a.currency === b.currency && a.next === b.next;
export const newBillId = (bills, name) => {
  const base = slugOf(name) || 'bill';
  let id = base; let n = 2;
  while (bills.some((b) => b.id === id)) { id = `${base}-${n}`; n += 1; }
  return id;
};
// Bills due from today to the end of the month: { count, cents per currency }.
export function leftThisMonth(bills, today) {
  const end = `${today.slice(0, 7)}-31`;
  return bills.filter((b) => b.next && b.next <= end);
}
