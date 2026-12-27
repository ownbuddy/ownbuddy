// Exchange rates for the Expenses tab: the ECB daily euro reference rates (free to reuse with the ECB named as the
// source; the Gulf currencies fixed to the US dollar go through the dollar rate), cached in {DATA}/expenses/rates.csv (date,currency,per_eur). A purchase day with no rate (a weekend or a
// holiday) uses the last business day before it. The only network call of the tab is fetchEcb: it asks the ECB data
// API for a few days of rates of one or more currency codes and sends nothing else (no amounts, no names).
import { join } from 'node:path';
import { get } from 'node:https';
import { readData } from '../files.mjs';
import { addDays } from '../dates.mjs';
import { writeData } from './table-write.mjs';
import { ECB_CURRENCIES } from './money.mjs';
import { logWords } from '../phone/request.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOST = 'data-api.ecb.europa.eu';
const LOOKBACK = 10; // days before the purchase day searched for the last business day
const MAX_BODY = 512 * 1024;

export function readRates(dataDir) {
  const text = readData(join(dataDir, 'expenses', 'rates.csv')) ?? '';
  const out = new Map(); // `${cur} ${date}` -> per_eur (number)
  for (const l of text.split('\n').slice(1)) {
    const [date, cur, v] = l.split(',');
    const n = Number(v);
    if (DAY.test(date) && /^[A-Z]{3}$/.test(cur) && n > 0 && Number.isFinite(n)) out.set(`${cur} ${date}`, n);
  }
  return out;
}
function writeRates(dataDir, map) {
  const rows = [...map].map(([k, v]) => { const [cur, date] = k.split(' '); return `${date},${cur},${v}`; }).sort();
  writeData(dataDir, ['expenses', 'rates.csv'], `date,currency,per_eur\n${rows.slice(-200000).join('\n')}\n`);
}

// The ECB rate (units per 1 EUR) of cur on day, or of the last business day before it: { perEur, date } or null.
// Currencies the ECB does not publish but that are fixed to the US dollar by their central bank (units per 1 USD).
export const PEGS = Object.freeze({ AED: 3.6725, SAR: 3.75, QAR: 3.64, OMR: 0.3845, BHD: 0.376, JOD: 0.709 });
const ecbOf = (c) => (Object.hasOwn(PEGS, c) ? 'USD' : c);
export const hasRateSource = (c) => c === 'EUR' || ECB_CURRENCIES.includes(ecbOf(c));
export function rateOn(rates, cur, day) {
  if (cur === 'EUR') return { perEur: 1, date: day };
  if (Object.hasOwn(PEGS, cur)) { const u = rateOn(rates, 'USD', day); return u ? { perEur: u.perEur * PEGS[cur], date: u.date } : null; }
  for (let i = 0; i <= LOOKBACK; i += 1) {
    const d = addDays(day, -i);
    if (rates.has(`${cur} ${d}`)) return { perEur: rates.get(`${cur} ${d}`), date: d };
  }
  return null;
}

// convert(rates, cents, cur, home, day) -> { rate: '0.248200' (1 cur = rate home), rateDate, homeCents } or null when a
// rate is missing. The same currency gives rate 1.
export function convert(rates, cents, cur, home, day) {
  if (cur === home) return { rate: '1', rateDate: day, homeCents: cents };
  const a = rateOn(rates, cur, day);
  const b = rateOn(rates, home, day);
  if (!a || !b) return null;
  const r = b.perEur / a.perEur;
  return { rate: r.toPrecision(6).replace(/\.?0+$/, ''), rateDate: a.date < b.date ? a.date : b.date, homeCents: Math.round(cents * r) };
}
// The home amount from a rate typed by hand ("1 cur = rate home").
export const byRate = (cents, rate) => Math.round(cents * Number(rate));

// The real fetch: GET /service/data/EXR/D.<CUR+CUR>.EUR.SP00.A?startPeriod&endPeriod&format=csvdata on the ECB data API host
export function fetchEcb(curs, start, end, { timeoutMs = 6000 } = {}) {
  const list = [...new Set(curs)].filter((c) => c !== 'EUR' && ECB_CURRENCIES.includes(c));
  if (!list.length || !DAY.test(start) || !DAY.test(end)) return Promise.resolve('');
  const path = `/service/data/EXR/D.${list.join('+')}.EUR.SP00.A?startPeriod=${start}&endPeriod=${end}&format=csvdata`;
  return new Promise((ok, fail) => {
    const req = get({ host: HOST, path, headers: { Accept: 'text/csv' }, timeout: timeoutMs }, (res) => {
      if (res.statusCode === 404) { res.resume(); ok(''); return; } // no data in that window
      if (res.statusCode !== 200) { res.resume(); fail(new Error(`ECB answered ${res.statusCode}`)); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > MAX_BODY) { req.destroy(); fail(new Error('ECB answer too big')); } });
      res.on('end', () => ok(body));
    });
    req.on('timeout', () => req.destroy(new Error('ECB did not answer in time')));
    req.on('error', fail);
  });
}

// Reads the ECB CSV answer: [{ cur, date, perEur }].
export function parseEcb(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const head = (lines[0] ?? '').split(',');
  const ci = head.indexOf('CURRENCY'); const di = head.indexOf('TIME_PERIOD'); const vi = head.indexOf('OBS_VALUE');
  if (ci < 0 || di < 0 || vi < 0) return [];
  return lines.slice(1).map((l) => l.split(',')).map((c) => ({ cur: c[ci], date: c[di], perEur: Number(c[vi]) }))
    .filter((x) => /^[A-Z]{3}$/.test(x.cur) && DAY.test(x.date) && x.perEur > 0 && Number.isFinite(x.perEur));
}

// The last weekday on or before day (the ECB publishes Monday to Friday).
export function lastWeekday(day) {
  let d = day;
  while ([0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) d = addDays(d, -1);
  return d;
}
// A cached rate is good enough when it is of the last weekday, or when that day was asked for already (a holiday).
const fresh = (rates, c, day) => { const r = rateOn(rates, c, day); return !!r && (r.date >= lastWeekday(day) || rates.has(`${c} ${lastWeekday(day)} none`)); };

// ensureRates(dataDir, needs: [{ cur, day }], home, fetchText) -> the rates map, with what was missing fetched and saved.
// Never throws: offline or an ECB error leaves the missing rates missing ("rate needed").
export async function ensureRates(dataDir, needs, home, fetchText = fetchEcb) {
  const rates = readRates(dataDir);
  const missing = needs.flatMap(({ cur, day }) => [cur, home].map(ecbOf).filter((c) => c !== 'EUR' && ECB_CURRENCIES.includes(c) && !fresh(rates, c, day)).map((c) => ({ c, day })));
  if (!missing.length) return rates;
  const days = missing.map((m) => m.day).sort();
  try {
    const text = await fetchText(missing.map((m) => m.c), addDays(days[0], -LOOKBACK), days.at(-1));
    const got = parseEcb(text);
    for (const x of got) rates.set(`${x.cur} ${x.date}`, x.perEur);
    if (got.length) writeRates(dataDir, rates);
    for (const m of missing) if (!fresh(rates, m.c, m.day)) rates.set(`${m.c} ${lastWeekday(m.day)} none`, 0); // asked once this run
  } catch (err) {
    console.error(`ownbuddy ui: rates not fetched: ${logWords(err)}`);
  }
  return rates;
}
