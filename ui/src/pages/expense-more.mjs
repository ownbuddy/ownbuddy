// The Expenses "More" pages: /expenses/review (rows that need a category, with "always for this merchant"),
// /expenses/import and /expenses/import/<file> (a bank CSV: pick the columns, see what is new, import),
// /expenses/budgets (a monthly budget per category, new categories) and /expenses/currency (home currency, the rate
// source, rows that need a rate).
import { html, sens, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { notice } from '../components.mjs';
import { plural } from '../text.mjs';
import { readData } from '../files.mjs';
import { join } from 'node:path';
import { COMMON, money, formatCents, categoryFor } from '../data/money.mjs';
import { needsCategory, needsRate, savedAlready } from '../data/ledger.mjs';
import { readBank, bankRows, IMPORT_NAME } from '../data/bank-import.mjs';
import { expOf, expHeader, catLabel, shortDay } from './expenses.mjs';
import { here } from '../phone/words.mjs';

const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${String(v) === String(cur ?? '') ? html` selected` : ''}>${l}</option>`);
const err = (e) => (e ? notice(e, 'danger') : '');
const catOpts = (e, cur) => opt(Object.entries(e.cats).map(([k, c]) => [k, c.label]), cur);

export function renderReview(ctx) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Review', body: html`${expHeader(ctx, 'review')}${tooBigNote(e.tooBig)}` };
  const rows = needsCategory(e.ledger.rows).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 40);
  const left = needsCategory(e.ledger.rows).length;
  return {
    title: 'Rows that need a category',
    body: html`${expHeader(ctx, 'review', 'Pick a category for each row. Tick “always” and every row from that merchant goes there, now and on the next import.')}
${rows.length ? html`<form method="post" action="/expenses/review" class="card">${csrfInput(ctx.csrf)}<ul class="doc-list">${rows.map((r) => html`<li class="doc-item review-row"><div class="doc-main"><span class="doc-title">${r.merchant || 'No merchant'}</span><span class="doc-meta">${shortDay(r.date)} · ${sens(money(r.cents, r.currency))}${r.note ? ` · ${r.note}` : ''}</span></div>
<input type="hidden" name="id" value="${r.id}"><label class="visually-hidden" for="c-${r.id}">Category for ${r.merchant}</label><select id="c-${r.id}" name="cat-${r.id}"><option value="">Later</option>${catOpts(e, '')}</select>
${r.merchant ? html`<label class="check"><input type="checkbox" name="always-${r.id}" value="1"> Always for ${r.merchant}</label>` : ''}</li>`)}</ul>
${left > rows.length ? html`<p class="note">Showing 40 of ${left}. Save to see the next ones.</p>` : ''}<div class="row-actions"><button type="submit" class="btn btn-primary">Save categories</button></div></form>`
    : html`<section class="card empty-state"><h2>All rows have a category.</h2><p><a href="/expenses">Back to the overview</a></p></section>`}`,
  };
}

export function renderImport(ctx, { error } = {}) {
  return {
    status: error ? 400 : 200, title: 'Import bank CSV',
    body: html`${expHeader(ctx, 'import', here('Export the account from your online bank as CSV, then pick the file here. It stays on this computer.'))}${err(error)}
<form method="post" action="/expenses/import" enctype="multipart/form-data" class="card stack-form">${csrfInput(ctx.csrf)}
<label>Bank CSV file <input type="file" name="file" accept=".csv,text/csv" required></label>
<p class="note">Next you check which columns are the date, amount and merchant, and see what is new. Rows you already have are skipped. Money coming in is skipped.</p>
<div class="row-actions"><button type="submit" class="btn btn-primary">Read the file</button></div></form>`,
  };
}

// The mapped rows of an uploaded file, sorted into new and already saved.
export function importPlan(ctx, e, name, q) {
  const text = IMPORT_NAME.test(name) ? readData(join(ctx.dataDir, 'ui-state', 'expense-imports', name)) : null;
  if (text === null) return null;
  const bank = readBank(text);
  const col = (k) => { const v = q?.get?.(k); return v !== null && v !== undefined && /^-?\d{1,3}$/.test(v) ? Number(v) : bank.guess[k]; };
  const map = { date: col('date'), amount: col('amount'), merchant: col('merchant'), currency: col('currency') };
  const out = bankRows(bank, map, /^[A-Z]{3}$/.test(q?.get?.('cur') ?? '') ? q.get('cur') : e.home);
  const saved = savedAlready(e.ledger.rows, out.rows);
  const rows = out.rows.map((r, i) => ({ ...r, dup: saved[i], category: categoryFor(e.cats, r.merchant) || '' }));
  return { bank, map, rows, income: out.income, bad: out.bad };
}

export function renderImportFile(ctx) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Import', body: tooBigNote(e.tooBig) };
  const name = ctx.params.file;
  const p = importPlan(ctx, e, name, ctx.query);
  if (!p) return { status: 404, title: 'Not found', body: html`${expHeader(ctx, 'import')}<p class="empty">This file is gone. <a href="/expenses/import">Pick it again</a>.</p>` };
  const fresh = p.rows.filter((r) => !r.dup);
  const cols = [['-1', 'None'], ...p.bank.headers.map((h, i) => [String(i), h])];
  const pick = (k, label) => html`<label>${label} <select name="${k}">${opt(cols, String(p.map[k]))}</select></label>`;
  const cur = ctx.query?.get('cur') ?? e.home;
  const ok = p.map.date >= 0 && p.map.amount >= 0;
  return {
    title: 'Import bank CSV',
    body: html`${expHeader(ctx, 'import')}<form method="get" action="/expenses/import/${name}" class="card doc-form"><h2 class="wide">Which column is which?</h2>
${pick('date', 'Date')}${pick('amount', 'Amount')}${pick('merchant', 'Merchant or payee')}${pick('currency', 'Currency')}
<label>Currency when there is no column <select name="cur">${opt([...new Set([e.home, ...COMMON])].map((c) => [c, c]), cur)}</select></label>
<div class="row-actions wide"><button type="submit" class="btn btn-secondary">Show again</button></div></form>
<section class="card"><h2>What will be imported</h2>
${ok ? html`<p>${plural(fresh.length, 'new expense')}. ${plural(p.rows.length - fresh.length, 'row')} already saved, skipped. ${p.income ? `${plural(p.income, 'row')} of money coming in, skipped. ` : ''}${p.bad ? `${plural(p.bad, 'row')} not readable, skipped.` : ''}</p>
<p class="note">${plural(fresh.filter((r) => !r.category).length, 'row')} will need a category; you pick it in the review afterwards.</p>
<ul class="doc-list">${p.rows.slice(0, 8).map((r) => html`<li class="doc-item${r.dup ? ' is-dup' : ''}"><div class="doc-main"><span class="doc-title">${r.merchant || 'No merchant'}</span><span class="doc-meta">${shortDay(r.date)} · ${r.category ? catLabel(e.cats, r.category) : 'needs a category'}${r.dup ? ' · already saved' : ''}</span></div><span class="tx-amount">${sens(money(r.cents, r.currency))}</span></li>`)}</ul>
${p.rows.length > 8 ? html`<p class="note">And ${plural(p.rows.length - 8, 'more row')}.</p>` : ''}
<form method="post" action="/expenses/import/${name}" class="row-actions">${csrfInput(ctx.csrf)}${['date', 'amount', 'merchant', 'currency'].map((k) => html`<input type="hidden" name="${k}" value="${p.map[k]}">`)}<input type="hidden" name="cur" value="${cur}">
${fresh.length ? html`<button type="submit" class="btn btn-primary">Import ${plural(fresh.length, 'expense')}</button>` : ''}<button type="submit" formaction="/expenses/import-drop/${name}" class="btn btn-quiet">Cancel</button></form>`
    : notice('Pick the date and the amount column first.', 'warning')}</section>`,
  };
}

export function renderBudgets(ctx, { error } = {}) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Budgets', body: tooBigNote(e.tooBig) };
  return {
    status: error ? 400 : 200, title: 'Budgets',
    body: html`${expHeader(ctx, 'budgets', `A monthly budget per category, in ${e.home}. Leave one empty for no budget.`)}${err(error)}
<form method="post" action="/expenses/budgets" class="card doc-form">${csrfInput(ctx.csrf)}${Object.entries(e.cats).map(([k, c]) => html`<label>${c.label} <input name="b-${k}" inputmode="decimal" value="${c.budget ? formatCents(c.budget).replace(/\.00$/, '') : ''}" placeholder="No budget"></label>`)}
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Save budgets</button></div></form>
<form method="post" action="/expenses/category" class="card doc-form">${csrfInput(ctx.csrf)}<h2 class="wide">New category</h2>
<label>Name <input name="name" maxlength="40" required placeholder="Pets"></label><label>Merchant words, comma separated <input name="match" maxlength="300" placeholder="Pet shop, vet"></label>
<div class="row-actions wide"><button type="submit" class="btn btn-secondary">Add category</button></div></form>`,
  };
}

export function renderCurrency(ctx, { error } = {}) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Home currency', body: tooBigNote(e.tooBig) };
  const need = needsRate(e.ledger.rows, e.home).slice(0, 30);
  return {
    status: error ? 400 : 200, title: 'Home currency and rates',
    body: html`${expHeader(ctx, 'currency')}${err(error)}<form method="post" action="/expenses/currency" class="card doc-form">${csrfInput(ctx.csrf)}<h2 class="wide">Home currency</h2>
<label>All totals, budgets and bars in <select name="home">${opt([...new Set([e.home, ...COMMON])].map((c) => [c, c]), e.home)}</select></label>
<p class="note wide">Changing it converts nothing that is saved: rows in another currency get the rate of their own day again.</p><div class="row-actions wide"><button type="submit" class="btn btn-primary">Save</button></div></form>
<section class="card"><h2>Rates</h2><p>A row in another currency keeps what you paid, and gets the euro foreign exchange reference rate of the European Central Bank (ECB) for that day. On a weekend or a holiday the last business day before is used. The rates are kept in your expenses folder; only the currency codes and dates are sent to the ECB.</p>
<p class="note">The ECB rates are for information. When your bank charged a different amount, open the row and type what the bank charged.</p>
${need.length ? html`<h3>${plural(need.length, 'row')} need a rate</h3><ul class="doc-list">${need.map((r) => html`<li class="doc-item"><div class="doc-main"><a class="doc-title" href="/expenses/t/${r.id}">${r.merchant || 'No merchant'}</a><span class="doc-meta">${shortDay(r.date)} · ${sens(money(r.cents, r.currency))}</span></div></li>`)}</ul>
<form method="post" action="/expenses/rates" class="row-actions">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-secondary">Get the rates now</button></form>
<p class="note">A currency the ECB does not publish needs the amount the bank charged. Dirhams (AED) and the other Gulf currencies fixed to the US dollar go through the dollar rate.</p>` : html`<p class="note">Every row has a rate.</p>`}</section>`,
  };
}
