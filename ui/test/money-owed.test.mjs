// Expenses → Money owed: per-currency balances, part payments and settle up, bill splits that add up to the cent,
// a new name joins Friends & family, Claude's lent/borrowed result, the friendly message, mask mode and the pages.
// Made-up data only; no test goes to the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseOwed, balances, totals, splitBill } from '../src/data/owed.mjs';
import { loadLedger } from '../src/data/ledger.mjs';
import { ensureRates } from '../src/data/rates.mjs';
import { parseExpenseResult, runKind } from '../src/run/run-kinds/expense-ask.mjs';
import { createExpensesWiring } from '../src/expenses-wiring.mjs';
import { renderOwed, renderOwedPerson, renderSplit, moneyRow } from '../src/pages/expense-owed.mjs';
import { homeCard } from '../src/pages/expenses.mjs';
import { renderAsk } from '../src/pages/expense-claude.mjs';
import { ALL_ON } from '../src/modules.mjs';
import { csvField } from '../src/data/table-write.mjs';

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
  mkdirSync(join(d, 'people'), { recursive: true });
  writeFileSync(join(d, 'people', 'people.md'), PEOPLE);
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

const PEOPLE = '# People\n\n| Id | Name | Relation | Birthday | Keep in touch | Phone | Notes | Gift ideas | Last contact | Snoozed until |\n|---|---|---|---|---|---|---|---|---|---|\n| sam-lee | Sam Lee | Friend | | none | | | | | |\n| ann-roe | Ann Roe | Family | | none | | | | | |\n';
const OWED = (lines) => `date,person,amount,currency,direction,note,kind,how\n${lines.join('\n')}\n`;

test('balances: each person and each currency apart; payments bring it to zero and drop it', () => {
  const rows = parseOwed(OWED([
    '2026-12-01,sam-lee,20.00,EUR,they_owe,Lunch,lend,', '2026-12-02,sam-lee,15.00,USD,i_owe,Taxi,borrow,',
    '2026-12-03,ann-roe,10.00,EUR,they_owe,,split,', '2026-12-04,ann-roe,10.00,EUR,i_owe,,payment,cash',
    '2026-12-05,sam-lee,7.50,EUR,i_owe,,payment,bank', 'bad,sam-lee,1,EUR,they_owe,,lend,', '2026-12-05,Sam Lee,1,EUR,they_owe,,lend,', '2026-12-05,sam-lee,-3,EUR,they_owe,,lend,',
  ]));
  assert.equal(rows.length, 5); // the bad date, a name instead of an id and a negative amount are left out
  const b = balances(rows);
  assert.deepEqual([...b.get('sam-lee')], [['EUR', 1250], ['USD', -1500]]);
  assert.equal(b.has('ann-roe'), false); // paid back in full: all square
  const t = totals(b);
  assert.deepEqual([[...t.owedToMe], [...t.iOwe]], [[['EUR', 1250]], [['USD', 1500]]]);
});

test('split: equal, exact and percent always add up to the bill; odd cents go to the first people; bad shares are refused', () => {
  assert.deepEqual(splitBill(1000, 'equal', 3), [334, 333, 333]);
  assert.deepEqual(splitBill(1, 'equal', 2), [1, 0]);
  assert.deepEqual(splitBill(10000, 'exact', 3, [4000, 3000, 3000]), [4000, 3000, 3000]);
  assert.throws(() => splitBill(10000, 'exact', 3, [4000, 3000, 2000]), /add up to 90\.00, the bill is 100\.00/);
  const p = splitBill(1001, 'percent', 3, [3333, 3333, 3334]);
  assert.equal(p.reduce((a, x) => a + x, 0), 1001);
  assert.deepEqual(p, [334, 333, 334]); // the biggest leftover fractions get the odd cents
  assert.throws(() => splitBill(1000, 'percent', 2, [5000, 4000]), /add up to 90%/);
  assert.throws(() => splitBill(1000, 'equal', 1), /at least one other person/);
  for (let c = 1; c < 400; c += 7) for (let n = 2; n < 6; n += 1) assert.equal(splitBill(c, 'equal', n).reduce((a, x) => a + x, 0), c);
});

test('I lent or borrowed: a known person or a new name (added to Friends & family); each debt keeps its currency', async () => {
  const { d, w } = setup();
  let out = await post(w, '/expenses/owed/new', { person: 'sam-lee', way: 'lent', amount: '20', currency: 'EUR', date: TODAY, note: 'Lunch' });
  assert.equal(out.status, 303);
  assert.match(decodeURIComponent(out.location), /^\/expenses\/owed\/sam-lee\?said=Saved: Sam Lee owes you 20\.00 EUR\./);
  out = await post(w, '/expenses/owed/new', { person: '', name: 'Ben Example', way: 'borrowed', amount: '15', currency: 'USD', date: TODAY });
  assert.match(out.location, /^\/expenses\/owed\/ben-example\?/);
  assert.match(readFileSync(join(d, 'people', 'people.md'), 'utf8'), /\| ben-example \| Ben Example \| Friend \|/);
  await post(w, '/expenses/owed/new', { person: '', name: 'ben example', way: 'lent', amount: '5', currency: 'EUR', date: TODAY }); // the same name again: no second person
  assert.equal(readFileSync(join(d, 'people', 'people.md'), 'utf8').match(/Ben Example/g).length, 1);
  assert.deepEqual([...balances(parseOwed(readFileSync(join(d, 'expenses', 'owed.csv'), 'utf8'))).get('ben-example')], [['USD', -1500], ['EUR', 500]]);
  for (const bad of [{ amount: 'x' }, { amount: '0' }, { date: '2027-01-01' }, { person: '', name: '' }, { way: 'gift' }]) {
    const r = await post(w, '/expenses/owed/new', { person: 'sam-lee', way: 'lent', amount: '20', currency: 'EUR', date: TODAY, ...bad });
    assert.equal(r.status, 400, JSON.stringify(bad));
    assert.match(r.page, /I lent or borrowed/);
  }
});

test('part payment leaves the rest open; settle up clears that currency only; more than the balance is refused', async () => {
  const { d, w } = setup({ files: { 'expenses/owed.csv': OWED(['2026-12-01,sam-lee,50.00,EUR,they_owe,Lunch,lend,', '2026-12-02,sam-lee,15.00,USD,they_owe,Taxi,lend,']) } });
  let out = await post(w, '/expenses/owed/pay/sam-lee', { amount: '20', currency: 'EUR', how: 'paypal', date: TODAY });
  assert.match(decodeURIComponent(out.location), /Sam Lee paid you 20\.00 EUR\. 30\.00 EUR is still open\./);
  out = await post(w, '/expenses/owed/pay/sam-lee', { amount: '31', currency: 'EUR', how: 'cash', date: TODAY });
  assert.equal(out.status, 400);
  assert.match(out.page, /more than the open 30\.00 EUR/);
  out = await post(w, '/expenses/owed/pay/sam-lee', { amount: '', currency: 'EUR', how: 'upi', date: TODAY, settle: '1' });
  assert.match(decodeURIComponent(out.location), /All square in this currency/);
  const csv = readFileSync(join(d, 'expenses', 'owed.csv'), 'utf8');
  assert.match(csv, /2026-12-19,sam-lee,30\.00,EUR,i_owe,,payment,upi/);
  assert.deepEqual([...balances(parseOwed(csv)).get('sam-lee')], [['USD', 1500]]);
  assert.equal((await post(w, '/expenses/owed/pay/sam-lee', { amount: '1', currency: 'EUR', how: 'cash' })).status, 409);
  assert.doesNotMatch(csv, /balance/i); // only events are stored, never a balance
});

test('split a bill: only my share is an expense; the others owe their shares; shares that do not add up are refused', async () => {
  const { d, w } = setup();
  let out = await post(w, '/expenses/owed/split', { merchant: 'Dinner at Bakery Sun', amount: '100', currency: 'EUR', date: TODAY, how: 'exact', payer: 'me', s0: '40', p1: 'sam-lee', s1: '30', p2: 'ann-roe', s2: '20' });
  assert.equal(out.status, 400);
  assert.match(out.page, /add up to 90\.00, the bill is 100\.00/);
  assert.equal(existsSync(join(d, 'expenses', 'owed.csv')), false);
  out = await post(w, '/expenses/owed/split', { merchant: 'Dinner at Bakery Sun', amount: '100', currency: 'EUR', date: TODAY, how: 'equal', payer: 'me', p1: 'sam-lee', p2: 'new', n2: 'Cleo Example' });
  assert.match(decodeURIComponent(out.location), /your share 33\.34 EUR is saved as an expense, and 2 shares are in Money owed/);
  assert.deepEqual(loadLedger(d, 'EUR').rows.map((r) => [r.merchant, r.cents, r.category, r.source]), [['Dinner at Bakery Sun', 3334, 'eating_out', 'split']]);
  assert.deepEqual([...balances(parseOwed(readFileSync(join(d, 'expenses', 'owed.csv'), 'utf8')))].map(([k, p]) => [k, [...p]]), [['sam-lee', [['EUR', 3333]]], ['cleo-example', [['EUR', 3333]]]]);
  out = await post(w, '/expenses/owed/split', { merchant: 'Taxi', amount: '18', currency: 'EUR', date: TODAY, how: 'equal', payer: '1', p1: 'ann-roe' });
  assert.match(readFileSync(join(d, 'expenses', 'owed.csv'), 'utf8'), /ann-roe,9\.00,EUR,i_owe,Taxi,split/); // Ann paid: I owe her my half
});

test('Remind me adds one reminder that links back; the friendly message is drafted by Claude with no tools', async () => {
  const runs = fakeRuns();
  const { d, w } = setup({ runs, files: { 'expenses/owed.csv': OWED(['2026-12-01,sam-lee,20.00,EUR,they_owe,Lunch,lend,']) } });
  const out = await post(w, '/expenses/owed/remind/sam-lee', {});
  assert.match(decodeURIComponent(out.location), /reminder in 3 days to ask Sam Lee/);
  assert.match(readFileSync(join(d, 'reminders.md'), 'utf8'), /Ask Sam Lee about the 20\.00 EUR they owe.*2026-12-22/);
  assert.match(decodeURIComponent((await post(w, '/expenses/owed/remind/sam-lee', {})).location), /already open/);
  assert.equal(readFileSync(join(d, 'reminders.md'), 'utf8').match(/Ask Sam Lee/g).length, 1);
  assert.equal((await post(w, '/expenses/owed/remind/ann-roe', {})).status, 409);
  await post(w, '/expenses/owed/message/sam-lee', {});
  assert.equal(runs.started[0].kind, 'expense-ask');
  assert.equal(runs.started[0].params.mode, 'message');
  assert.match(runs.started[0].params.balance, /Sam Lee owes you 20\.00 EUR/);
  assert.deepEqual(parseExpenseResult('{"message":"Hi Sam, no rush at all."}', [], TODAY), { message: 'Hi Sam, no rush at all.' });
  runs.started[0].status = 'done';
  runs.files[`${runs.started[0].id}/result.json`] = JSON.stringify({ message: 'Hi Sam, no rush at all.' });
  const page = html(renderAsk(ctxOf(d, runs, { params: { runId: runs.started[0].id } }), { decided: false }).body);
  assert.match(page, /A message for Sam Lee/);
  assert.match(page, /data-copy="msg-draft"/);
});

test('Claude result: "I lent Sam 20" becomes a Money owed row to check; Save writes it and the expense share', async () => {
  const r = parseExpenseResult(JSON.stringify({ owe: [{ name: 'Sam Lee', amount: '20', currency: 'eur', way: 'lent', note: 'Lunch' }, { name: 'X', amount: '5', way: 'gift' }], rows: [] }), [], TODAY);
  assert.deepEqual(r.owe, [{ name: 'Sam Lee', cents: 2000, currency: 'EUR', way: 'lent', date: TODAY, note: 'Lunch' }]);
  const runs = fakeRuns([{ id: RUN, kind: 'expense-ask', status: 'done', params: { text: 'Ann paid the taxi, 18 euros, split it', mode: 'owed' } }]);
  runs.files[`${RUN}/result.json`] = JSON.stringify({ title: 'Taxi', total: null, rows: [{ date: TODAY, cents: 900, currency: 'EUR', category: '', merchant: 'Taxi', note: 'my share' }], recurring: null, owe: [{ name: 'Ann Roe', cents: 900, currency: 'EUR', way: 'split-me', date: TODAY, note: 'Taxi' }] });
  const { d, w } = setup({ runs });
  const page = html(renderAsk(ctxOf(d, runs, { params: { runId: RUN } }), { decided: false }).body);
  assert.match(page, /<h2>Money owed<\/h2>/);
  assert.match(page, /<option value="ann-roe" selected>Ann Roe<\/option>/);
  const out = await post(w, `/expenses/save/${RUN}`, { keep: '0', date0: TODAY, amount0: '9', currency0: 'EUR', category0: 'other', merchant0: 'Taxi', note0: '', keepowe: '0', oid0: 'ann-roe', oname0: 'Ann Roe', oway0: 'split-me', oamount0: '9', ocurrency0: 'EUR', odate0: TODAY, onote0: 'Taxi' });
  assert.match(decodeURIComponent(out.location), /^\/expenses\/owed\?said=Saved 1 expense and you owe Ann Roe 9\.00 EUR\./);
  assert.match(readFileSync(join(d, 'expenses', 'owed.csv'), 'utf8'), /ann-roe,9\.00,EUR,i_owe,Taxi,split/);
  assert.equal(loadLedger(d, 'EUR').rows.length, 1);
});

test('pages: tiles with the net in the home currency and its rate, All square, the person page, the Money row, Home, mask', async () => {
  const { d } = setup({ files: { 'expenses/owed.csv': OWED(['2026-12-14,sam-lee,20.00,EUR,they_owe,Lunch,lend,', '2026-12-14,ann-roe,11.00,USD,i_owe,Taxi,borrow,']) } });
  await ensureRates(d, [{ cur: 'USD', day: TODAY }], 'EUR', async () => ECB);
  const page = html(renderOwed(ctxOf(d, null)).body);
  assert.match(page, /Owed to you<\/span><span class="stat-value"><span class="sens"><span>20\.00 EUR/);
  assert.match(page, /You owe<\/span><span class="stat-value"><span class="sens"><span>11\.00 USD/);
  assert.match(page, /\+10\.00 EUR/); // 20 EUR minus 11 USD at 1.10
  assert.match(page, /1 USD = 0\.909091 EUR, rate of 14 Dec/);
  assert.match(page, /Got paid/);
  assert.match(page, /action="\/expenses\/owed\/remind\/sam-lee"/);
  assert.match(page, /Money owed<\/span><span class="sec-short">Owed<\/span> <span class="utab-count" aria-label="2 people">2</);
  const person = html(renderOwedPerson({ ...ctxOf(d, null), params: { id: 'sam-lee' } }).body);
  assert.match(person, /Money with Sam Lee/);
  assert.match(person, /Settle up/);
  assert.match(person, /<option value="paypal">PayPal/);
  assert.match(html(moneyRow(ctxOf(d, null), 'ann-roe')), /You owe them 11\.00 USD/);
  assert.match(html(homeCard(ctxOf(d, null)).__html ?? homeCard(ctxOf(d, null))), /Sam Lee owes you 20\.00 EUR/);
  assert.equal(renderOwedPerson({ ...ctxOf(d, null), params: { id: 'nobody' } }).status, 404);
  assert.match(html(renderSplit(ctxOf(d, null)).body), /Only your own share is saved as an expense/);
  const { d: e } = setup();
  assert.match(html(renderOwed(ctxOf(e, null)).body), /All square\./);
  assert.match(html(moneyRow(ctxOf(e, null), 'sam-lee')), /All square/);
});

test('guards: a bad person id and nothing open are refused', async () => {
  const { w } = setup({ files: { 'expenses/owed.csv': OWED(['2026-12-01,sam-lee,20.00,EUR,they_owe,,lend,']) } });
  const out = await post(w, '/expenses/owed/pay/..%2Fetc', { amount: '1', currency: 'EUR' });
  assert.notEqual(out.status, 303);
  assert.equal((await post(w, '/expenses/owed/pay/ann-roe', { amount: '1', currency: 'EUR', how: 'cash' })).status, 409);
});

test('privacy: only the saved names the words mention go to Claude; a formula after spaces is guarded', async () => {
  const runs = fakeRuns();
  const { w } = setup({ runs });
  await post(w, '/expenses/ask', { text: 'I lent sam 20 euros', mode: 'owed' }, { multipart: [] });
  assert.deepEqual(runs.started[0].params.people, ['Sam Lee']);
  assert.equal(csvField('  =1+1'), "'  =1+1");
  assert.equal(csvField('-12.50'), '-12.50');
});

test('a shared bill said in the normal Expenses box may also give what friends owe', () => {
  const b = runKind.build({ text: 'Paid 45 for pizza for me, Sam and Ann', cats: [], months: [], home: 'EUR', people: ['Sam'] }, { today: '2026-12-22' });
  assert.match(b.prompt, /"owe":\[/);
  assert.match(b.prompt, /people they know: Sam\)/);
  assert.match(b.prompt, /ask for the names first/);
});
