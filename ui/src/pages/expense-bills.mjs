// Expenses: GET /expenses/bills (recurring bills by next date, Mark paid, Add a bill), /expenses/bills/<id> (change one)
// and /expenses/bills/<id>/delete. "Mark paid" saves the bill as an expense and moves it to its next date.
import { html, sens, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { plural } from '../text.mjs';
import { daysBetween } from '../dates.mjs';
import { COMMON, money, formatCents } from '../data/money.mjs';
import { EVERY } from '../data/bills.mjs';
import { expOf, expHeader, catLabel, shortDay } from './expenses.mjs';
import { aiOfTask } from '../ai-words.mjs';

const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${String(v) === String(cur ?? '') ? html` selected` : ''}>${l}</option>`);
const everyLabel = (k) => EVERY.find(([v]) => v === k)?.[1] ?? 'Monthly';
const when = (next, today) => {
  if (!next) return 'No date';
  const d = daysBetween(today, next);
  return d < 0 ? `${shortDay(next)}, ${plural(-d, 'day')} ago` : d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `${shortDay(next)}, in ${plural(d, 'day')}`;
};

function billForm(ctx, e, { action, v, error = '', submit }) {
  return html`${error ? notice(error, 'danger') : ''}<form method="post" action="${action}" class="card doc-form" id="bill-form">${csrfInput(ctx.csrf)}
<label>Name <input name="name" value="${v.name ?? ''}" maxlength="80" required placeholder="Phone contract"></label>
<label>Amount <input name="amount" inputmode="decimal" value="${v.amount ?? ''}" required placeholder="29.99"></label>
<label>Currency <select name="currency">${opt([...new Set([e.home, ...COMMON, v.currency ?? e.home])].map((c) => [c, c]), v.currency ?? e.home)}</select></label>
<label>How often <select name="every">${opt(EVERY, v.every ?? 'month')}</select></label>
<label>Next date <input type="date" name="next" value="${v.next ?? ''}" required></label>
<label>Category <select name="category"><option value="">Uncategorised</option>${opt(Object.entries(e.cats).map(([k, c]) => [k, c.label]), v.category)}</select></label>
<p class="note wide">The next date also shows in Reminders.</p><div class="row-actions wide"><button type="submit" class="btn btn-primary">${submit}</button><a class="btn btn-quiet" href="/expenses/bills">Cancel</a></div></form>`;
}

export function renderBills(ctx, { v, error } = {}) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Bills', body: html`${expHeader(ctx, 'bills')}${tooBigNote(e.tooBig)}` };
  const bills = [...e.bills].sort((a, b) => (a.next || '9').localeCompare(b.next || '9'));
  const monthly = bills.filter((b) => b.currency === e.home && b.cents).reduce((n, b) => n + Math.round(b.cents * ({ month: 1, quarter: 1 / 3, year: 1 / 12, week: 52 / 12 }[b.every] ?? 1)), 0);
  const c = csrfInput(ctx.csrf);
  return {
    status: error ? 400 : 200, title: 'Bills',
    body: html`${expHeader(ctx, 'bills', bills.length ? sens(`${plural(bills.length, 'recurring bill')}, about ${money(monthly, e.home)} a month.`) : '')}
${error ? notice(error, 'danger') : ''}
${bills.length ? html`<section class="card"><ul class="doc-list">${bills.map((b) => {
    const late = b.next && b.next < ctx.today;
    return html`<li class="doc-item bill-item${late ? ' is-late' : ''}"><div class="doc-main"><a class="doc-title" href="/expenses/bills/${b.id}">${b.name}</a>
<span class="doc-meta">${everyLabel(b.every)} · ${catLabel(e.cats, b.category)} · next: ${when(b.next, ctx.today)}</span></div>
<span class="tx-amount">${b.cents === null ? 'No amount' : sens(money(b.cents, b.currency))}</span>
${b.cents !== null && b.next ? html`<form method="post" action="/expenses/bills/paid/${b.id}">${c}<button type="submit" class="btn btn-sm btn-secondary">Mark paid</button></form>` : ''}</li>`;
  })}</ul><p class="note">Mark paid saves the bill as an expense and moves it to the next date.</p></section>`
    : html`<section class="card empty-state"><h2>No recurring bills yet.</h2><p class="empty">Add rent, phone, internet, insurance or a subscription. Or tell ${aiOfTask(ctx, 'expense-ask').name} on the overview${aiOfTask(ctx, 'expense-ask').id === 'claude' ? ', or take a photo of the bill' : ''}.</p></section>`}
<h2 id="add-bill">Add a bill</h2>${billForm(ctx, e, { action: '/expenses/bills/new', v: v ?? {}, submit: 'Add bill' })}`,
  };
}

const gone = () => ({ status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: ['/expenses/bills', 'Bills'] })}<p class="empty">This bill is not there any more.</p>` });

export function renderBill(ctx, { v, error } = {}) {
  const e = expOf(ctx);
  const b = e.tooBig ? null : e.bills.find((x) => x.id === ctx.params.id);
  if (!b) return gone();
  const val = v ?? { name: b.name, amount: b.cents === null ? '' : formatCents(b.cents), currency: b.currency, every: b.every, next: b.next, category: b.category };
  return {
    status: error ? 400 : 200, title: b.name,
    body: html`${pageHeader({ title: b.name, back: ['/expenses/bills', 'Bills'] })}${billForm(ctx, e, { action: `/expenses/bills/edit/${b.id}`, v: val, error, submit: 'Save' })}
<div class="row-actions"><a class="btn btn-quiet" href="/expenses/bills/${b.id}/delete">Stop this bill</a></div>`,
  };
}

export function renderBillDelete(ctx) {
  const e = expOf(ctx);
  const b = e.tooBig ? null : e.bills.find((x) => x.id === ctx.params.id);
  if (!b) return gone();
  return {
    title: 'Stop this bill?',
    body: html`${pageHeader({ title: 'Stop this bill?', back: [`/expenses/bills/${b.id}`, b.name] })}<section class="card confirm"><p>${b.name} is removed from your bills and from Reminders. Expenses already saved stay.</p>
<div class="confirm-buttons"><form method="post" action="/expenses/bills/delete/${b.id}">${csrfInput(ctx.csrf)}<button type="submit" class="btn btn-danger">Stop the bill</button></form><a class="btn btn-quiet" href="/expenses/bills/${b.id}">Keep</a></div></section>`,
  };
}
