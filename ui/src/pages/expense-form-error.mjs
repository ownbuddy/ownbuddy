// The page shown again when an Expenses form is refused (status 400): the same form with what was typed and the message.
// m is the match of EXP_POST (expenses-wiring.mjs), f the posted fields.
import { html } from '../html.mjs';
import { notice } from '../components.mjs';
import { renderNew, renderEdit } from './expense-list.mjs';
import { renderImport, renderBudgets, renderCurrency } from './expense-more.mjs';
import { renderBills, renderBill } from './expense-bills.mjs';
import { renderOwedNew, renderSplit, renderOwedPerson } from './expense-owed.mjs';

export function formErrorPage(ctx, path, m, f, msg) {
  const v = Object.fromEntries(['date', 'amount', 'refund', 'currency', 'category', 'merchant', 'note', 'charged', 'name', 'every', 'next'].map((k) => [k, f.get(k) ?? '']));
  return path === '/expenses/new' ? renderNew(ctx, { v, error: msg, again: true }) : m?.[1] === 'edit' ? renderEdit(ctx, { v: { ...v, rule: f.get('rule') === '1' }, error: msg })
      : path === '/expenses/import' ? renderImport(ctx, { error: msg }) : path === '/expenses/budgets' || path === '/expenses/category' ? renderBudgets(ctx, { error: msg }) : path === '/expenses/currency' ? renderCurrency(ctx, { error: msg })
        : path === '/expenses/owed/new' ? renderOwedNew(ctx, { v: Object.fromEntries(f), error: msg }) : path === '/expenses/owed/split' ? renderSplit(ctx, { v: Object.fromEntries(f), error: msg }) : m?.[9] === 'pay' ? renderOwedPerson({ ...ctx, params: { id: m[10] } }, { error: msg })
        : path === '/expenses/bills/new' ? renderBills(ctx, { v, error: msg }) : m?.[7] === 'edit' ? renderBill(ctx, { v, error: msg })
          : { status: 400, title: 'Please check', body: html`${notice(msg, 'danger')}<p><a href="${m?.[4] ? `/expenses/ask/${m[4]}` : '/expenses'}">Go back</a></p>` };
}
