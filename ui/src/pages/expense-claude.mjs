// GET /expenses/ask/<run id>: what Claude made of the Expenses Ask box. Working (refreshes by itself), a question back,
// an answer about spending (with a small bar chart), or the rows to check: each row can be changed in place, unticked,
// and shows its conversion to the home currency before Save. A repeating bill can be added as a recurring bill too.
// Rows already saved (same day, amount, currency and merchant) are marked and unticked. Nothing is written until Save.
import { youAsked } from './you-asked.mjs';
import { failedBox } from './codex-failed.mjs';
import { html, raw, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { COMMON, formatCents, money, categoryFor } from '../data/money.mjs';
import { readRates, convert } from '../data/rates.mjs';
import { isDuplicate } from '../data/ledger.mjs';
import { EVERY } from '../data/bills.mjs';
import { askBack } from './ask-back.mjs';
import { loadPeopleBook } from '../data/people-book.mjs';

const OWE_WAYS = [['lent', 'I lent them money'], ['borrowed', 'They lent me money'], ['paid-them', 'I paid them back'], ['paid-me', 'They paid me back'], ['split-they', 'Their share of a bill I paid'], ['split-me', 'My share of a bill they paid']];
import { expOf, shortDay, bar } from './expenses.mjs';
import { aiOfRun, writtenBy } from '../ai-words.mjs';
import { retryParts } from './named-ai.mjs';

const BACK = ['/expenses', 'Expenses'];
export const readResult = (runs, id) => { try { return JSON.parse(runs.readFile(id, 'result.json') || 'null'); } catch { return null; } };
const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${String(v) === String(cur ?? '') ? html` selected` : ''}>${l}</option>`);

// The conversion line of one row, from the cached rates.
export function convLine(rates, r, home) {
  if (r.currency === home) return '';
  const c = convert(rates, r.cents, r.currency, home, r.date);
  return c ? html`<p class="tx-conv">${sens(`${money(r.cents, r.currency)} · 1 ${r.currency} = ${c.rate} ${home}, rate of ${shortDay(c.rateDate)} → ${money(c.homeCents, home)}`)}</p>`
    : html`<p class="tx-conv"><span class="badge badge-warn">Rate needed</span> No ECB rate for ${r.currency} yet. It is saved with "rate needed"; type what the bank charged later.</p>`;
}

// Claude's side of a question that was saved or cancelled: the words stay, the buttons are gone.
function answered(r, ai) {
  if (!r) return '';
  if (r.ask) return html`<section class="card private"><p>${ai.Name} asked: ${r.ask}</p></section>`;
  if (r.message) return html`<section class="card private"><p>${r.message}</p></section>`;
  if (r.answer) return html`<section class="card report private"><p>${r.answer.figure ?? ''}</p><p>${r.answer.text}</p></section>`;
  const row = (date, cents, currency, what, note) => html`<li>${date}: ${what}, ${money(cents, currency)}${note ? `, ${note}` : ''}</li>`;
  const bill = r.recurring;
  return html`<section class="card private"><p>${r.title}</p><ul>${(r.rows ?? []).map((x) => row(x.date, x.cents, x.currency, x.merchant, x.note))}${(r.owe ?? []).map((o) => row(o.date, o.cents, o.currency, `${OWE_WAYS.find(([k]) => k === o.way)?.[1] ?? 'Money owed'} (${o.name})`, o.note))}</ul>${bill ? html`<p>Recurring bill: ${bill.name}, ${money(bill.cents, bill.currency)}</p>` : ''}</section>`;
}

export function renderAsk(ctx, { decided }) {
  const id = ctx.params.runId;
  const run = ctx.runs.get(id);
  const back = run?.params?.mode === 'owed' || run?.params?.mode === 'message' ? ['/expenses/owed', 'Money owed'] : BACK;
  if (!run || run.kind !== 'expense-ask') return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: back })}<p class="empty">This answer is not known.</p>` };
  const n = run.params?.receipts?.length ?? 0;
  const words = String(run.params?.text ?? '').split('\n')[0] || (n ? `${n === 1 ? 'A receipt' : `${n} receipts`}` : '');
  const c = csrfInput(ctx.csrf);
  const ai = aiOfRun(run);
  if (run.status === 'queued' || run.status === 'running') {
    return { title: `${ai.Name} is working on it`, body: html`${raw('<meta http-equiv="refresh" content="2">')}${pageHeader({ title: `${ai.Name} is working on it`, back: back })}
<section class="card" role="status"><p>“${words}”</p><p class="note">${n ? 'Reading a receipt takes up to a minute. ' : ''}This page updates by itself. You can leave it: the result waits under Tasks.</p>
<form method="post" action="/tasks/cancel/${id}">${c}<button type="submit" class="btn btn-quiet">Stop</button></form></section>` };
  }
  if (run.status !== 'done') {
    const retry = retryParts(ctx, run);
    return { title: `${ai.Name} could not do it`, body: html`${pageHeader({ title: `${ai.Name} could not do it`, back: back })}${youAsked(words)}${failedBox(ctx, run, notice(run.error || 'This did not finish.', 'danger'))}
<div class="row-actions"><form method="post" action="/expenses/again/${id}">${c}${retry.field}<button type="submit" class="btn btn-primary">Try again</button></form><a class="btn btn-secondary" href="/expenses/new">Add by hand</a></div>${retry.note}` };
  }
  const r = readResult(ctx.runs, id);
  if (!r || decided) return { title: 'Done', body: html`${pageHeader({ title: 'Nothing waiting', back: back })}${youAsked(words)}<p class="empty">This answer was saved or cancelled already.</p>${answered(r, ai)}` };
  const cancel = html`<form method="post" action="/expenses/skip/${id}">${c}<button type="submit" class="btn btn-quiet">Cancel</button></form>`;
  if (r.ask) return { title: `${ai.Name} asks`, body: html`${pageHeader({ title: `${ai.Name} asks`, back: back })}${askBack(ctx, { ...r, ai, plain: true, action: `/expenses/answer/${id}`, said: words, cancel: [`/expenses/skip/${id}`, 'Cancel'] })}` };
  if (r.message) {
    const who = run.params?.personId;
    return { title: 'A friendly message', body: html`${pageHeader({ title: `A message for ${run.params?.person ?? 'them'}`, back: who ? [`/expenses/owed/${who}`, 'Back'] : BACK })}${writtenBy(ai)}${youAsked(words)}<section class="card">
<label for="msg-draft" class="visually-hidden">Message</label><textarea id="msg-draft" rows="5">${r.message}</textarea><p class="note">Change it if you like, then copy it into your chat app. Nothing is sent from here.</p>
<div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="msg-draft" hidden>Copy message</button><a class="btn btn-quiet" href="${who ? `/expenses/owed/${who}` : '/expenses/owed'}">Done</a></div><script src="/static/copy.js" defer></script></section>` };
  }
  if (r.answer) {
    const a = r.answer;
    const top = Math.max(1, ...a.bars.map((b) => b.value));
    return { title: a.title, body: html`${pageHeader({ title: a.title, back: back })}${writtenBy(ai)}${youAsked(words)}<section class="card report">${a.figure ? html`<p class="big-figure">${sens(a.figure)}</p>` : ''}<p>${a.text}</p>
${a.bars.length ? html`<ul class="bars">${a.bars.map((b) => html`<li class="bar-row"><span class="bar-label">${b.label}</span><span class="bar-num">${sens(b.value.toFixed(2))}</span>${bar((b.value / top) * 100)}</li>`)}</ul>` : ''}
<p class="note">From the totals in your expenses file.</p><div class="row-actions"><a class="btn btn-secondary" href="/expenses#ask">Ask something else</a>${cancel}</div></section>` };
  }
  const e = expOf(ctx);
  const home = e.home ?? 'EUR';
  const rates = readRates(ctx.dataDir);
  const cats = Object.entries(e.cats ?? {}).map(([k, x]) => [k, x.label]);
  const owe = r.owe ?? [];
  const people = loadPeopleBook(ctx.dataDir).rows;
  const rows = r.rows.map((x) => ({ ...x, category: x.category || categoryFor(e.cats ?? {}, x.merchant) || '' }));
  const dup = rows.map((x) => !e.tooBig && isDuplicate(e.ledger.rows, x));
  const sum = rows.reduce((s, x) => s + x.cents, 0);
  const curs = (cur) => opt([...new Set([home, ...COMMON, cur])].map((x) => [x, x]), cur);
  const rc = r.recurring;
  return {
    title: r.title,
    body: html`${pageHeader({ title: r.title, sub: 'Check the rows, change anything that is not right, then save.', back: back })}${youAsked(words)}
<form method="post" action="/expenses/save/${id}" class="card exp-check">${c}
${r.total && r.total !== sum && rows.length > 1 ? notice(`The rows add up to ${formatCents(sum)}, the receipt total is ${formatCents(r.total)}. Please check the amounts.`, 'warning') : ''}
<ol class="exp-rows">${rows.map((x, i) => html`<li class="exp-row${dup[i] ? ' is-dup' : ''}"><label class="check"><input type="checkbox" name="keep" value="${i}"${dup[i] ? '' : html` checked`}> Save this row${dup[i] ? html` <span class="badge badge-warn">Already saved</span>` : ''}</label>
<div class="exp-row-fields"><label>Date <input type="date" name="date${i}" value="${x.date}" max="${ctx.today}"></label><label>Amount <input name="amount${i}" inputmode="decimal" value="${formatCents(Math.abs(x.cents))}"></label>
<label>Currency <select name="currency${i}">${curs(x.currency)}</select></label><label>Category <select name="category${i}"><option value="">Uncategorised</option>${opt(cats, x.category)}</select></label>
<label class="wide">Merchant <input name="merchant${i}" value="${x.merchant}" maxlength="120"></label><label class="wide">Note <input name="note${i}" value="${x.note}" maxlength="300"></label>
<label class="wide check"><input type="checkbox" name="refund${i}" value="1"${x.cents < 0 ? html` checked` : ''}> This is money back (a refund)</label></div>
${convLine(rates, x, home)}</li>`)}</ol>
${owe.length ? html`<h2>Money owed</h2><ol class="exp-rows">${owe.map((o, i) => html`<li class="exp-row"><label class="check"><input type="checkbox" name="keepowe" value="${i}" checked> Save this</label>
<div class="exp-row-fields"><label>Person <select name="oid${i}">${people.some((p) => p.name.toLowerCase() === o.name.toLowerCase()) ? '' : html`<option value="">New: ${o.name}</option>`}${opt(people.map((p) => [p.id, p.name]), people.find((p) => p.name.toLowerCase() === o.name.toLowerCase())?.id ?? '')}</select></label><input type="hidden" name="oname${i}" value="${o.name}">
<label>What happened <select name="oway${i}">${opt(OWE_WAYS, o.way)}</select></label><label>Amount <input name="oamount${i}" inputmode="decimal" value="${formatCents(o.cents)}"></label>
<label>Currency <select name="ocurrency${i}">${curs(o.currency)}</select></label><label>Date <input type="date" name="odate${i}" value="${o.date}" max="${ctx.today}"></label><label class="wide">Note <input name="onote${i}" value="${o.note}" maxlength="200"></label></div></li>`)}</ol>` : ''}
${rc ? html`<fieldset class="exp-bill"><legend>Add as a recurring bill</legend><label class="check"><input type="checkbox" name="bill" value="1" checked> Yes, remind me each time</label>
<div class="exp-row-fields"><label>Name <input name="bname" value="${rc.name}" maxlength="80"></label><label>Amount <input name="bamount" inputmode="decimal" value="${formatCents(rc.cents)}"></label>
<label>Currency <select name="bcurrency">${curs(rc.currency)}</select></label><label>How often <select name="bevery">${opt(EVERY, rc.every)}</select></label>
<label>Next date <input type="date" name="bnext" value="${rc.next}" min="${ctx.today}"></label><label>Category <select name="bcategory"><option value="">Uncategorised</option>${opt(cats, rc.category)}</select></label></div></fieldset>` : ''}
${n ? html`<label class="check"><input type="checkbox" name="receipt" value="1" checked> Keep the receipt file in my expenses folder</label>` : ''}
<div class="row-actions"><button type="submit" class="btn btn-primary">Save</button></div>${writtenBy(ai)}</form>${cancel}`,
  };
}
