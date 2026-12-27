// The Expenses tab's pages and write path. Plain forms, so everything works without JavaScript.
// POST /expenses/ask takes words, a voice transcript and receipts (multipart) and starts Claude; /expenses/<save|skip|
// answer|again>/<run> keeps, drops, answers or retries its result. /expenses/new, edit/<id>, delete/<id> change rows;
// review, import, budgets, category, currency, rates and bills/... are the other forms. A row in another currency gets
// the ECB rate of its day (data/rates.mjs, the tab's only network call) or "rate needed". A bill's next date is a reminder.
// Same guards as the other write routes: origin check, double submit CSRF token.
import { join } from 'node:path'; import { aiOfRun } from './ai-words.mjs'; import { AiChanged, checkNamed, changedPage } from './pages/named-ai.mjs';
import { HttpError, checkOrigin, checkToken, checkContentType, readForm, redirect303, one, askText } from './http.mjs'; import { readManyFiles } from './multipart.mjs';
import { RUN_ID } from './routes.mjs'; import { isOn } from './modules.mjs';
import { monthKey, prevMonth } from './dates.mjs'; import { createBillActs } from './expense-bill-acts.mjs';
import { createOwedActs } from './expense-owed-acts.mjs'; import { PERSON_ID, loadPeopleBook } from './data/people-book.mjs';
import { loadOwed, balances, addOwed, namesIn } from './data/owed.mjs';
import { renderOwed, renderOwedNew, renderSplit, renderOwedPerson, balanceText } from './pages/expense-owed.mjs';
import { formErrorPage } from './pages/expense-form-error.mjs'; import { addFillForm } from './data/fill-forms.mjs';
import { writeData, removeData } from './data/table-write.mjs';
import { parseCents, loadCategories, saveCategories, loadSettings, saveSettings, categoryFor, addRule, newCategory, CURRENCY } from './data/money.mjs';
import { ensureRates, convert, fetchEcb } from './data/rates.mjs'; import { held } from './run/hold-state.mjs';
import { changeLedger, loadLedger, newRow, findRow, chargedFor, savedAlready, needsRate, month, ROW_ID } from './data/ledger.mjs';
import { changeBills, newBillId, sameBill, BILL_ID } from './data/bills.mjs';
import { decode, isText, MAX_IMPORT, IMPORT_NAME } from './data/bank-import.mjs';
import { saveReceipt, dropReceipt, sweepReceipts, keepReceipt, MAX_RECEIPT, MAX_RECEIPTS } from './data/receipt-files.mjs';
import { createDecisions } from './tasks/tasks.mjs';
import { createAiReady } from './run/ai-ready.mjs';
import { withAnswer } from './pages/ask-back.mjs';
import { offPage } from './pages/module-off.mjs';
import { render as renderOverview, expOf, afterUpload } from './pages/expenses.mjs'; import { cannotRead, pickAgain } from './pages/codex-failed.mjs';
import { renderTransactions, renderNew, renderEdit, renderDelete } from './pages/expense-list.mjs';
import { renderReview, renderImport, renderImportFile, renderBudgets, renderCurrency, importPlan } from './pages/expense-more.mjs';
import { renderBills, renderBill, renderBillDelete } from './pages/expense-bills.mjs';
import { renderAsk, readResult } from './pages/expense-claude.mjs';
import { randomBytes } from 'node:crypto';

const DEFAULT_CATS = ['groceries', 'eating_out', 'transport', 'housing', 'phone_internet', 'subscriptions', 'health', 'shopping', 'insurance', 'education', 'other'];
addFillForm('expense-add', {
  module: 'expenses', thing: 'one expense (money spent)', href: () => '/expenses/new',
  fields: {
    date: { label: 'day it was spent', type: 'date' },
    amount: { label: 'amount, digits only like 12.50', max: 20 },
    currency: { label: 'three letter currency code like EUR, USD or AED, only when said', max: 3 },
    category: { label: 'category', options: DEFAULT_CATS },
    merchant: { label: 'shop or company name', max: 120 },
    note: { label: 'what it was for, short', max: 300 },
  },
});

export const EXP_POST = new RegExp(`^/expenses/(?:new|ask|pick-again|review|import|budgets|category|currency|rates|(edit|delete)/(${ROW_ID})|(save|skip|answer|again)/(${RUN_ID})|(import|import-drop)/(import-\\d{8}-[0-9a-f]{8}\\.csv)|bills/(?:new|(edit|delete|paid)/(${BILL_ID}))|owed/(?:new|split|(pay|remind|message)/(${PERSON_ID})))$`);
const MULTI = ['/expenses/ask', '/expenses/import'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const andList = (l) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const said = (href, msg) => `${href}${href.includes('?') ? '&' : '?'}said=${encodeURIComponent(msg)}`;
class FormError extends Error {}

export function createExpensesWiring({ dataDir, rootDir, getRuns, today, modules, claudePath, fetchRates = fetchEcb, claudeReady }) {
  const ready = createAiReady({ dataDir, getRuns, claudePath, claudeReady }), decisions = createDecisions(join(dataDir, 'ui-state'));
  const home = () => loadSettings(dataDir).home;
  const cats = () => loadCategories(dataDir, rootDir);
  const ledger = (fn) => { try { return changeLedger(dataDir, home(), fn); } catch (err) { if (err.name === 'FileTooBigError') throw new HttpError(409, 'transactions.csv is too big to change here (over 5 MB).'); throw err; } };

  // Sets homeCents, rate and rateDate of a row: the same currency, the bank's amount, the ECB rate, or "rate needed".
  async function priced(r, charged = null) {
    const h = home();
    if (r.currency === h) return { ...r, homeCents: r.cents, rate: '', rateDate: '' };
    if (charged !== null) return { ...r, homeCents: charged, rate: (charged / r.cents).toPrecision(6).replace(/\.?0+$/, ''), rateDate: '' };
    const rates = await ensureRates(dataDir, [{ cur: r.currency, day: r.date }], h, fetchRates);
    const c = convert(rates, r.cents, r.currency, h, r.date);
    return c ? { ...r, homeCents: c.homeCents, rate: c.rate, rateDate: c.rateDate } : { ...r, homeCents: null, rate: '', rateDate: '' };
  }
  // One row from form fields (suffix '' for the add form, a number for Claude's rows). Throws FormError.
  function rowOf(f, s = '') {
    const date = one(f, `date${s}`) ?? ''; const typed = parseCents(one(f, `amount${s}`));
    const cents = typed !== null && one(f, `refund${s}`) === '1' ? -Math.abs(typed) : typed; // money back is saved below zero (expenses/README.md)
    const currency = String(one(f, `currency${s}`) ?? '').toUpperCase() || home();
    if (!DAY.test(date) || date > today()) throw new FormError('The date must be a real day, today or earlier.');
    if (cents === null || cents === 0) throw new FormError('Type the amount, for example 12.50.');
    if (!CURRENCY.test(currency)) throw new FormError('Pick a currency.');
    const c = cats(); const merchant = String(one(f, `merchant${s}`) ?? '').trim();
    const category = Object.hasOwn(c, one(f, `category${s}`) ?? '') ? one(f, `category${s}`) : categoryFor(c, merchant);
    return newRow({ date, cents, currency, category, merchant, note: one(f, `note${s}`) ?? '', source: 'manual' });
  }
  const bills = createBillActs({ dataDir, today, home, cats, priced, ledger, FormError });
  const owed = createOwedActs({ dataDir, today, home, cats, priced, ledger, FormError });
  const spend = (h) => { // the last 13 months per category, for questions about spending
    const rows = loadLedger(dataDir, h).rows; const out = []; let k = monthKey(today());
    for (let i = 0; i < 13; i += 1, k = prevMonth(k)) out.push({ key: k, cats: Object.fromEntries([...month(rows, k, h).byCat].map(([a, b]) => [a, b / 100])) });
    return out;
  };
  function startAsk(fields, params, from, close, once) { // once: { ai: 'claude' }, the press of "Use Claude this time" // from: an answer or "Try again": close() ends the older task once the new run is there. Only a new upload's receipts are ever removed here.
    if (!once) checkNamed(getRuns(), fields, 'expense-ask', params, { from, back: params.mode ? '/expenses/owed' : '/expenses' });
    if (!(from ? ready('expense-ask', params, from) : ready.orDrop(() => (params.receipts ?? []).forEach((n) => dropReceipt(dataDir, n)), 'expense-ask', params, once))) return once ? '/getting-ready' : '/expenses?ask=claude#ask';
    const c = cats(), h = home(), s = getRuns().start('expense-ask', { ...params, home: h, cats: Object.entries(c).map(([key, x]) => ({ key, label: x.label, match: x.match })), months: spend(h), today: today() }, from ?? once);
    if (!s.ok) throw new HttpError(400, s.error);
    close?.();
    return `/expenses/ask/${s.run.id}`;
  }
  const claimRun = (id) => {
    const run = getRuns().get(id);
    if (!run || run.kind !== 'expense-ask') throw new HttpError(404, 'This answer is not known.');
    if (decisions.all()[id]) throw new HttpError(409, 'This answer was saved or cancelled already.');
    return { run, r: run.status === 'done' ? readResult(getRuns(), id) : null };
  };
  const dropRun = (run) => (run.params?.receipts ?? []).forEach((n) => dropReceipt(dataDir, n));

  async function act(req, path, csrf) {
    checkOrigin(req.headers, req.socket.localPort);
    let f; let files = [];
    if (MULTI.includes(path) && /multipart\/form-data/i.test(String(req.headers['content-type'] ?? ''))) {
      ({ fields: f, list: files } = await readManyFiles(req, (path === '/expenses/ask' ? MAX_RECEIPT * 2 : MAX_IMPORT) + 64 * 1024));
    } else { checkContentType(req.headers); f = await readForm(req); }
    checkToken(req.headers, f, csrf);
    req.lastForm = f;
    const m = EXP_POST.exec(path);
    const now = today();
    if (path === '/expenses/ask') {
      sweepReceipts(dataDir);
      const text = askText(f).slice(0, 1000);
      const picked = files.filter((x) => x.filename && x.data.length).slice(0, MAX_RECEIPTS), once = one(f, 'once') === 'claude' ? { ai: 'claude' } : undefined;
      const ai = !once && picked.length ? cannotRead(getRuns(), 'expense-ask', { receipts: ['a-file'] }) : null;
      if (ai) return { cannot: { text, mode: one(f, 'mode') === 'owed' ? 'owed' : '', ai } }; // nothing is kept
      if (!once) checkNamed(getRuns(), f, 'expense-ask', { receipts: picked.map(() => 'a-file') }, { back: one(f, 'mode') === 'owed' ? '/expenses/owed' : '/expenses', file: !!picked.length }); // before a file is written
      const receipts = []; try { for (const x of picked) receipts.push(saveReceipt(dataDir, x.filename, x.data)); } catch (err) { receipts.forEach((n) => dropReceipt(dataDir, n)); return `/expenses?askerr=${encodeURIComponent(err.message)}#ask`; }
      const mode = one(f, 'mode') === 'owed' ? 'owed' : '';
      if (!text && !receipts.length) return `/expenses${mode ? '/owed' : ''}?ask=empty#ask`;
      return startAsk(f, { text, receipts, ...(mode ? { mode } : {}), people: namesIn(text, loadPeopleBook(dataDir).rows.map((p) => p.name)) }, undefined, undefined, once);
    }
    if (path === '/expenses/pick-again') return pickAgain(ready, 'expense-ask', f, askText(f).slice(0, 1000)); // after "cannot read photos or PDFs"
    if (path === '/expenses/new') {
      const r = await priced(rowOf(f));
      const dup = loadLedger(dataDir, home()).rows.some((x) => x.ok && x.date === r.date && x.cents === r.cents && x.currency === r.currency && x.merchant.toLowerCase() === r.merchant.toLowerCase());
      if (dup && one(f, 'again') !== '1') throw new FormError('This looks saved already: the same day, amount and merchant. Change something, or add it anyway with the button below.');
      ledger((l) => { l.rows.push(r); });
      return said('/expenses', `Added ${r.cents < 0 ? 'money back from ' : ''}${r.merchant || (r.cents < 0 ? 'a shop' : 'an expense')}${r.homeCents === null ? ', the rate is still needed' : ''}.`);
    }
    if (path === '/expenses/review') {
      const c = cats(); let n = 0; const rules = [];
      ledger((l) => {
        for (const id of f.getAll('id')) {
          const key = one(f, `cat-${id}`); const r = findRow(l, id);
          if (!r || !Object.hasOwn(c, key ?? '')) continue;
          r.category = key; n += 1;
          if (one(f, `always-${id}`) === '1' && addRule(c, key, r.merchant)) rules.push(r.merchant);
        }
        for (const r of l.rows) if (r.ok && (!r.category || r.category === 'uncategorised')) { const k = categoryFor(c, r.merchant); if (k && rules.length) { r.category = k; n += 1; } }
      });
      if (rules.length) saveCategories(dataDir, c);
      return said('/expenses/review', `Saved ${n} categor${n === 1 ? 'y' : 'ies'}${rules.length ? `, and ${rules.length} merchant rule${rules.length === 1 ? '' : 's'}` : ''}.`);
    }
    if (path === '/expenses/import') {
      const file = files.find((x) => x.field === 'file' && x.data.length);
      if (!file) throw new FormError('Pick the CSV file first.');
      if (!/\.(csv|txt)$/i.test(file.filename) || !isText(file.data)) throw new FormError('This is not a CSV file. Export the account as CSV first.');
      const name = `import-${now.replace(/-/g, '')}-${randomBytes(4).toString('hex')}.csv`;
      writeData(dataDir, ['ui-state', 'expense-imports', name], decode(file.data));
      return `/expenses/import/${name}`;
    }
    if (path === '/expenses/budgets') {
      const c = cats();
      for (const k of Object.keys(c)) { const v = String(one(f, `b-${k}`) ?? '').trim(); const cents = v ? parseCents(v) : null; if (v && (cents === null || cents < 0)) throw new FormError(`The budget of ${c[k].label} is not a number.`); c[k].budget = cents || null; }
      saveCategories(dataDir, c);
      return said('/expenses/budgets', 'Saved the budgets.');
    }
    if (path === '/expenses/category') {
      const c = cats(); const { key, category } = newCategory(one(f, 'name'), one(f, 'match')); if (!key) throw new FormError('Give the category a name.');
      if (c[key]) throw new FormError('This category is there already.');
      c[key] = category; saveCategories(dataDir, c);
      return said('/expenses/budgets', `Added ${c[key].label}.`);
    }
    if (path === '/expenses/currency') {
      const h = String(one(f, 'home') ?? '').toUpperCase();
      if (!CURRENCY.test(h)) throw new FormError('Pick a currency.');
      saveSettings(dataDir, { home: h });
      return said('/expenses/currency', `Changed the home currency to ${h}.`);
    }
    if (path === '/expenses/rates') {
      const h = home(); const need = needsRate(loadLedger(dataDir, h).rows, h);
      const rates = await ensureRates(dataDir, need.map((r) => ({ cur: r.currency, day: r.date })), h, fetchRates);
      let n = 0;
      ledger((l) => { for (const r of needsRate(l.rows, h)) { const c = convert(rates, r.cents, r.currency, h, r.date); if (c) { Object.assign(r, { homeCents: c.homeCents, rate: c.rate, rateDate: c.rateDate }); n += 1; } } });
      return said('/expenses/currency', `Filled in ${n} rate${n === 1 ? '' : 's'}${n < need.length ? `; ${need.length - n} still need one (offline, or a currency without an ECB rate)` : ''}.`);
    }
    const [, verb, rowId, rverb, rid, iverb, file, bverb, billId, overb, oid] = m;
    if (overb === 'message') { // Claude drafts a friendly note about what is open with this person
      const p = balances(loadOwed(dataDir)).get(oid); const name = loadPeopleBook(dataDir).rows.find((x) => x.id === oid)?.name ?? oid;
      if (!p) throw new HttpError(409, 'Nothing is open with this person.');
      return startAsk(f, { text: 'Write the message.', mode: 'message', person: name, personId: oid, balance: balanceText(p, name) });
    }
    if (path.startsWith('/expenses/owed/')) return owed.act(path, overb, oid, f);
    if (verb === 'delete') {
      const r = ledger((l) => { const x = findRow(l, rowId); if (!x) throw new HttpError(409, 'This expense changed. Please reload the page.'); l.rows = l.rows.filter((y) => y !== x); return x; });
      return said('/expenses/transactions', `Deleted ${r.merchant || 'the expense'}.`);
    }
    if (verb === 'edit') {
      const v = rowOf(f); const ch = String(one(f, 'charged') ?? '').trim(); let charged = ch ? parseCents(ch) : null;
      if (ch && (charged === null || charged <= 0)) throw new FormError('Type what the bank charged as a number, for example 21.10.');
      charged = chargedFor(findRow(loadLedger(dataDir, home()), rowId), v, charged); const p = await priced(v, v.currency === home() || charged === null ? null : Math.sign(v.cents) * charged);
      const c = cats(); const rule = one(f, 'rule') === '1' && p.category && p.merchant ? addRule(c, p.category, p.merchant) : false;
      ledger((l) => {
        const x = findRow(l, rowId); if (!x) throw new HttpError(409, 'This expense changed. Please reload the page.');
        const keepRate = charged === null && x.currency === p.currency && x.date === p.date && x.cents === p.cents && x.homeCents !== null && p.homeCents === null;
        Object.assign(x, { date: p.date, cents: p.cents, currency: p.currency, category: p.category, merchant: p.merchant, note: p.note }, keepRate ? {} : { homeCents: p.homeCents, rate: p.rate, rateDate: p.rateDate });
        if (rule) for (const y of l.rows) if (y.ok && y.merchant.toLowerCase() === p.merchant.toLowerCase()) y.category = p.category;
      });
      if (rule) saveCategories(dataDir, c);
      return said('/expenses/transactions', `Saved ${p.merchant || 'the expense'}${rule ? `; ${p.merchant} always goes to this category now` : ''}.`);
    }
    if (iverb) {
      const where = ['ui-state', 'expense-imports', file];
      if (iverb === 'import-drop') { removeData(dataDir, where); return said('/expenses/import', 'Nothing was saved.'); }
      const e = expOf({ dataDir, rootDir, today: now });
      const plan = importPlan({ dataDir }, e, file, f);
      if (!plan) throw new HttpError(404, 'This file is gone. Please pick it again.');
      const fresh = plan.rows.filter((r) => !r.dup); const priceds = [];
      for (const r of fresh) priceds.push(await priced(newRow({ ...r, source: `bank import ${now}` }))); // eslint-disable-line no-await-in-loop
      ledger((l) => { const saved = savedAlready(l.rows, plan.rows).filter((_, i) => !plan.rows[i].dup); // again: another tab may have imported it
        l.rows.push(...priceds.filter((_, i) => !saved[i])); });
      removeData(dataDir, where);
      const review = priceds.filter((r) => !r.category).length;
      return said(review ? '/expenses' : '/expenses/transactions', `Imported ${priceds.length} expense${priceds.length === 1 ? '' : 's'}; ${plan.rows.length - fresh.length} already saved were skipped.${review ? ` ${review} need a category.` : ''}`);
    }
    if (path === '/expenses/bills/new' || bverb) return bills.act(path, bverb, billId, f);
    const { run, r } = claimRun(rid);
    if (rverb === 'skip') { decisions.set(rid, 'skipped'); dropRun(run); return said('/expenses', 'Nothing was saved.'); }
    if (rverb === 'again') { if (run.status === 'done') throw new HttpError(409, 'This one finished.'); const { home: _h, cats: _c, months: _m, today: _t, ...p } = run.params ?? {}; return startAsk(f, p, { after: rid }, () => decisions.set(rid, 'skipped')); }
    if (!r) throw new HttpError(409, 'This answer could not be read. Please ask again.');
    if (rverb === 'answer') {
      if (!r.ask) throw new HttpError(409, 'There is no question to answer.');
      const answer = String(one(f, 'answer') ?? '').trim();
      if (!answer) return `/expenses/ask/${rid}`;
      if ((run.params?.asked ?? 0) >= 3) throw new HttpError(409, `${aiOfRun(run).Name} asked three times already. Please add it by hand.`);
      return startAsk(f, { text: withAnswer(run.params?.text, r.ask, answer), receipts: run.params?.receipts ?? [], asked: (run.params?.asked ?? 0) + 1, people: namesIn(withAnswer(run.params?.text, r.ask, answer), loadPeopleBook(dataDir).rows.map((p) => p.name)), ...(run.params?.mode === 'owed' ? { mode: 'owed' } : {}) }, { after: rid }, () => decisions.set(rid, 'answered'));
    }
    if (!r.rows) throw new HttpError(409, 'There is nothing to save.');
    const keep = f.getAll('keep').map(Number).filter((i) => Number.isInteger(i) && r.rows[i]);
    const rows = []; for (const i of keep) rows.push(await priced(rowOf(f, i))); // eslint-disable-line no-await-in-loop
    const bill = r.recurring && one(f, 'bill') === '1' ? bills.billOf(f, 'b') : null;
    const oweIdx = f.getAll('keepowe').map(Number).filter((i) => Number.isInteger(i) && r.owe?.[i]);
    const oweV = oweIdx.map((i) => ({ id: one(f, `oid${i}`), name: one(f, `oname${i}`), way: one(f, `oway${i}`), amount: one(f, `oamount${i}`), currency: one(f, `ocurrency${i}`), date: one(f, `odate${i}`), note: one(f, `onote${i}`) }));
    if (!rows.length && !bill && !oweV.length) throw new FormError('Tick at least one row to save, or press Cancel.');
    decisions.set(rid, 'applied');
    const keepIt = one(f, 'receipt') === '1' && run.params?.receipts?.length;
    const first = { date: rows[0]?.date ?? now, merchant: rows[0]?.merchant ?? '' };
    for (const x of rows) { x.source = run.params?.receipts?.length ? 'receipt' : `said to ${aiOfRun(run).name}`; }
    try { ledger((l) => { l.rows.push(...rows); }); } catch (err) { decisions.set(rid, ''); throw err; }
    if (keepIt) { // the rows are saved: now keep the receipt files and point the rows at the first one
      const names = run.params.receipts.map((n) => keepReceipt(dataDir, n, first)).filter(Boolean);
      if (names.length) ledger((l) => { for (const x of l.rows.slice(-rows.length)) if (x.source === 'receipt') x.source = `receipt ${names[0]}`; });
    }
    dropRun(run);
    const oweSaved = oweV.map((v) => owed.oweLine(v));
    if (oweSaved.length) addOwed(dataDir, oweSaved.map((x) => x.row));
    let b = null;
    let had = '';
    if (bill) { b = changeBills(dataDir, now, (list) => { if (list.some((y) => sameBill(y, bill))) { had = bill.name; return null; } const x = { id: newBillId(list, bill.name), ...bill }; list.push(x); return x; }); if (b) bills.syncBill(b); }
    const rate = rows.filter((x) => x.homeCents === null).length;
    return said(oweSaved.length ? '/expenses/owed' : '/expenses', `Saved${rows.length || b ? ' ' : ': '}${andList([rows.length ? `${rows.length} expense${rows.length === 1 ? '' : 's'}` : '', b ? `the bill ${b.name}` : '', ...oweSaved.map((x) => owed.describe(x))].filter(Boolean))}.${had ? ` The bill ${had} is in your list already, so it was not added again.` : ''}${rate ? ` ${rate} still need a rate.` : ''}`);
  }

  async function handle(req, res, path, { csrf, headers, send, page }) {
    if (req.method !== 'POST' || !EXP_POST.test(path)) return false;
    if (!isOn(modules(), 'expenses')) { page(200, offPage('expenses')); return true; }
    let msg;
    try {
      const to = await act(req, path, csrf); if (typeof to === 'string') return redirect303(res, to, headers) ?? true;
      page(...afterUpload({ dataDir, rootDir, today: today(), csrf, query: new URLSearchParams(), runs: getRuns() }, to)); return true;
    } catch (err) {
      if (err instanceof AiChanged) { page(409, changedPage(csrf, path, err)); return true; }
      if (err instanceof FormError) msg = err.message;
      else if (err instanceof HttpError) { send(err.status, 'text/plain; charset=utf-8', err.message, { Connection: 'close' }); return true; } else {
        console.error(`ownbuddy ui: expenses error: ${err && err.message}`);
        send(500, 'text/plain; charset=utf-8', 'Server error'); return true;
      }
    }
    const m = EXP_POST.exec(path); const f = req.lastForm ?? new URLSearchParams();
    const ctx = { dataDir, rootDir, today: today(), csrf, query: new URLSearchParams(), params: { id: m?.[2] ?? m?.[8] ?? '' }, runs: getRuns() };
    page(400, formErrorPage(ctx, path, m, f, msg));
    return true;
  }

  const PAGES = { '/expenses/owed': renderOwed, '/expenses/owed/new': renderOwedNew, '/expenses/owed/split': renderSplit, '/expenses': renderOverview, '/expenses/transactions': renderTransactions, '/expenses/new': renderNew, '/expenses/review': renderReview, '/expenses/import': renderImport, '/expenses/budgets': renderBudgets, '/expenses/currency': renderCurrency, '/expenses/bills': renderBills };
  const RUN_GET = new RegExp(`^/expenses/ask/(${RUN_ID})$`);
  const ROW_GET = new RegExp(`^/expenses/t/(${ROW_ID})(/delete)?$`);
  const BILL_GET = new RegExp(`^/expenses/bills/(${BILL_ID})(/delete)?$`);
  const FILE_GET = /^\/expenses\/import\/(import-\d{8}-[0-9a-f]{8}\.csv)$/;
  function route(path) {
    if (Object.hasOwn(PAGES, path)) return { render: PAGES[path], params: {} };
    let x = RUN_GET.exec(path);
    if (x) {
      return { params: { runId: x[1] }, render: async (ctx) => { // the rates of Claude's rows, fetched before the page shows them
        const run = ctx.runs.get(x[1]); const r = run?.status === 'done' ? readResult(ctx.runs, x[1]) : null; const h = home();
        if (r?.rows?.some((y) => y.currency !== h) && !decisions.all()[x[1]] && !held(dataDir)) await ensureRates(dataDir, r.rows.map((y) => ({ cur: y.currency, day: y.date })), h, fetchRates);
        return renderAsk(ctx, { decided: !!decisions.all()[x[1]] });
      } };
    }
    if ((x = new RegExp(`^/expenses/owed/(${PERSON_ID})$`).exec(path))) return { render: renderOwedPerson, params: { id: x[1] } };
    if ((x = ROW_GET.exec(path))) return { render: x[2] ? renderDelete : renderEdit, params: { id: x[1] } };
    if ((x = FILE_GET.exec(path))) return { render: renderImportFile, params: { file: x[1] } };
    if ((x = BILL_GET.exec(path)) && x[1] !== 'new') return { render: x[2] ? renderBillDelete : renderBill, params: { id: x[1] } };
    return null;
  }
  return { handle, route, decisions };
}
