// Expenses → Money owed. GET /expenses/owed: three tiles (owed to you, you owe, net in the home currency), the Ask box,
// one row per person with Got paid / I paid / Remind me, or "All square". /expenses/owed/new: I lent or borrowed.
// /expenses/owed/split: split a bill (equal, exact or percent; only my share becomes an expense). /expenses/owed/<id>:
// the balance with one person, the history, record a payment (part or settle up, and how), a friendly message by Claude.
// Every amount is masked in mask mode. Works without JavaScript.
import { html, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { COMMON, money } from '../data/money.mjs';
import { readRates, convert } from '../data/rates.mjs';
import { loadOwed, balances, totals, HOWS_PAID } from '../data/owed.mjs';
import { loadPeopleBook } from '../data/people-book.mjs';
import { expOf, expHeader, expAsk, shortDay, SAID } from './expenses.mjs';
import { aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { aiField } from './named-ai.mjs';

const opt = (list, cur) => list.map(([v, l]) => html`<option value="${v}"${String(v) === String(cur ?? '') ? html` selected` : ''}>${l}</option>`);
const err = (e) => (e ? html`<div class="notice notice-danger" role="alert">${e}</div>` : '');
const list = (m) => [...m].map(([c, v]) => money(Math.abs(v), c)).join(' and ');

// Everything the owed pages read.
export function owedOf(ctx) {
  const rows = loadOwed(ctx.dataDir);
  const people = loadPeopleBook(ctx.dataDir).rows;
  const name = (id) => people.find((p) => p.id === id)?.name ?? id;
  return { rows, bal: balances(rows), people, name };
}
// The section bar badge: how many people have an open balance ('' when none).
export const owedBadge = (ctx) => { try { const n = balances(loadOwed(ctx.dataDir)).size; return n ? String(n) : ''; } catch { return ''; } };

// The sentence of one person's balance: "owes you 20.00 EUR" / "you owe 15.00 USD" / both.
export function balanceText(p, name) {
  const pos = new Map([...p].filter(([, v]) => v > 0)); const neg = new Map([...p].filter(([, v]) => v < 0));
  return [pos.size ? `${name} owes you ${list(pos)}` : '', neg.size ? `you owe ${name} ${list(neg)}` : ''].filter(Boolean).join(', and ');
}
// The short line on the list: "Owes you 20.00 EUR", "You owe them 15.00 USD", or both.
export function shortText(p) {
  const pos = new Map([...p].filter(([, v]) => v > 0)); const neg = new Map([...p].filter(([, v]) => v < 0));
  return [pos.size ? `Owes you ${list(pos)}` : '', neg.size ? `You owe them ${list(neg)}` : ''].filter(Boolean).join('. ');
}
// The net in the home currency with today's cached rates: { cents, notes: ['1 USD = 0.92 EUR, rate of 18 Dec'], missing }.
export function netHome(ctx, bal, home) {
  const rates = readRates(ctx.dataDir);
  let cents = 0; const notes = new Set(); const missing = new Set();
  for (const p of bal.values()) for (const [c, v] of p) {
    const x = convert(rates, v, c, home, ctx.today);
    if (!x) { missing.add(c); continue; }
    cents += x.homeCents;
    if (c !== home) notes.add(`1 ${c} = ${x.rate} ${home}, rate of ${shortDay(x.rateDate)}`);
  }
  return { cents, notes: [...notes], missing: [...missing] };
}

export function renderOwed(ctx) {
  const e = expOf(ctx);
  const o = owedOf(ctx);
  const home = e.home ?? 'EUR';
  const t = totals(o.bal);
  const net = netHome(ctx, o.bal, home);
  const tile = (label, v, sub = '') => html`<div class="stat"><span class="stat-label">${label}</span><span class="stat-value">${v}</span>${sub ? html`<span class="stat-sub">${sub}</span>` : ''}</div>`;
  const tiles = html`<div class="stat-grid exp-tiles">${tile('Owed to you', t.owedToMe.size ? sens(list(t.owedToMe)) : 'Nothing')}${tile('You owe', t.iOwe.size ? sens(list(t.iOwe)) : 'Nothing')}
${tile(`Net in ${home}`, sens(`${net.cents > 0 ? '+' : net.cents < 0 ? '−' : ''}${money(Math.abs(net.cents), home)}`), html`${net.notes.join('; ')}${net.missing.length ? ` ${net.missing.join(', ')} left out: no rate yet.` : ''}`)}</div>`;
  const people = [...o.bal].sort((a, b) => o.name(a[0]).localeCompare(o.name(b[0])));
  const c = csrfInput(ctx.csrf);
  const rows = people.length ? html`<section class="card"><h2>People</h2><ul class="doc-list">${people.map(([id, p]) => {
    const theyOwe = [...p.values()].some((v) => v > 0); const iOwe = [...p.values()].some((v) => v < 0);
    return html`<li class="doc-item owe-item"><div class="doc-main"><a class="doc-title" href="/expenses/owed/${id}">${o.name(id)}</a><span class="doc-meta">${sens(shortText(p))}</span></div>
<div class="row-actions">${theyOwe ? html`<a class="btn btn-sm btn-secondary" href="/expenses/owed/${id}#pay">Got paid</a>` : ''}${iOwe ? html`<a class="btn btn-sm btn-secondary" href="/expenses/owed/${id}#pay">I paid</a>` : ''}
${theyOwe ? html`<form method="post" action="/expenses/owed/remind/${id}">${c}<button type="submit" class="btn btn-sm btn-quiet">Remind me</button></form>` : ''}</div></li>`;
  })}</ul></section>`
    : html`<section class="card empty-state"><h2>All square.</h2><p class="empty">Nobody owes you and you owe nobody. Say “I lent Sam 20 euros” or split a bill.</p></section>`;
  return {
    title: 'Money owed',
    body: html`${expHeader(ctx, 'owed', people.length ? `${people.length === 1 ? 'One person has' : `${people.length} people have`} an open balance. Each debt stays in its own currency.` : '')}
${expAsk(ctx, { chips: ['I lent Sam 20 euros for lunch', 'Ann paid the taxi, 18 euros, split it', 'Ben paid me back 10'], mode: 'owed' })}
${tiles}<div class="row-actions"><a class="btn btn-primary" href="/expenses/owed/new">I lent or borrowed</a><a class="btn btn-secondary" href="/expenses/owed/split">Split a bill</a></div>${rows}`,
  };
}

const peopleOpts = (o, cur) => opt(o.people.map((p) => [p.id, p.name]), cur);
const WAYS = [['lent', 'I lent them money'], ['borrowed', 'They lent me money'], ['paid-them', 'I paid them back'], ['paid-me', 'They paid me back']];

export function renderOwedNew(ctx, { v = {}, error } = {}) {
  const e = expOf(ctx); const o = owedOf(ctx); const home = e.home ?? 'EUR';
  return {
    status: error ? 400 : 200, title: 'I lent or borrowed',
    body: html`${pageHeader({ title: 'I lent or borrowed', back: ['/expenses/owed', 'Money owed'] })}${err(error)}
<form method="post" action="/expenses/owed/new" class="card doc-form">${csrfInput(ctx.csrf)}
<label>Person <select name="person"><option value="">Someone new (type the name)</option>${peopleOpts(o, v.person)}</select></label>
<label>New name <input name="name" value="${v.name ?? ''}" maxlength="80" placeholder="Sam Example"></label>
<label class="wide">What happened <select name="way">${opt(WAYS, v.way ?? 'lent')}</select></label>
<label>Amount <input name="amount" inputmode="decimal" value="${v.amount ?? ''}" required placeholder="20.00"></label>
<label>Currency <select name="currency">${opt([...new Set([home, ...COMMON, v.currency ?? home])].map((x) => [x, x]), v.currency ?? home)}</select></label>
<label>Date <input type="date" name="date" value="${v.date ?? ctx.today}" max="${ctx.today}"></label>
<label>Note <input name="note" value="${v.note ?? ''}" maxlength="200" placeholder="Lunch"></label>
<p class="note wide">A new name is also added to Friends &amp; family.</p>
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Save</button><a class="btn btn-quiet" href="/expenses/owed">Cancel</a></div></form>`,
  };
}

export function renderSplit(ctx, { v = {}, error } = {}) {
  const e = expOf(ctx); const o = owedOf(ctx); const home = e.home ?? 'EUR';
  const slot = (i) => html`<div class="split-row"><label>Person ${i} <select name="p${i}"><option value="">Nobody</option>${peopleOpts(o, v[`p${i}`])}<option value="new"${v[`p${i}`] === 'new' ? html` selected` : ''}>Someone new</option></select></label>
<label>New name <input name="n${i}" value="${v[`n${i}`] ?? ''}" maxlength="80"></label><label>Share <input name="s${i}" inputmode="decimal" value="${v[`s${i}`] ?? ''}" placeholder="only for exact or percent"></label></div>`;
  return {
    status: error ? 400 : 200, title: 'Split a bill',
    body: html`${pageHeader({ title: 'Split a bill', sub: 'Only your own share is saved as an expense. The others’ shares go to Money owed.', back: ['/expenses/owed', 'Money owed'] })}${err(error)}
<form method="post" action="/expenses/owed/split" class="card doc-form split-form">${csrfInput(ctx.csrf)}
<label>What was it <input name="merchant" value="${v.merchant ?? ''}" maxlength="120" required placeholder="Dinner at Cafe Blue"></label>
<label>Bill amount <input name="amount" inputmode="decimal" value="${v.amount ?? ''}" required placeholder="60.00"></label>
<label>Currency <select name="currency">${opt([...new Set([home, ...COMMON, v.currency ?? home])].map((x) => [x, x]), v.currency ?? home)}</select></label>
<label>Date <input type="date" name="date" value="${v.date ?? ctx.today}" max="${ctx.today}"></label>
<label>Category <select name="category"><option value="">Let the merchant rules pick</option>${opt(Object.entries(e.cats ?? {}).map(([k, x]) => [k, x.label]), v.category)}</select></label>
<label>Who paid <select name="payer">${opt([['me', 'I paid'], ['1', 'Person 1 paid']], v.payer ?? 'me')}</select></label>
<label class="wide">How to split <select name="how">${opt([['equal', 'Equally'], ['exact', 'Exact amounts'], ['percent', 'Percentages']], v.how ?? 'equal')}</select></label>
<label class="wide">My share <input name="s0" inputmode="decimal" value="${v.s0 ?? ''}" placeholder="only for exact or percent"></label>
<div class="wide split-people">${[1, 2, 3, 4].map(slot)}</div>
<p class="note wide">Exact amounts must add up to the bill; percentages to 100.</p>
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Split and save</button><a class="btn btn-quiet" href="/expenses/owed">Cancel</a></div></form>`,
  };
}

export function renderOwedPerson(ctx, { error, message } = {}) {
  const o = owedOf(ctx); const e = expOf(ctx); const home = e.home ?? 'EUR';
  const id = ctx.params.id;
  const hist = o.rows.filter((r) => r.person === id).reverse();
  if (!hist.length && !o.people.some((p) => p.id === id)) return { status: 404, title: 'Not found', body: html`${pageHeader({ title: 'Not found', back: ['/expenses/owed', 'Money owed'] })}<p class="empty">Nothing is owed with this person.</p>` };
  const name = o.name(id);
  const p = o.bal.get(id) ?? new Map();
  const open = [...p];
  const c = csrfInput(ctx.csrf);
  const what = (r) => ({ lend: r.direction === 'they_owe' ? 'You lent' : 'They lent you', borrow: 'They lent you', split: r.direction === 'they_owe' ? 'Their share of a bill you paid' : 'Your share of a bill they paid', payment: r.direction === 'they_owe' ? `You paid them back${r.how ? ` (${r.how})` : ''}` : `They paid you back${r.how ? ` (${r.how})` : ''}` }[r.kind]);
  const pay = open.length ? html`<form method="post" action="/expenses/owed/pay/${id}" class="card doc-form" id="pay">${c}<h2 class="wide">Record a payment</h2>
<label>Amount <input name="amount" inputmode="decimal" placeholder="Empty for Settle up"></label>
<label>Currency <select name="currency">${opt(open.map(([cur]) => [cur, cur]), open[0][0])}</select></label>
<label>How <select name="how">${opt(HOWS_PAID, 'bank')}</select></label><label>Date <input type="date" name="date" value="${ctx.today}" max="${ctx.today}"></label>
<p class="note wide">A part payment leaves the rest open. Settle up pays the whole balance in that currency.</p>
<div class="row-actions wide"><button type="submit" class="btn btn-primary">Save payment</button><button type="submit" name="settle" value="1" class="btn btn-secondary" formnovalidate>Settle up</button></div></form>` : '';
  const msg = message ? html`<section class="card"><h2>Message for ${name}</h2><label for="msg-draft" class="visually-hidden">Message</label><textarea id="msg-draft" rows="4">${message}</textarea>
<div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="msg-draft" hidden>Copy message</button></div><script src="/static/copy.js" defer></script></section>` : '';
  return {
    status: error ? 400 : 200, title: `Money with ${name}`,
    body: html`${pageHeader({ title: `Money with ${name}`, sub: open.length ? sens(balanceText(p, name)) : 'All square.', back: ['/expenses/owed', 'Money owed'] })}${(() => { const s = ctx.query?.get('said') ?? ''; return SAID.test(s) ? notice(s, 'success') : ''; })()}${err(error)}${msg}
${open.length ? html`<form method="post" action="/expenses/owed/message/${id}" class="row-actions">${c}${aiField(aiOfTask(ctx, 'expense-ask'))}<button type="submit" class="btn btn-secondary">Copy a friendly message</button><span class="note">${aiOfTask(ctx, 'expense-ask').Name} writes a short, kind note you can send.${goesTo(aiOfTask(ctx, 'expense-ask'))}</span>${betaBadge(aiOfTask(ctx, 'expense-ask'))}</form>` : ''}${pay}
<section class="card"><h2>History</h2>${hist.length ? html`<ul class="doc-list">${hist.map((r) => html`<li class="doc-item tx-item"><div class="doc-main"><span class="doc-title">${what(r)}</span><span class="doc-meta">${shortDay(r.date)}${r.note ? ` · ${r.note}` : ''}</span></div><span class="tx-amount">${sens(money(r.cents, r.currency))}</span></li>`)}</ul>` : html`<p class="empty">Nothing yet.</p>`}</section>
<p><a href="/people/${id}">${name} in Friends &amp; family</a></p>`,
  };
}

// The Money row on a person's page in Friends & family.
export function moneyRow(ctx, id) {
  let p = null;
  try { p = balances(loadOwed(ctx.dataDir)).get(id) ?? null; } catch { p = null; }
  return html`<dt>Money</dt><dd>${p ? html`<a href="/expenses/owed/${id}">${sens(shortText(p))}</a>` : html`All square · <a href="/expenses/owed/new">I lent or borrowed</a>`}</dd>`;
}
