// Expenses tab: money, rates (ECB, weekend fallback, the dollar-fixed dirham, the bank's own amount), the ledger,
// bank CSV import, bills and their reminders, receipts, Claude's result and the wiring. Made-up data only; the rate
// source is a stub, so no test goes to the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCents, csvCents, categoryFor, addRule, parseCategories, serializeCategories } from '../src/data/money.mjs';
import { readRates, rateOn, convert, ensureRates, parseEcb, lastWeekday } from '../src/data/rates.mjs';
import { loadLedger, month, needsCategory } from '../src/data/ledger.mjs';
import { readBank, bankRows, dayOf, decode } from '../src/data/bank-import.mjs';
import { parseBills, advance } from '../src/data/bills.mjs';
import { looksReal, saveReceipt } from '../src/data/receipt-files.mjs';
import { parseExpenseResult } from '../src/run/run-kinds/expense-ask.mjs';
import { createExpensesWiring } from '../src/expenses-wiring.mjs';
import { renderEdit } from '../src/pages/expense-list.mjs';
import { render as overview } from '../src/pages/expenses.mjs';
import { renderAsk } from '../src/pages/expense-claude.mjs';
import { ALL_ON } from '../src/modules.mjs';

const TODAY = '2026-12-19';
const RUN = '20261219-100000-abcdef01';
const HEAD = 'date,amount,currency,category,merchant,note,source\n';
const tmp = () => mkdtempSync(join(tmpdir(), 'exp-'));
const html = (x) => (x && x.__html !== undefined ? x.__html : String(x));
// ECB answer: USD 1.08 on Friday 11 Dec, 1.10 on Monday 14 Dec, INR 90 on 11 Dec.
const ECB = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-11,1.08\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-12-14,1.10\nEXR.D.INR.EUR.SP00.A,D,INR,EUR,SP00,A,2026-12-11,90\n';

function fakeRuns(list = []) {
  const files = {};
  return { list: () => list, get: (id) => list.find((r) => r.id === id) ?? null, files, started: [], readFile: (id, name) => files[`${id}/${name}`] ?? null,
    start(kind, params) { const r = { id: '20261219-100100-abcdef02', kind, params, status: 'queued' }; list.push(r); this.started.push(r); return { ok: true, run: r }; } };
}
function setup({ csv = HEAD, runs = fakeRuns(), fetch = async () => ECB, ready = true, files = {} } = {}) {
  const d = tmp();
  mkdirSync(join(d, 'expenses'), { recursive: true });
  writeFileSync(join(d, 'expenses', 'transactions.csv'), csv);
  writeFileSync(join(d, 'expenses', 'categories.yml'), 'categories:\n  groceries: { match: [freshmart], budget: 300 }\n  eating_out: { match: [bakery] }\n  other: { match: [] }\n');
  for (const [k, v] of Object.entries(files)) { mkdirSync(join(d, k, '..'), { recursive: true }); writeFileSync(join(d, k), v); }
  const calls = [];
  const w = createExpensesWiring({ dataDir: d, rootDir: d, getRuns: () => runs, today: () => TODAY, modules: () => ALL_ON, claudeReady: () => ready, fetchRates: async (...a) => { calls.push(a); return fetch(...a); } });
  return { d, w, runs, calls };
}
async function post(w, path, fields, { multipart = null } = {}) {
  let buf; let type;
  if (multipart) {
    const B = 'XyZb0undary';
    const parts = [['csrf', 'tok'], ...Object.entries(fields)].map(([k, v]) => `--${B}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`);
    const fileParts = multipart.map(([name, filename, data]) => Buffer.concat([Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), data, Buffer.from('\r\n')]));
    buf = Buffer.concat([Buffer.from(parts.join('')), ...fileParts, Buffer.from(`--${B}--\r\n`)]);
    type = `multipart/form-data; boundary=${B}`;
  } else {
    const p = new URLSearchParams({ csrf: 'tok' });
    for (const [k, v] of Object.entries(fields)) for (const x of [].concat(v)) p.append(k, x);
    buf = Buffer.from(p.toString()); type = 'application/x-www-form-urlencoded';
  }
  const req = Readable.from([buf]);
  req.method = 'POST';
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': type, 'content-length': String(buf.length), cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  const out = {};
  const res = { writeHead: (s, h) => { out.status = s; out.location = h?.Location; }, end: () => {} };
  await w.handle(req, res, path, { csrf: 'tok', headers: {}, send: (s, t, text) => { out.status = s; out.text = text; }, page: (s, p) => { out.status = s; out.page = html(p.body); } });
  return out;
}
const rows = (d) => loadLedger(d, 'EUR').rows;
const ctxOf = (d, runs, extra = {}) => ({ dataDir: d, rootDir: d, today: TODAY, csrf: 'tok', runs, query: new URLSearchParams(extra.query ?? ''), params: extra.params ?? {}, modules: ALL_ON });

test('money: amounts in many spellings, the strict saved form, merchant rules (longest word wins)', () => {
  assert.equal(parseCents('1.234,56'), 123456);
  assert.equal(parseCents('-42,15'), -4215);
  assert.equal(parseCents('12.5'), 1250);
  for (const [t, c] of [['1.234.567,89', 123456789], ['1,00,000', 10000000], ['1,234,567', 123456700], ['1.234', 123400], ["1'234.50", 123450]]) assert.equal(parseCents(t), c, t);
  for (const t of ['1.2.3', '1.2,3', '1.234.56', '12,34,5', '0.125', '1234.567']) assert.equal(parseCents(t), null, t);
  assert.equal(csvCents('1.234'), null);
  assert.equal(csvCents('7.5'), 750);
  const cats = parseCategories('  groceries: { match: [mart], budget: 300 }\n  eating_out: { match: [freshmart cafe] }\n  other: { match: [] }');
  assert.equal(categoryFor(cats, 'FRESHMART CAFE Berlin'), 'eating_out');
  assert.equal(categoryFor(cats, 'Corner Mart'), 'groceries');
  assert.ok(addRule(cats, 'other', 'Corner Mart'));
  assert.equal(categoryFor(cats, 'corner mart'), 'other');
  assert.equal(parseCategories(serializeCategories(cats)).groceries.budget, 30000);
});

test('rates: the purchase day, a weekend uses Friday, the dirham goes through the dollar, a missing rate is null', () => {
  const r = new Map(parseEcb(ECB).map((x) => [`${x.cur} ${x.date}`, x.perEur]));
  assert.deepEqual(rateOn(r, 'USD', '2026-12-13'), { perEur: 1.08, date: '2026-12-11' }); // Sunday
  assert.equal(lastWeekday('2026-12-13'), '2026-12-11');
  const usd = convert(r, 1080, 'USD', 'EUR', '2026-12-14');
  assert.equal(usd.homeCents, 982);
  assert.equal(usd.rateDate, '2026-12-14');
  const aed = convert(r, 8500, 'AED', 'EUR', '2026-12-12'); // 85 AED, Saturday: 1 USD = 3.6725 AED
  assert.equal(aed.rateDate, '2026-12-11');
  assert.equal(aed.homeCents, Math.round(8500 / (1.08 * 3.6725)));
  assert.equal(convert(r, 100, 'INR', 'USD', '2026-12-11').homeCents, Math.round(100 * (1.08 / 90)));
  assert.equal(convert(r, 100, 'XYZ', 'EUR', '2026-12-11'), null);
});

test('rates: missing rates are fetched once and cached; offline leaves them missing and never throws', async () => {
  const d = tmp();
  const asked = [];
  let rates = await ensureRates(d, [{ cur: 'AED', day: '2026-12-14' }], 'EUR', async (curs, a, b) => { asked.push([curs, a, b]); return ECB; });
  assert.deepEqual(asked[0][0], ['USD']);
  assert.ok(readRates(d).has('USD 2026-12-14'));
  rates = await ensureRates(d, [{ cur: 'USD', day: '2026-12-14' }], 'EUR', async () => { throw new Error('should not ask'); });
  assert.ok(rates.has('USD 2026-12-14'));
  const off = await ensureRates(tmp(), [{ cur: 'GBP', day: '2026-12-14' }], 'EUR', async () => { throw new Error('offline'); });
  assert.equal(rateOn(off, 'GBP', '2026-12-14'), null);
});

test('add by hand: another currency gets the ECB rate of its day; the same row twice is refused unless asked', async () => {
  const { d, w } = setup();
  const f = { date: '2026-12-13', amount: '10.80', currency: 'USD', category: '', merchant: 'Diner NYC', note: '' };
  let out = await post(w, '/expenses/new', f);
  assert.equal(out.status, 303);
  const r = rows(d)[0];
  assert.deepEqual([r.cents, r.currency, r.homeCents, r.rate, r.rateDate], [1080, 'USD', 1000, '0.925926', '2026-12-11']);
  assert.match(readFileSync(join(d, 'expenses', 'transactions.csv'), 'utf8'), /10\.80,USD,,Diner NYC,,manual,10\.00,EUR,0\.925926,2026-12-11/);
  out = await post(w, '/expenses/new', f);
  assert.equal(out.status, 400);
  assert.match(out.page, /saved already/);
  assert.match(out.page, /Add it anyway/);
  out = await post(w, '/expenses/new', { ...f, again: '1' });
  assert.equal(out.status, 303);
  assert.equal(rows(d).length, 2);
});

test('add by hand: the merchant rules pick the category; offline gives "rate needed"; a bad amount re-shows the form', async () => {
  const { d, w } = setup({ fetch: async () => { throw new Error('offline'); } });
  await post(w, '/expenses/new', { date: '2026-12-18', amount: '12,50', currency: 'EUR', merchant: 'Bakery Sun' });
  await post(w, '/expenses/new', { date: '2026-12-18', amount: '30', currency: 'GBP', merchant: 'Pub' });
  const [a, b] = rows(d);
  assert.equal(a.category, 'eating_out');
  assert.equal(b.homeCents, null);
  const m = month(rows(d), '2026-12', 'EUR');
  assert.deepEqual([m.spent, m.needRate], [1250, 1]);
  const out = await post(w, '/expenses/new', { date: '2026-12-18', amount: 'lots', currency: 'EUR', merchant: 'X' });
  assert.equal(out.status, 400);
  assert.match(out.page, /Type the amount/);
  assert.match(out.page, /value="X"/);
});

test('edit: the amount the bank charged replaces the rate; "always" adds a merchant rule for older rows too', async () => {
  const { d, w } = setup({ csv: `${HEAD}2026-12-11,40.00,USD,,Gift Shop,,manual\n2026-12-01,5.00,EUR,,Gift Shop,,manual\n` });
  const id = rows(d)[0].id;
  const out = await post(w, `/expenses/edit/${id}`, { date: '2026-12-11', amount: '40.00', currency: 'USD', category: 'other', merchant: 'Gift Shop', note: '', charged: '37.20', rule: '1' });
  assert.equal(out.status, 303);
  const [a, b] = rows(d);
  assert.deepEqual([a.homeCents, a.rate, a.rateDate, a.category, b.category], [3720, '0.93', '', 'other', 'other']);
  assert.match(readFileSync(join(d, 'expenses', 'categories.yml'), 'utf8'), /other:\s+\{ match: \[gift shop\]/);
  assert.equal((await post(w, `/expenses/edit/${id}`, { date: '2026-12-11', amount: '1', currency: 'EUR' })).status, 409); // the row changed
});

test('review: categories saved, "always" sorts every row of that merchant', async () => {
  const { d, w } = setup({ csv: `${HEAD}2026-12-16,7.80,EUR,,Snack Point,,bank\n2026-12-17,3.20,EUR,,Snack Point,,bank\n2026-12-17,9.00,EUR,,Kiosk,,bank\n` });
  const [a, , c] = rows(d);
  await post(w, '/expenses/review', { id: [a.id, c.id], [`cat-${a.id}`]: 'eating_out', [`always-${a.id}`]: '1', [`cat-${c.id}`]: '' });
  assert.deepEqual(rows(d).map((r) => r.category), ['eating_out', 'eating_out', '']);
  assert.equal(needsCategory(rows(d)).length, 1);
});

test('bank import: semicolons, Latin-1, German dates and numbers; income and rows already saved are skipped', async () => {
  const bank = Buffer.from('Kontostand;;\nBuchungstag;Valuta;Empfänger;Verwendungszweck;Betrag;Währung\n17.12.2026;17.12.2026;FRESHMART BERLIN;Karte;-42,15;EUR\n17.12.2026;17.12.2026;Example Employer;Gehalt;2.500,00;EUR\n16.12.2026;16.12.2026;Snack Point;Karte;-7,80;EUR\n18.12.2026;18.12.2026;Corner Gym;Beitrag;-29,00;EUR\n', 'latin1');
  const b = readBank(decode(bank));
  assert.deepEqual(b.guess, { date: 0, amount: 4, merchant: 2, currency: 5 });
  assert.equal(b.headers[2], 'Empfänger');
  assert.deepEqual(bankRows(b, b.guess, 'EUR'), { rows: [
    { date: '2026-12-17', cents: 4215, merchant: 'FRESHMART BERLIN', currency: 'EUR' }, { date: '2026-12-16', cents: 780, merchant: 'Snack Point', currency: 'EUR' }, { date: '2026-12-18', cents: 2900, merchant: 'Corner Gym', currency: 'EUR' }], income: 1, bad: 0 });
  assert.equal(dayOf('31.02.2026'), null);
  const { d, w } = setup({ csv: `${HEAD}2026-12-16,7.80,EUR,,snack point,,manual\n` });
  const up = await post(w, '/expenses/import', {}, { multipart: [['file', 'umsatz.csv', bank]] });
  assert.match(up.location, /^\/expenses\/import\/import-20261219-[0-9a-f]{8}\.csv$/);
  const file = up.location.split('/').pop();
  const done = await post(w, `/expenses/import/${file}`, { date: '0', amount: '4', merchant: '2', currency: '5', cur: 'EUR' });
  assert.match(decodeURIComponent(done.location), /Imported 2 expenses; 1 already saved were skipped\. 1 need a category/);
  assert.deepEqual(rows(d).map((r) => [r.merchant, r.category]), [['snack point', ''], ['FRESHMART BERLIN', 'groceries'], ['Corner Gym', '']]);
  assert.equal(existsSync(join(d, 'ui-state', 'expense-imports', file)), false);
  assert.equal((await post(w, '/expenses/import', {}, { multipart: [['file', 'photo.png', Buffer.from('x')]] })).status, 400);
});

test('bills: the old table still reads; Mark paid saves an expense, moves the date and keeps one reminder', async () => {
  const old = '| Name | Amount | Currency | Day of month | Account | Notes |\n|---|---|---|---|---|---|\n| Phone plan | 10.00 | EUR | 25 | main | |\n';
  assert.deepEqual(parseBills(old, TODAY).map((b) => [b.id, b.cents, b.every, b.next]), [['phone-plan', 1000, 'month', '2026-12-25']]);
  assert.equal(advance('2027-01-31', 'month'), '2027-02-28');
  assert.equal(advance('2026-12-19', 'year'), '2027-12-19');
  const { d, w } = setup({ files: { 'expenses/recurring.md': old } });
  let out = await post(w, '/expenses/bills/new', { name: 'Home internet', amount: '39.90', currency: 'EUR', every: 'month', next: '2026-12-28', category: 'other' });
  assert.equal(out.status, 303);
  assert.match(readFileSync(join(d, 'reminders.md'), 'utf8'), /2026-12-28 \| Bill: Home internet .*\/expenses\/bills\/home-internet/);
  out = await post(w, '/expenses/bills/paid/home-internet', {});
  assert.equal(out.status, 303);
  assert.match(readFileSync(join(d, 'expenses', 'recurring.md'), 'utf8'), /\| home-internet \| Home internet \| 39\.90 \| EUR \| month \| 2027-01-28 \| other \|/);
  assert.match(readFileSync(join(d, 'expenses', 'recurring.md'), 'utf8'), /\| phone-plan \| Phone plan \| 10\.00 \| EUR \| month \| 2026-12-25 \|/);
  const rem = readFileSync(join(d, 'reminders.md'), 'utf8');
  assert.equal((rem.match(/Bill: Home internet/g) ?? []).length, 1);
  assert.match(rem, /2027-01-28 \| Bill: Home internet/);
  assert.deepEqual(rows(d).map((r) => [r.date, r.cents, r.merchant, r.source]), [[TODAY, 3990, 'Home internet', 'bill']]);
  await post(w, '/expenses/bills/delete/home-internet', {});
  assert.doesNotMatch(readFileSync(join(d, 'reminders.md'), 'utf8').split('## Done')[0], /\| open \|.*Bill: Home internet/);
});

test('budgets and categories: a budget per category, a new category with merchant words, bad numbers refused', async () => {
  const { d, w } = setup({ csv: `${HEAD}2026-12-02,320.00,EUR,groceries,FreshMart,,manual\n` });
  assert.equal((await post(w, '/expenses/budgets', { 'b-groceries': '250', 'b-eating_out': '' })).status, 303);
  assert.equal((await post(w, '/expenses/category', { name: 'Pets', match: 'Fressnapf, vet' })).status, 303);
  assert.match(readFileSync(join(d, 'expenses', 'categories.yml'), 'utf8'), /groceries: +\{ match: \[freshmart\], budget: 250\.00 \}[\s\S]*pets: +\{ match: \[fressnapf, vet\] \}/);
  assert.equal((await post(w, '/expenses/budgets', { 'b-groceries': 'many' })).status, 400);
  const page = html(overview(ctxOf(d, fakeRuns())).body);
  assert.match(page, /320 \/ 250 EUR/);
  assert.match(page, /over by <span class="sens"><span>70</);
});

test('home currency: totals follow it; rows in the old home currency wait for a rate until filled in', async () => {
  const { d, w } = setup({ csv: `${HEAD}2026-12-11,10.80,EUR,other,A,,manual\n` });
  await post(w, '/expenses/currency', { home: 'USD' });
  assert.equal(loadLedger(d, 'USD').rows[0].homeCents, null);
  const out = await post(w, '/expenses/rates', {});
  assert.match(decodeURIComponent(out.location), /Filled in 1 rate/);
  assert.equal(loadLedger(d, 'USD').rows[0].homeCents, 1166);
  assert.equal((await post(w, '/expenses/currency', { home: 'euro' })).status, 400);
});

test('receipts: only real photos and PDFs are kept; the Ask box starts Claude with the uploads, or says Claude is not ready', async () => {
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.ok(looksReal('jpg', jpg));
  assert.equal(looksReal('png', jpg), false);
  assert.throws(() => saveReceipt(tmp(), 'a.exe', jpg), /Only photos/);
  const { d, w, runs } = setup();
  const out = await post(w, '/expenses/ask', { text: 'dinner' }, { multipart: [['photo', 'IMG_1.jpg', jpg], ['files', '', Buffer.alloc(0)]] });
  assert.match(out.location, /^\/expenses\/ask\//);
  const p = runs.started[0].params;
  assert.equal(p.text, 'dinner');
  assert.equal(p.receipts.length, 1);
  assert.ok(readdirSync(join(d, 'ui-state', 'expense-uploads')).includes(p.receipts[0]));
  assert.ok(p.cats.some((c) => c.key === 'groceries'));
  const bad = await post(w, '/expenses/ask', {}, { multipart: [['photo', 'IMG_2.png', jpg]] });
  assert.match(decodeURIComponent(bad.location), /askerr=This file is not a real photo/);
  const s2 = setup({ ready: false });
  assert.equal((await post(s2.w, '/expenses/ask', { text: 'x' }, { multipart: [] })).location, '/expenses?ask=claude#ask');
  assert.equal((await post(s2.w, '/expenses/ask', { text: '' }, { multipart: [] })).location, '/expenses?ask=empty#ask');
});

test('Claude result: rows, a bill, an answer or a question back; nothing outside the shape gets through', () => {
  const keys = ['groceries', 'health'];
  const r = parseExpenseResult('ok {"title":"Desert Market","total":"60.00","rows":[{"date":"2026-12-15","amount":"22.75","currency":"AED","category":"groceries","merchant":"Desert | Market","note":"milk"},{"date":"2030-01-01","amount":37.25,"currency":"aed","category":"rocket","merchant":"x"},{"amount":"0"}],"recurring":{"name":"Phone","amount":"29.99","every":"month","next":"2027-01-05","category":"health"}}', keys, TODAY);
  assert.deepEqual(r.rows.map((x) => [x.date, x.cents, x.currency, x.category, x.merchant]), [['2026-12-15', 2275, 'AED', 'groceries', 'Desert Market'], [TODAY, 3725, 'AED', '', 'x']]);
  assert.deepEqual([r.total, r.recurring.cents, r.recurring.every, r.recurring.currency], [6000, 2999, 'month', 'EUR']);
  assert.deepEqual(parseExpenseResult('{"ask":"Just for you?","choices":["Just me","Split it"]}', keys, TODAY), { ask: 'Just for you?', choices: ['Just me', 'Split it'] });
  assert.equal(parseExpenseResult('{"answer":"You spent 10.","bars":[{"label":"Dec","value":10}]}', keys, TODAY).answer.bars.length, 1);
  assert.match(parseExpenseResult('{"rows":[]}', keys, TODAY).error, /no amount/);
  assert.match(parseExpenseResult('nothing', keys, TODAY).error, /expected shape/);
});

test('Claude result page shows the conversion before Save; Save keeps ticked rows, the bill and the receipt, once', async () => {
  const runs = fakeRuns([{ id: RUN, kind: 'expense-ask', status: 'done', params: { text: 'receipt', receipts: [] } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ title: 'Diner', total: null, rows: [{ date: '2026-12-14', cents: 1100, currency: 'USD', category: '', merchant: 'Bakery Sun', note: '' }, { date: '2026-12-14', cents: 500, currency: 'EUR', category: 'other', merchant: 'Shop', note: '' }], recurring: { name: 'Streaming', cents: 999, currency: 'EUR', every: 'month', next: '2027-01-03', category: 'other' } });
  const { d, w } = setup({ runs });
  await ensureRates(d, [{ cur: 'USD', day: '2026-12-14' }], 'EUR', async () => ECB);
  const page = html(renderAsk(ctxOf(d, runs, { params: { runId: RUN } }), { decided: false }).body);
  assert.match(page, /11\.00 USD · 1 USD = 0\.909091 EUR, rate of 14 Dec → 10\.00 EUR/);
  assert.match(page, /<option value="eating_out" selected>/); // the merchant rule picked it
  assert.match(page, /Add as a recurring bill/);
  const f = { keep: '0', date0: '2026-12-14', amount0: '11.00', currency0: 'USD', category0: 'eating_out', merchant0: 'Bakery Sun', note0: '', date1: '2026-12-14', amount1: '5', currency1: 'EUR', category1: 'other', merchant1: 'Shop', note1: '', bill: '1', bname: 'Streaming', bamount: '9.99', bcurrency: 'EUR', bevery: 'month', bnext: '2027-01-03', bcategory: 'other' };
  const out = await post(w, `/expenses/save/${RUN}`, f);
  assert.match(decodeURIComponent(out.location), /Saved 1 expense and the bill Streaming/);
  assert.deepEqual(rows(d).map((r) => [r.merchant, r.homeCents, r.source]), [['Bakery Sun', 1000, 'said to Claude']]);
  assert.match(readFileSync(join(d, 'expenses', 'recurring.md'), 'utf8'), /Streaming \| 9\.99/);
  assert.equal((await post(w, `/expenses/save/${RUN}`, f)).status, 409);
});

test('Claude asked back: the answer starts the same job with the question and answer; at most three times', async () => {
  const runs = fakeRuns([{ id: RUN, kind: 'expense-ask', status: 'done', params: { text: 'Paid 40 for the cinema', receipts: [], asked: 0 } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ ask: 'Just for you?', choices: ['Just me'] });
  const { w } = setup({ runs });
  await post(w, `/expenses/answer/${RUN}`, { answer: 'Just me' });
  assert.match(runs.started[0].params.text, /Paid 40 for the cinema\nClaude asked: Just for you\?\nThe person answered: Just me/);
  assert.equal(runs.started[0].params.asked, 1);
});

test('guards: no token, a module switched off, an unknown run', async () => {
  const { w } = setup();
  const req = Readable.from([Buffer.from('date=2026-12-01&amount=1')]);
  req.method = 'POST';
  req.headers = { origin: 'http://localhost:4000', host: 'localhost:4000', 'content-type': 'application/x-www-form-urlencoded', cookie: 'lo_csrf=tok' };
  req.socket = { localPort: 4000 };
  let status = 0;
  await w.handle(req, { writeHead: () => {}, end: () => {} }, '/expenses/new', { csrf: 'tok', headers: {}, send: (s) => { status = s; }, page: () => {} });
  assert.equal(status, 403);
  assert.equal((await post(w, `/expenses/save/${RUN}`, {})).status, 404);
  const off = createExpensesWiring({ dataDir: tmp(), rootDir: tmp(), getRuns: fakeRuns, today: () => TODAY, modules: () => ({ ...ALL_ON, expenses: false }), fetchRates: async () => '' });
  let shown = '';
  await off.handle({ method: 'POST' }, {}, '/expenses/new', { page: (s, p) => { shown = html(p.body); } });
  assert.match(shown, /turned off|switched off|off/i);
});

test('mask: amounts on the overview are marked, and the page works with no file at all', () => {
  const { d } = setup({ csv: `${HEAD}2026-12-02,12.50,EUR,groceries,FreshMart,,manual\n` });
  const page = html(overview(ctxOf(d, fakeRuns())).body);
  assert.match(page, /<span class="tx-amount"><span class="sens"><span>12\.50 EUR<\/span><\/span><\/span>/);
  assert.match(page, /<span class="sens"><span>December 2026: spent 12\.50 EUR\.<\/span>/);
  const empty = tmp();
  assert.match(html(overview(ctxOf(empty, fakeRuns())).body), /No expenses yet/);
});

test('only two parts of ui/src use the network: the ECB rates file (ECB data host only) and the Ollama call (the Ollama address on this Mac only); the phone door only listens', () => {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.mjs') ? [join(dir, e.name)] : []));
  const src = join(import.meta.dirname, '..', 'src');
  const net = walk(src).filter((f) => /(\bfrom|\bimport)\s*\(?\s*['"`](node:)?(https?|http2|net|tls|dgram)['"`]|\bfetch\(|\bWebSocket\b|\bEventSource\b/.test(readFileSync(f, 'utf8')));
  assert.deepEqual(net.map((f) => f.slice(src.length + 1)), [join('data', 'rates.mjs'), join('phone', 'door.mjs'), join('run', 'ollama-chat.mjs')]);
  // The door for phones takes requests in and sends none out: createServer alone, on this computer's own address.
  const door = readFileSync(join(src, 'phone', 'door.mjs'), 'utf8');
  assert.deepEqual(door.match(/^import .*node:.*$/gm), ["import { createServer } from 'node:http';"]);
  assert.deepEqual(door.match(/\.listen\(.*?,.*?,/g), [".listen(port, '127.0.0.1',"]);
  assert.doesNotMatch(door, /\bimport\s*\(|getBuiltinModule|\brequire\b|\bfetch\b|\bWebSocket\b|\bEventSource\b/);
  assert.match(readFileSync(join(src, 'data', 'rates.mjs'), 'utf8'), /const HOST = 'data-api\.ecb\.europa\.eu';/);

  const ollama = readFileSync(join(src, 'run', 'ollama-chat.mjs'), 'utf8');
  assert.match(ollama, /^const HOST = '127\.0\.0\.1';$/m);
  assert.match(ollama, /^const PORT = 11434;$/m);
  assert.deepEqual(ollama.match(/\bimport\b.*$/gm), ["import { request } from 'node:http';"]); // http only: no https, net or dns
  assert.equal(ollama.match(/\bfrom\s*['"`]/g).length, 1); // nothing re-exported either
  assert.doesNotMatch(ollama, /\bfetch\b|\bimport\s*\(|getBuiltinModule|\brequire\b|\bWebSocket\b|\bEventSource\b|\bglobal(This)?\b/);
  // two requests and no more, their host and port from the two constants, with no other way to say where they go: the
  // one POST (the whole post function is pinned) and one GET without a body, of the version or the list of models
  const lines = ollama.split('\n').map((l) => l.trim());
  const pinned = (line) => assert.ok(lines.includes(line), `this line changed, review it: ${line}`);
  const whole = (code) => assert.ok(ollama.includes(`\n${code}\n`), `this function changed, review it:\n${code}`);
  whole([
    'function post(path, body) {',
    '  return new Promise((ok, no) => {',
    '    const data = Buffer.from(JSON.stringify(body));',
    "    const req = request({ host: HOST, port: PORT, path, method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'Content-Length': data.length } }, ok);",
    "    req.on('error', no);",
    '    req.end(data);',
    '  });',
    '}',
  ].join('\n'));
  whole([
    'function ask(path) {',
    '  return new Promise((ok, no) => {',
    "    const req = request({ host: HOST, port: PORT, path, method: 'GET', agent: false }, ok);",
    "    req.on('error', no);",
    '    req.end();',
    '  });',
    '}',
  ].join('\n'));
  assert.equal(ollama.match(/\brequest\b/g).length, 3); // the import and those two calls: no other name for it
  assert.deepEqual(ollama.match(/\bask\(.*?\)/g), ['ask(path)', "ask('/api/version')", "ask('/api/tags')"]); // its definition and two calls: the version and the list of models
  // what is posted: the model check, then the chat with no field beyond these (so no tools)
  pinned("const res = await post('/api/show', { model: asked });");
  pinned("const res = await post('/api/chat', { model: asked, messages: [{ role: 'user', content: prompt }], stream: true, truncate: false, shift: false, options: { num_ctx: numCtx } });");
  assert.equal(ollama.match(/\bpost\b\s*\(/g).length, 3); // its definition and those two
  assert.doesNotMatch(ollama, /\b(hostname|socketPath|lookup|createConnection|setHeader|proxyEnv)\b|\bHost['"]?:/);
  // nothing from the environment, and the only argument is the model name
  assert.doesNotMatch(ollama, /process\.env|OLLAMA_|_PROXY/i);
  assert.deepEqual(ollama.match(/process\.argv\S*/g), ["process.argv[2]"]);
  // no other address or host name anywhere in the file, comments too
  assert.deepEqual(ollama.match(/\b\d{1,3}(\.\d{1,3}){3}\b/g), ['127.0.0.1']);
  assert.doesNotMatch(ollama, /:\/\/|localhost|::1|\b[\w-]+\.(com|ai|net|org|io|dev|app|local|internal)\b/i);
});

test('a payee name that looks like a spreadsheet formula is guarded in the CSV; plain numbers are not', async () => {
  const { csvField } = await import('../src/data/table-write.mjs');
  assert.equal(csvField('-1+HYPERLINK("x")'), `"'-1+HYPERLINK(""x"")"`);
  assert.equal(csvField('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvField('-42.15'), '-42.15');
  assert.equal(csvField('12'), '12');
});

test('tiles show an amount with cents exactly and a whole amount without them', async () => {
  const { round } = await import('../src/data/money.mjs');
  assert.deepEqual([1250, 166200, 0, 123456].map(round), ['12.50', '1,662', '0', '1,234.56']);
});

test('money back is saved as its own row, lowers the month and can be turned into an expense again', async () => {
  const { d, w } = setup();
  const base = { date: TODAY, currency: 'EUR', category: 'other', merchant: 'Shoe Shop', note: '' };
  await post(w, '/expenses/new', { ...base, amount: '80' });
  await post(w, '/expenses/new', { ...base, amount: '30', refund: '1' });
  const all = () => loadLedger(d, 'EUR').rows;
  assert.deepEqual(all().map((r) => r.cents), [8000, -3000]);
  assert.equal(month(all(), '2026-12', 'EUR').byCat.get('other'), 5000);
  const { id } = all()[1];
  const page = html(renderEdit({ dataDir: d, rootDir: d, today: TODAY, csrf: 'tok', params: { id }, query: new URLSearchParams() }).body);
  assert.match(page, /name="amount"[^>]*value="30\.00"[\s\S]*name="refund" value="1" checked/);
  await post(w, `/expenses/edit/${id}`, { ...base, amount: '20', currency: 'USD', charged: '18.50', refund: '1' });
  assert.deepEqual([all()[1].cents, all()[1].homeCents], [-2000, -1850], 'what the bank paid back is below zero too');
  await post(w, `/expenses/edit/${all()[1].id}`, { ...base, amount: '20' });
  assert.equal(all()[1].cents, 2000);
  const claude = parseExpenseResult('{"title":"Shoes back","rows":[{"date":"2026-12-15","amount":"-12.50","currency":"EUR","category":"other","merchant":"Shoe Shop"}]}', ['other'], TODAY);
  assert.equal(claude.rows[0].cents, -1250);
});

test('what the bank charged stays when only the note is changed, and an emptied box goes back to the official rate', async () => {
  const { d, w } = setup();
  const base = { date: '2026-12-14', amount: '100', currency: 'USD', category: 'other', merchant: 'Hotel', note: '' };
  await post(w, '/expenses/new', base);
  const row = () => loadLedger(d, 'EUR').rows[0];
  const official = row().homeCents;
  await post(w, `/expenses/edit/${row().id}`, { ...base, charged: '92.10' });
  assert.equal(row().homeCents, 9210);
  const box = /name="charged"[^>]*value="([^"]*)"/.exec(html(renderEdit({ dataDir: d, rootDir: d, today: TODAY, csrf: 'tok', params: { id: row().id }, query: new URLSearchParams() }).body))[1];
  assert.equal(box, '92.10');
  await post(w, `/expenses/edit/${row().id}`, { ...base, note: 'two nights', charged: box });
  assert.deepEqual([row().homeCents, row().note], [9210, 'two nights']);
  await post(w, `/expenses/edit/${row().id}`, { ...base, charged: box, refund: '1' });
  assert.deepEqual([row().cents, row().homeCents], [-10000, -9210], 'the same amount as a refund keeps it');
  await post(w, `/expenses/edit/${row().id}`, { ...base, amount: '50', charged: box });
  assert.ok(Math.abs(row().homeCents * 2 - official) <= 1, 'another amount: the old bank amount is dropped');
  await post(w, `/expenses/edit/${row().id}`, { ...base, charged: '91.00' });
  assert.equal(row().homeCents, 9100, 'a newly typed one counts');
  await post(w, `/expenses/edit/${row().id}`, { ...base, charged: '' });
  assert.equal(row().homeCents, official);
});

test('a payee that starts like a formula is read back as written, so importing the same file again adds nothing', async () => {
  const { savedAlready, serializeLedger } = await import('../src/data/ledger.mjs');
  const { d, w } = setup();
  const rows = ['+49 Telefon', '=SUM Shop', '@home', "'t Hooft"].map((merchant) => ({ date: '2026-12-05', amount: '5.00', currency: 'EUR', category: 'other', merchant, note: '-10% voucher' }));
  for (const r of rows) await post(w, '/expenses/new', r);
  const first = loadLedger(d, 'EUR');
  assert.deepEqual(first.rows.map((r) => r.merchant).sort(), rows.map((r) => r.merchant).sort());
  assert.ok(first.rows.every((r) => r.note === '-10% voucher'));
  assert.deepEqual(savedAlready(first.rows, first.rows.map((r) => ({ ...r }))), [true, true, true, true]);
  assert.match(serializeLedger(first, 'EUR'), /,'\+49 Telefon,'-10% voucher/, 'the file itself keeps the guard');
});
