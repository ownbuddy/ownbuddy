// Expenses: GET /expenses/transactions (search, sort, category chips, month switcher), /expenses/new (Add by hand, with
// the small Ask box that fills it from your words), /expenses/t/<id> (edit, recategorise with "always put this merchant
// in", the amount the bank really charged) and /expenses/t/<id>/delete.
import { html, sens, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { plural } from '../text.mjs';
import { monthKey, prevMonth } from '../dates.mjs';
import { COMMON, money, formatCents } from '../data/money.mjs';
import { month, findRow } from '../data/ledger.mjs';
import { expOf, expHeader, txLine, catLabel, monthName, nextMonth, shortDay } from './expenses.mjs';
import { fillBox, fillState, filledClass, filledMark } from './speak.mjs';

const SORTS = [['new', 'Newest first'], ['big', 'Biggest first']];
const err = (e) => (e ? html`<div class="notice notice-danger" role="alert" id="exp-err">${e}</div>` : '');
const notFound = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: ['/expenses/transactions', 'Transactions'] })}<p class="empty">This expense is not there any more. It may have changed; please go back and open it again.</p>` });
const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${String(v) === String(cur ?? '') ? html` selected` : ''}>${l}</option>`);
const curList = (home, cur) => [...new Set([home, ...COMMON, ...(cur ? [cur] : [])])].map((c) => [c, c]);

export function renderTransactions(ctx) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Transactions', body: html`${expHeader(ctx, 'transactions')}${tooBigNote(e.tooBig)}` };
  const q = ctx.query;
  const key = /^\d{4}-\d{2}$/.test(q?.get('month') ?? '') ? q.get('month') : monthKey(ctx.today);
  const cat = Object.hasOwn(e.cats, q?.get('cat') ?? '') || q?.get('cat') === 'uncategorised' ? q.get('cat') : '';
  const sort = SORTS.some(([k]) => k === q?.get('sort')) ? q.get('sort') : 'new';
  const find = (q?.get('q') ?? '').trim().slice(0, 80).toLowerCase();
  const m = month(e.ledger.rows, key, e.home);
  let rows = m.rows.filter((r) => (!cat || (r.category || 'uncategorised') === cat) && (!find || `${r.merchant} ${r.note}`.toLowerCase().includes(find)));
  if (sort === 'big') rows = [...rows].sort((a, b) => (b.homeCents ?? b.cents) - (a.homeCents ?? a.cents));
  const link = (over) => { const s = new URLSearchParams({ month: key, ...(cat ? { cat } : {}), ...(find ? { q: find } : {}), ...(sort !== 'new' ? { sort } : {}), ...over }); for (const [k, v] of [...s]) if (!v) s.delete(k); return `/expenses/transactions?${s}`; };
  const used = [...new Set(m.rows.map((r) => r.category || 'uncategorised'))];
  const chips = html`<nav class="utabs" aria-label="Filter by category"><a href="${link({ cat: '' })}"${!cat ? html` aria-current="page"` : ''}>All <span class="utab-count">${m.rows.length}</span></a>${used.map((k) => html`<a href="${link({ cat: k })}"${k === cat ? html` aria-current="page"` : ''}>${catLabel(e.cats, k === 'uncategorised' ? '' : k)} <span class="utab-count">${m.rows.filter((r) => (r.category || 'uncategorised') === k).length}</span></a>`)}</nav>`;
  const tools = html`<div class="row-head"><span class="month-nav"><a href="${link({ month: prevMonth(key) })}" aria-label="${monthName(prevMonth(key))}">‹ ${monthName(prevMonth(key)).slice(0, 3)}</a><strong>${monthName(key)}</strong><a href="${link({ month: nextMonth(key) })}" aria-label="${monthName(nextMonth(key))}">${monthName(nextMonth(key)).slice(0, 3)} ›</a></span><a class="btn btn-sm btn-primary" href="/expenses/new">+ Add by hand</a></div>
<form method="get" action="/expenses/transactions" class="exp-find" role="search"><input type="hidden" name="month" value="${key}">${cat ? html`<input type="hidden" name="cat" value="${cat}">` : ''}
<label for="exp-q" class="visually-hidden">Search merchants and notes</label><input type="search" id="exp-q" name="q" value="${find}" maxlength="80" placeholder="Search merchants and notes">
<label for="exp-sort" class="visually-hidden">Sort</label><select id="exp-sort" name="sort">${opt(SORTS, sort)}</select><button type="submit" class="btn btn-secondary">Show</button></form>`;
  return {
    title: 'Transactions',
    body: html`${expHeader(ctx, 'transactions')}<section class="card">${tools}${chips}
${rows.length ? html`<ul class="doc-list">${rows.map((r) => txLine(r, e.cats, e.home))}</ul><p class="note">${plural(rows.length, 'row')}.</p>` : html`<p class="empty">No expenses match.</p>`}</section>`,
  };
}

// The add and edit form. v: values; filled: names Claude filled.
function expenseForm(ctx, e, { action, v, error, filled = new Set(), submit = 'Save', cancel = '/expenses', rateField = false, again = false }) {
  const fm = (n) => (filled.has(n) ? filledMark({ filled }, n) : '');
  const fc = (n) => filledClass({ filled }, n);
  const back = v.refund === '1' || /^\s*-/.test(v.amount ?? ''); // money back: shown without the minus, with the box ticked
  return html`${err(error)}<form method="post" action="${action}" class="card doc-form" id="exp-form">${csrfInput(ctx.csrf)}
<label>Date${fm('date')} <input name="date" type="date" value="${v.date ?? ctx.today}" max="${ctx.today}" required class="${fc('date').trim()}"></label>
<label>Amount${fm('amount')} <input name="amount" inputmode="decimal" value="${String(v.amount ?? '').replace(/^\s*-\s*/, '')}" required placeholder="12.50" class="${fc('amount').trim()}"${error && /amount/i.test(error) ? html` aria-invalid="true" aria-describedby="exp-err"` : ''}></label>
<label>Currency${fm('currency')} <select name="currency" class="${fc('currency').trim()}">${opt(curList(e.home, v.currency), v.currency ?? e.home)}</select></label>
<label>Category${fm('category')} <select name="category" class="${fc('category').trim()}"><option value="">Let the merchant rules pick</option>${opt(Object.entries(e.cats).map(([k, c]) => [k, c.label]), v.category)}</select></label>
<label>Merchant${fm('merchant')} <input name="merchant" value="${v.merchant ?? ''}" maxlength="120" class="${fc('merchant').trim()}"></label>
<label>Note${fm('note')} <input name="note" value="${v.note ?? ''}" maxlength="300" class="${fc('note').trim()}"></label>
<label class="wide check"><input type="checkbox" name="refund" value="1"${back ? html` checked` : ''}> This is money back (a refund)</label>
${rateField ? html`<label class="wide">The bank charged me, in ${e.home} (optional, replaces the ECB rate) <input name="charged" inputmode="decimal" value="${v.charged ?? ''}" placeholder="21.10"></label>` : ''}
${v.merchant !== undefined && rateField ? html`<label class="wide check"><input type="checkbox" name="rule" value="1"${v.rule ? html` checked` : ''}> Always put this merchant in this category (also changes its older rows)</label>` : ''}
<div class="row-actions wide"><button type="submit" class="btn btn-primary">${submit}</button>${again ? html`<button type="submit" name="again" value="1" class="btn btn-secondary">Add it anyway</button>` : ''}<a class="btn btn-quiet" href="${cancel}">Cancel</a></div></form>`;
}

// GET /expenses/new (and again with the error after a refused POST).
export function renderNew(ctx, { v, error, again = false } = {}) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Add an expense', body: tooBigNote(e.tooBig) };
  const st = v || error ? { v: {}, filled: new Set(), note: '' } : fillState(ctx, 'expense-add');
  const fv = { ...st.v };
  if (fv.category && !e.cats[fv.category]) delete fv.category;
  return {
    status: error ? 400 : 200, title: 'Add an expense',
    body: html`${pageHeader({ title: 'Add an expense', back: ['/expenses', 'Expenses'] })}
${fillBox(ctx, 'expense-add', { placeholder: 'Twelve fifty at Bakery Sun this morning, eating out' })}${st.note}
${expenseForm(ctx, e, { action: '/expenses/new', v: v ?? fv, error, filled: st.filled, again: again && /saved already/.test(error ?? '') })}`,
  };
}

export function renderEdit(ctx, { v, error } = {}) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Edit', body: tooBigNote(e.tooBig) };
  const r = findRow(e.ledger, ctx.params.id);
  if (!r) return notFound();
  const others = e.ledger.rows.filter((x) => x.ok && x !== r && x.merchant && x.merchant.toLowerCase() === r.merchant.toLowerCase()).length;
  const val = v ?? { date: r.date, amount: formatCents(r.cents), currency: r.currency, category: r.category, merchant: r.merchant, note: r.note,
    charged: r.currency !== e.home && r.homeCents !== null && r.rate && !r.rateDate ? formatCents(Math.abs(r.homeCents)) : '' }; // what the bank charged stays, until the box is emptied
  const conv = r.currency === e.home ? '' : r.homeCents === null ? html`<p class="note">No rate yet for ${r.currency} on ${shortDay(r.date)}. Type what the bank charged, or fill rates in <a href="/expenses/currency">Home currency and rates</a>.</p>`
    : html`<p class="note">${sens(`Paid ${money(r.cents, r.currency)}, 1 ${r.currency} = ${r.rate} ${e.home}${r.rateDate ? `, rate of ${shortDay(r.rateDate)}` : ''}, so ${money(r.homeCents, e.home)}.`)}${r.rate && !r.rateDate ? ' The amount the bank charged was typed in.' : ' Rate: ECB reference rate.'}</p>`;
  return {
    status: error ? 400 : 200, title: `${r.merchant || 'Expense'}`,
    body: html`${pageHeader({ title: html`${r.merchant || 'Expense'}, ${sens(money(r.cents, r.currency))}`, back: ['/expenses/transactions', 'Transactions'] })}${conv}
${expenseForm(ctx, e, { action: `/expenses/edit/${r.id}`, v: { ...val, rule: !!v?.rule }, error, rateField: true, cancel: '/expenses/transactions' })}
${others ? html`<p class="note">${plural(others, 'older row')} from <span class="private">${r.merchant}</span>.</p>` : ''}
<div class="row-actions"><a class="btn btn-quiet" href="/expenses/t/${r.id}/delete">Delete</a></div><p class="note">Source: ${r.source || 'not noted'}${catLabel(e.cats, r.category) ? '' : ''}</p>`,
  };
}

export function renderDelete(ctx) {
  const e = expOf(ctx);
  const r = e.tooBig ? null : findRow(e.ledger, ctx.params.id);
  if (!r) return notFound();
  return {
    title: 'Delete this expense?',
    body: html`${pageHeader({ title: 'Delete this expense?', back: [`/expenses/t/${r.id}`, r.merchant || 'Expense'] })}<section class="card confirm">
<p>${r.merchant || 'This expense'}, ${sens(money(r.cents, r.currency))} on ${shortDay(r.date)}. The month totals update. You cannot undo it.</p>
<div class="confirm-buttons"><form method="post" action="/expenses/delete/${r.id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-danger">Delete</button></form><a class="btn btn-quiet" href="/expenses/t/${r.id}">Keep</a></div></section>`,
  };
}
