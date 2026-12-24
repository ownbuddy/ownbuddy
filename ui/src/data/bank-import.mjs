// Bank CSV import: read a bank export (comma or semicolon, UTF-8 or Latin-1, German or English numbers and dates),
// guess the date, amount, merchant and currency columns, and turn the rows into expenses. Spending is the negative rows
// when the file has any; positive rows are then income and skipped. Rows already saved (same day, amount, currency and
// merchant) are skipped and counted. Nothing from the file runs; it is only read as text.
import { parseCents, CURRENCY } from './money.mjs';

export const MAX_IMPORT = 2 * 1024 * 1024;
export const IMPORT_NAME = /^import-\d{8}-[0-9a-f]{8}\.csv$/;

// Text of an uploaded file: UTF-8, or Latin-1 when UTF-8 does not fit (many German banks).
// A picture or another program's file that was only named .csv has zero bytes in it; text has none (UTF-16 text starts with a mark).
export const isText = (buf) => !buf.includes(0) || /^(?:\xff\xfe|\xfe\xff)/.test(buf.toString('latin1', 0, 2));
export function decode(buf) {
  const u = buf.toString('utf8');
  return (u.includes('\uFFFD') ? buf.toString('latin1') : u).replace(/^\uFEFF/, '');
}

// Splits CSV text into rows of cells, with quotes. The delimiter is the one most used in the first lines.
export function splitCsv(text) {
  const head = text.split(/\r?\n/).slice(0, 5).join('\n');
  const delim = (head.match(/;/g) ?? []).length > (head.match(/,/g) ?? []).length ? ';' : (head.match(/\t/g) ?? []).length > (head.match(/,/g) ?? []).length ? '\t' : ',';
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i += 1; } else if (c === '"') q = false; else cur += c; continue; }
    if (c === '"' && cur === '') q = true;
    else if (c === delim) { row.push(cur.trim()); cur = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cur.trim()); cur = '';
      if (row.some((x) => x)) rows.push(row);
      row = [];
    } else cur += c;
    if (rows.length > 20000) break;
  }
  row.push(cur.trim());
  if (row.some((x) => x)) rows.push(row);
  return rows;
}

// "05.12.2026", "5.12.26", "2026-12-05", "05/12/2026" -> "2026-12-05"; null when not a date.
export function dayOf(s) {
  const t = String(s ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  let y; let mo; let d;
  if (m) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(t))) { [, d, mo, y] = m; if (y.length === 2) y = `20${y}`; } else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
}

// The header row (the first row of 3 or more cells, with no date, followed by a row as wide that has a date) and a guess per column.
export function readBank(text) {
  const rows = splitCsv(text);
  let h = rows.findIndex((r, i) => r.length >= 3 && !r.some((c) => dayOf(c)) && rows[i + 1]?.length === r.length && rows[i + 1].some((c) => dayOf(c)));
  if (h < 0) h = 0;
  const headers = (rows[h] ?? []).map((c, i) => c || `Column ${i + 1}`);
  const body = rows.slice(h + 1).filter((r) => r.length >= Math.min(3, headers.length));
  const find = (words, test) => {
    const byName = headers.findIndex((x) => words.some((w) => x.toLowerCase().includes(w)));
    if (byName >= 0) return byName;
    return headers.findIndex((_, i) => body.slice(0, 10).filter((r) => test(r[i])).length >= Math.min(3, body.length));
  };
  const guess = {
    date: find(['buchungstag', 'buchungsdatum', 'datum', 'date', 'valuta'], (c) => dayOf(c)),
    amount: find(['betrag', 'amount', 'umsatz', 'value'], (c) => parseCents(c) !== null && /[.,]\d{2}$/.test(String(c ?? '').trim())),
    merchant: find(['empfänger', 'empfaenger', 'zahlungsempfänger', 'auftraggeber', 'beguenstigter', 'begünstigter', 'name', 'payee', 'merchant', 'description', 'verwendungszweck'], () => false),
    currency: find(['währung', 'waehrung', 'currency'], (c) => CURRENCY.test(String(c ?? '').trim())),
  };
  return { headers, body, guess };
}

// The expenses of a mapped bank file: { rows: [{ date, cents, currency, merchant, note }], income, bad }.
export function bankRows({ body }, map, fallbackCurrency) {
  const parsed = body.map((r) => ({ date: dayOf(r[map.date]), cents: parseCents(r[map.amount]), merchant: String(r[map.merchant] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), currency: map.currency >= 0 && CURRENCY.test(String(r[map.currency] ?? '').trim().toUpperCase()) ? String(r[map.currency]).trim().toUpperCase() : fallbackCurrency }));
  const ok = parsed.filter((r) => r.date && r.cents !== null && r.cents !== 0);
  const negatives = ok.some((r) => r.cents < 0);
  const rows = ok.filter((r) => !negatives || r.cents < 0).map((r) => ({ ...r, cents: Math.abs(r.cents) }));
  return { rows, income: ok.length - rows.length, bad: parsed.length - ok.length };
}
