// The Expenses tab, one organised page: a section bar (Overview, Transactions, Bills, and a More menu with Budgets,
// Import bank CSV, Home currency and rates). GET /expenses?month=YYYY-MM is the Overview: the Ask box first (Speak,
// Take a photo, Photo or file, Ask Claude), a strip when rows need a category or a rate, four tiles, categories against
// budget with the month switcher, and the latest transactions. Every amount is masked in mask mode. Works without JS.
import { askedCard } from './asked-card.mjs';
import { html, sens, tooBigNote } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { cannotNow } from '../run/ai-ready.mjs';
import { pageNotice } from '../preview.mjs';
import { plural } from '../text.mjs';
import { monthKey, prevMonth, addDays } from '../dates.mjs';
import { FileTooBigError } from '../files.mjs';
import { loadCategories, loadSettings, money, round, labelOf } from '../data/money.mjs';
import { loadLedger, month, needsCategory, needsRate, homeOf } from '../data/ledger.mjs';
import { loadBills, leftThisMonth } from '../data/bills.mjs';
import { speakControls, askButton } from './speak.mjs';
import { loadOwed, balances } from '../data/owed.mjs';
import { loadPeopleBook } from '../data/people-book.mjs';
import { aiWords, aiOfTask, betaBadge, goesTo } from '../ai-words.mjs';
import { filesNote, onceNote, cannotPage } from './codex-failed.mjs';
import { aiField } from './named-ai.mjs';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (key) => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
export const shortDay = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].slice(0, 3)}`;
export const nextMonth = (key) => monthKey(addDays(`${key}-28`, 7));
export const SAID = /^(?:Saved|Added|Deleted|Imported|Changed|Marked|Stopped|Filled|Split|Nothing was saved)[^<>]{0,300}$/;
const ASK_NOTES = { empty: 'Please say or type something first, or add a receipt.', claude: html`Claude is not set up yet. <a href="/getting-ready">Get ready</a>` };

// Everything the tab reads, or { tooBig }.
export function expOf(ctx) {
  try {
    const { home } = loadSettings(ctx.dataDir);
    const cats = loadCategories(ctx.dataDir, ctx.rootDir);
    const ledger = loadLedger(ctx.dataDir, home);
    return { home, cats, ledger, bills: loadBills(ctx.dataDir, ctx.today) };
  } catch (err) {
    if (err instanceof FileTooBigError) return { tooBig: err.file };
    throw err;
  }
}
export const catLabel = (cats, key) => cats[key]?.label ?? (key ? labelOf(key) : 'Uncategorised');

// The section bar under the title: underline tabs, and a More fold. current: overview | transactions | bills | owed |
// review | budgets | import | currency.
const MORE = [['budgets', '/expenses/budgets', 'Budgets'], ['import', '/expenses/import', 'Import bank CSV'], ['currency', '/expenses/currency', 'Home currency and rates']];
export function sectionBar(current, { owed = '' } = {}) {
  const tab = (key, href, label, extra = '') => html`<a href="${href}"${current === key ? html` aria-current="page"` : ''}>${label}${extra}</a>`;
  const inMore = MORE.some(([k]) => k === current);
  return html`<nav class="sec exp-sec" aria-label="Expenses sections">${tab('overview', '/expenses', 'Overview')}${tab('transactions', '/expenses/transactions', 'Transactions')}${tab('bills', '/expenses/bills', 'Bills')}${tab('owed', '/expenses/owed', html`<span class="sec-long">Money owed</span><span class="sec-short">Owed</span>`, owed ? html` <span class="utab-count" aria-label="${owed} people">${owed}</span>` : '')}
<details class="more${inMore ? ' cur' : ''}"><summary>More</summary><div class="more-list">${MORE.map(([k, href, label]) => tab(k, href, label))}</div></details></nav>`;
}
const owedCount = (ctx) => { try { const n = balances(loadOwed(ctx.dataDir)).size; return n ? String(n) : ''; } catch { return ''; } };
export const expHeader = (ctx, current, sub = '') => html`${pageNotice(ctx.map, 'expenses') ?? ''}${pageHeader({ title: 'Expenses', sub })}${sectionBar(current, { owed: owedCount(ctx) })}${(() => { const s = ctx.query?.get('said') ?? ''; return SAID.test(s) ? notice(s, 'success') : ''; })()}`;

// The Ask box: words, voice, or receipts (a phone camera photo, or photos and PDFs), all in one form.
export function expAsk(ctx, { chips = [], mode = '', text = '', once = false } = {}) {
  const said = ctx.query?.get?.('ask');
  const err = ctx.query?.get?.('askerr') ?? '';
  const no = mode || once ? '' : cannotNow(ctx, 'expense-ask', { receipts: ['a-file'] });
  const files = html`<label class="btn btn-secondary ask-file" for="exp-photo">Take a photo</label><input id="exp-photo" class="ask-file-input" name="photo" type="file" accept="image/*" capture="environment">
<label class="btn btn-secondary ask-file" for="exp-files">Photo or file</label><input id="exp-files" class="ask-file-input" name="files" type="file" accept="image/*,.pdf" multiple>`;
  const ai = once ? aiWords('claude') : aiOfTask(ctx, 'expense-ask'); // words only; a receipt is another question, answered by ${'`'}no${'`'}
  return html`<section class="card ask-box" id="ask" aria-labelledby="ask-h"><h2 id="ask-h">Ask ${ai.name}${betaBadge(ai)}</h2>
<p class="note">${ai.id === 'claude' ? 'Say it, type it, or add a receipt.' : 'Say it or type it.'} ${ai.Name} picks the category and shows you what it will save. Nothing is saved until you press Save.${goesTo(ai)}</p>
${said && Object.hasOwn(ASK_NOTES, said) ? notice(ASK_NOTES[said], 'info') : ''}${/^[\w .,()'-]{1,200}$/.test(err) ? notice(err, 'danger') : ''}${no ? notice(filesNote(ai, no), 'info') : ''}
<form method="post" action="/expenses/ask" enctype="multipart/form-data" class="stack-form ask-form">${csrfInput(ctx.csrf)}${aiField(ai)}${mode ? html`<input type="hidden" name="mode" value="${mode}">` : ''}
${once ? onceNote : ''}<label for="exp-ask" class="sr-only">Message to ${ai.name}</label><textarea id="exp-ask" name="text" rows="2" maxlength="1000" placeholder="Say it or type it.${chips[0] ? ` For example: ${chips[0]}` : ''}">${text}</textarea>
${speakControls('exp-ask', { ai, submit: askButton(undefined, ai), file: mode ? '' : files })}
${chips.length ? html`<div class="chip-row">${chips.map((c) => html`<button type="submit" name="text" value="${c}" class="chip">${c}</button>`)}</div>` : ''}</form></section>${askedCard(ctx, 'expenses')}`;
}

// Instead of a redirect after an ask: the page that refuses a receipt for Codex, or the form picked again. [status, page].
export function afterUpload(ctx, { cannot, again }) {
  if (again) return [200, { title: 'Expenses', body: html`${pageHeader({ title: 'Expenses' })}${expAsk(ctx, again)}` }];
  return [400, cannotPage(ctx, { title: 'Expenses', action: '/expenses/pick-again', fields: { text: cannot.text, ...(cannot.mode && { mode: cannot.mode }) }, ai: cannot.ai })];
}

// One transaction line: merchant, day and category, and the amount (with the conversion when it is another currency).
export function txLine(r, cats, home, { link = true } = {}) {
  const h = homeOf(r, home);
  const conv = r.currency === home ? '' : h === null
    ? html`<span class="badge badge-warn">Rate needed</span>`
    : html`<span class="tx-conv">paid ${sens(money(r.cents, r.currency))} · 1 ${r.currency} = ${r.rate} ${home}${r.rateDate ? `, rate of ${shortDay(r.rateDate)}` : ', the amount the bank charged'}</span>`;
  return html`<li class="doc-item tx-item"><div class="doc-main">${link ? html`<a class="doc-title" href="/expenses/t/${r.id}">${r.merchant || 'No merchant'}</a>` : html`<span class="doc-title">${r.merchant || 'No merchant'}</span>`}
<span class="doc-meta">${shortDay(r.date)} · ${catLabel(cats, r.category)}${r.cents < 0 ? ' · Money back' : ''}${r.note ? ` · ${r.note}` : ''}</span>${conv}</div><span class="tx-amount">${sens(h === null ? money(r.cents, r.currency) : money(h, home))}</span>${link ? html`<a class="btn btn-sm btn-quiet" href="/expenses/t/${r.id}">Edit<span class="sr-only"> ${r.merchant || 'this expense'}</span></a>` : ''}</li>`;
}

// A bar (SVG, since the page allows no inline styles): pct filled, and the budget line at mark (0 to 100).
export const bar = (pct, mark = null) => html`<svg class="bar-track" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="bar-bg" width="100" height="10"></rect><rect class="bar-fill" width="${Math.max(0, Math.min(100, Math.round(pct)))}" height="10"></rect>${mark === null ? '' : html`<rect class="bar-budget" x="${Math.max(0, Math.min(99.4, mark))}" width="0.6" height="10"></rect>`}</svg>`;

// The category bars of a month against the budgets.
function budgetCard(m, cats, home, key) {
  const keys = [...new Set([...Object.keys(cats).filter((k) => cats[k].budget), ...m.byCat.keys()])];
  const rows = keys.map((k) => ({ k, spent: m.byCat.get(k) ?? 0, budget: cats[k]?.budget ?? null })).filter((x) => x.spent || x.budget).sort((a, b) => b.spent - a.spent);
  const top = Math.max(1, ...rows.map((x) => Math.max(x.spent, x.budget ?? 0)));
  const nav = html`<span class="month-nav"><a href="/expenses?month=${prevMonth(key)}" aria-label="Previous month">‹ ${MONTHS[Number(prevMonth(key).slice(5)) - 1].slice(0, 3)}</a><a href="/expenses?month=${nextMonth(key)}" aria-label="Next month">${MONTHS[Number(nextMonth(key).slice(5)) - 1].slice(0, 3)} ›</a></span>`;
  return html`<section class="card"><div class="row-head"><h2>By category, against budget</h2>${nav}</div>
${rows.length ? html`<ul class="bars">${rows.map((x) => {
    const over = x.budget && x.spent > x.budget;
    return html`<li class="bar-row${over ? ' is-over' : ''}"><span class="bar-label">${catLabel(cats, x.k)}</span><span class="bar-num">${sens(`${round(x.spent)}${x.budget ? ` / ${round(x.budget)}` : ''} ${home}`)}${over ? html` <strong class="bar-over">over by ${sens(round(x.spent - x.budget))}</strong>` : ''}</span>
${bar((x.spent / top) * 100, x.budget ? (x.budget / top) * 100 : null)}</li>`;
  })}</ul>` : html`<p class="empty">Nothing spent in ${monthName(key)} yet.</p>`}<p class="note"><a href="/expenses/budgets">Change the budgets</a></p></section>`;
}

export function render(ctx) {
  const e = expOf(ctx);
  if (e.tooBig) return { title: 'Expenses', body: html`${expHeader(ctx, 'overview')}${tooBigNote(e.tooBig)}` };
  const key = /^\d{4}-\d{2}$/.test(ctx.query?.get('month') ?? '') ? ctx.query.get('month') : monthKey(ctx.today);
  const m = month(e.ledger.rows, key, e.home);
  const last = month(e.ledger.rows, prevMonth(key), e.home);
  const chips = ['12.50 at the bakery', 'Paid 40 for the cinema', `How much on eating out this year?`];
  const ask = expAsk(ctx, { chips });
  if (!e.ledger.rows.length) {
    return { title: 'Expenses', body: html`${expHeader(ctx, 'overview')}${ask}<section class="card empty-state"><h2>No expenses yet.</h2><p class="empty">Say what you spent, take a photo of a receipt, or import your bank file.</p>
<div class="row-actions"><a class="btn btn-secondary" href="/expenses/new">+ Add by hand</a><a class="btn btn-secondary" href="/expenses/import">Import bank CSV</a></div></section>` };
  }
  const review = needsCategory(e.ledger.rows).length;
  const rate = needsRate(e.ledger.rows, e.home).length;
  const strip = html`${review ? html`<p class="exp-strip">${plural(review, 'row')} ${review === 1 ? 'needs' : 'need'} a category · <a href="/expenses/review">Review now</a></p>` : ''}${rate ? html`<p class="exp-strip">${plural(rate, 'row')} in another currency ${rate === 1 ? 'needs' : 'need'} a rate · <a href="/expenses/currency">Fill in rates</a></p>` : ''}`;
  const change = last.spent ? Math.round(((m.spent - last.spent) / last.spent) * 100) : null;
  const biggest = [...m.byCat].sort((a, b) => b[1] - a[1])[0];
  const left = key === monthKey(ctx.today) ? leftThisMonth(e.bills, ctx.today) : [];
  const leftSum = left.filter((b) => b.currency === e.home && b.cents).reduce((n, b) => n + b.cents, 0);
  const tile = (label, v, cls = '') => html`<div class="stat${cls}"><span class="stat-label">${label}</span><span class="stat-value">${v}</span></div>`;
  const tiles = html`<div class="stat-grid exp-tiles">${tile(`Spent in ${MONTHS[Number(key.slice(5)) - 1]}`, sens(`${round(m.spent)} ${e.home}`))}${tile(`vs ${MONTHS[Number(prevMonth(key).slice(5)) - 1]}`, change === null ? 'No data' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)}%`)}${tile('Biggest category', biggest ? catLabel(e.cats, biggest[0]) : 'None yet')}${tile('Bills left this month', html`${plural(left.length, 'bill')}${leftSum ? html`<span class="stat-sub">${sens(`${round(leftSum)} ${e.home}`)}</span>` : ''}`)}</div>`;
  const latest = html`<section class="card"><div class="row-head"><h2>Latest</h2><a class="btn btn-sm btn-secondary" href="/expenses/new">+ Add by hand</a></div>${m.rows.length ? html`<ul class="doc-list">${m.rows.slice(0, 4).map((r) => txLine(r, e.cats, e.home))}</ul>` : html`<p class="empty">Nothing in ${monthName(key)}.</p>`}
<p><a href="/expenses/transactions?month=${key}">See all transactions</a></p></section>`;
  const sub = `${monthName(key)}: spent ${money(m.spent, e.home)}${m.needRate ? `, plus ${plural(m.needRate, 'row')} waiting for a rate` : ''}.${e.ledger.bad ? ` ${plural(e.ledger.bad, 'row')} could not be read and ${e.ledger.bad === 1 ? 'is' : 'are'} left out.` : ''}`;
  return { title: 'Expenses', body: html`${expHeader(ctx, 'overview', sens(sub))}${ask}${strip}${tiles}${budgetCard(m, e.cats, e.home, key)}${latest}` };
}

// The Home card: spent this month, and the budget left.
// The biggest open debt in Money owed, as a sentence ('' when all square). Kept here so this file needs no page import.
function biggestOpenDebt(ctx) {
  let best = null;
  try { for (const [id, p] of balances(loadOwed(ctx.dataDir))) for (const [c, v] of p) if (!best || Math.abs(v) > Math.abs(best.v)) best = { id, c, v }; } catch { return ''; }
  if (!best) return '';
  let name = best.id;
  try { name = loadPeopleBook(ctx.dataDir).rows.find((r) => r.id === best.id)?.name ?? best.id; } catch { /* keep the id */ }
  return best.v > 0 ? `${name} owes you ${money(best.v, best.c)}.` : `You owe ${name} ${money(-best.v, best.c)}.`;
}
export function homeCard(ctx) {
  const e = expOf(ctx);
  if (e.tooBig || (!e.ledger.rows.length && !biggestOpenDebt(ctx))) return '';
  const m = month(e.ledger.rows, monthKey(ctx.today), e.home);
  const budget = Object.values(e.cats).reduce((n, c) => n + (c.budget ?? 0), 0);
  const debt = biggestOpenDebt(ctx);
  return html`<section class="card doc-home"><h2>Expenses</h2><p>${sens(`Spent ${round(m.spent)} ${e.home} this month${budget ? ` of a ${round(budget)} ${e.home} budget` : ''}.`)}</p>${debt ? html`<p>${sens(debt)} <a href="/expenses/owed">Money owed</a></p>` : ''}<a class="btn btn-sm btn-secondary" href="/expenses">Open Expenses</a></section>`;
}
