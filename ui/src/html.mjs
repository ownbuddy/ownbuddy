import { marking, theirs, unmarked } from './look/theirs.mjs';
import { buildQuery, PAGE_SIZES, DEFAULT_SIZE } from './list.mjs';
import { ICONS } from './icons.mjs';
import { CAREER_MENU as MENU } from './career-menu.mjs';
import { hasTrigger, isNameHeader, markText, wrap } from './mask.mjs';
import { TextContext, unwrapMarks } from './html-scan.mjs';
import { columnKinds, hideCell, isPayRow } from './mask-cell.mjs';
import { logWords } from './phone/request.mjs';

// Small HTML template helpers. Values are escaped unless they are safe HTML
// made by raw() or html`` (a private class, so look-alike objects are escaped).

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ESC[c]);
}

const KEY = Symbol('safe-html');

// Private class: only raw() and html`` in this file can make one. The brand
// check (#value in v) means a look-alike object is never trusted.
class SafeHtml {
  #value;
  constructor(key, value) {
    if (key !== KEY) throw new TypeError('Use raw() or html``');
    this.#value = value;
  }
  get __html() { return this.#value; }
  static is(v) { return v !== null && typeof v === 'object' && #value in v; }
}

// app(text): a word or sentence of the app itself, passed as a value. The new look may give it its new name
// (look/theirs.mjs); every other value is left as written. It prints exactly like the plain text.
export const app = (text) => new String(text);

export function raw(str) {
  return new SafeHtml(KEY, String(str));
}

export function isSafe(v) {
  return SafeHtml.is(v);
}

// While a unit is rendered to be wrapped whole, its text gets no marks of its own.
let quiet = 0;
function withoutMarks(fn) {
  quiet += 1;
  try { return fn(); } finally { quiet -= 1; }
}

// ctx follows the HTML written so far (see html-scan.mjs), so a plain value knows whether it sits in text
// or inside a tag, and the work stays linear. Every piece returned is fed to ctx once.
function renderIn(v, ctx) {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (Array.isArray(v)) {
    let acc = '';
    for (const item of v) acc += renderIn(item, ctx);
    return acc;
  }
  let out;
  if (isSafe(v)) out = v.__html;
  else {
    const s = unmarked(String(v));
    out = !quiet && (/[\d@]/.test(s) || hasTrigger(s)) && ctx.inText ? markText(s, escapeHtml) : escapeHtml(s);
    if (!(v instanceof String) && marking.getStore() && ctx.spoken) out = theirs(out);
  }
  ctx.feed(out);
  return out;
}

const render = (v) => renderIn(v, new TextContext());

// name(value): a company name or job title in text. A pay word in it ("Compensation Analyst") does not hide
// it (Scope 5); a money amount, email, phone or IBAN in it is still marked.
export function name(value) {
  return new SafeHtml(KEY, theirs(markText(unmarked(String(value ?? '')), escapeHtml, { payWords: false })));
}

// sens(value, { block }): always marks the whole value (a plain value is escaped, safe HTML is kept).
// For spots where a money value and its label are separate values.
export function sens(value, { block = false } = {}) {
  return new SafeHtml(KEY, wrap(unwrapMarks(withoutMarks(() => render(value))), { block }));
}

export function html(strings, ...values) {
  const ctx = new TextContext();
  ctx.feed(strings[0]);
  let out = strings[0];
  for (let i = 0; i < values.length; i++) {
    out += renderIn(values[i], ctx) + strings[i + 1];
    ctx.feed(strings[i + 1]);
  }
  return new SafeHtml(KEY, out);
}

export function empty(message) {
  return html`<p class="empty">${message}</p>`;
}

export function badge(text, kind = 'neutral') {
  const k = ['neutral', 'good', 'warn', 'bad'].includes(kind) ? kind : 'neutral';
  return html`<span class="badge badge-${k}">${text}</span>`;
}

// table(headers, rows): headers is an array of text, rows an array of arrays of
// cells (text or safe HTML). Shows a friendly line when there are no rows.
// Pass { stack: false } as the fourth argument to keep a plain table on a phone.
export function table(headers, rows, emptyText = 'Nothing here yet.', { stack = true } = {}) {
  if (!rows || rows.length === 0) return empty(emptyText);
  const heads = headers.map(visibleOf);
  const kinds = columnKinds(heads);
  const body = rows.map((r) => {
    const payRow = isPayRow(r.length ? visibleOf(r[0]) : '', kinds);
    return html`<tr>${r.map((c, i) => html`<td data-label="${headers[i] ?? ''}">${maskCell(c, kinds[i], payRow)}</td>`)}</tr>`;
  });
  return html`<div class="table-wrap"><table${stack ? raw(' class="stack"') : ''}>
<thead><tr>${headers.map((h) => html`<th>${h}</th>`)}</tr></thead>
<tbody>${body}</tbody>
</table></div>`;
}

// The text a reader sees: tags removed from safe HTML, plain values as they are.
function visibleOf(cell) {
  if (cell === null || cell === undefined || cell === false || cell === true) return '';
  if (isSafe(cell)) return unmarked(cell.__html.replace(/<[^>]*>/g, ''));
  return Array.isArray(cell) ? unmarked(render(cell).replace(/<[^>]*>/g, '')) : unmarked(String(cell));
}

// One table cell as safe HTML with at most one mark. A plain cell is one unit (not split into sentences).
// The shared decision (mask-cell.mjs) says when the whole cell is hidden.
function maskCell(cell, kind, payRow) {
  if (cell === null || cell === undefined || cell === false || cell === true) return '';
  const plain = !isSafe(cell) && !Array.isArray(cell);
  const text = plain ? unmarked(String(cell)) : '';
  const markup = plain ? '' : render(cell);
  const visible = plain ? text : unmarked(markup.replace(/<[^>]*>/g, ''));
  if (visible.trim() === '') return plain ? escapeHtml(text) : raw(markup);
  const hide = hideCell(visible, kind, payRow);
  if (plain) {
    const out = hide ? wrap(escapeHtml(text)) : markText(text, escapeHtml, { unit: 'whole', payWords: !kind?.name });
    return raw(cell instanceof String ? out : theirs(out));
  }
  return raw(hide ? wrap(unwrapMarks(markup)) : markup);
}

// asCell(header, value): a value shown outside a table but hidden exactly as that table column would hide it (a note
// with a pay word is hidden whole, not only its first sentence).
export function asCell(header, value) {
  const out = maskCell(value, columnKinds([header])[0], false);
  return typeof out === 'string' ? raw(out) : out;
}

// A section, subsection or fold whose plain-text title has a pay word or amount is one block mark: the
// class goes on the element itself (no outer wrapper, so child selectors keep working) and its text is
// rendered without marks of its own.
const blockTitle = (title) => !isSafe(title) && title !== null && title !== undefined && hasTrigger(String(title));
const BLOCK = ' sens sens-b';

const TOO_BIG = 'OWNBUDDY_TOO_BIG';
const READ_CODES = ['ENOENT', 'EACCES', 'EISDIR', 'EPERM'];

// The one note for a file over 5 MB. name is the file name, not a folder path.
export function tooBigNote(name) {
  return html`<p class="note">This file is too big to show (over 5 MB), so it was skipped: ${name ?? ''}.</p>`;
}

function runPart(fn) {
  try {
    const result = fn();
    return result === null || result === undefined || result === ''
      ? empty('Nothing here yet.')
      : result;
  } catch (err) {
    if (err && err.code === TOO_BIG) return tooBigNote(err.file);
    if (err && READ_CODES.includes(err.code)) {
      console.error(`ownbuddy ui: file read error (${err.code}): ${logWords(err)}`);
      return html`<p class="note">This file could not be read.</p>`;
    }
    throw err; // a coding mistake: the page-level handler shows its fixed error page
  }
}

// section(title, fn, id): runs fn and wraps its result. A throw becomes a friendly
// note for this section only. A missing result becomes an empty state.
export function section(title, fn, id = '') {
  const anchor = id ? raw(` id="${String(id).replace(/[^\w-]/g, '')}"`) : '';
  if (!blockTitle(title)) return html`<section class="section"${anchor}><h2>${title}</h2>${runPart(fn)}</section>`;
  return withoutMarks(() => html`<section class="section${BLOCK}"${anchor}><h2>${title}</h2>${raw(unwrapMarks(runPart(fn).__html))}</section>`);
}

// subsection(title, fn): same as section, with an h3 for sub-parts.
export function subsection(title, fn) {
  if (!blockTitle(title)) return html`<section class="subsection"><h3>${title}</h3>${runPart(fn)}</section>`;
  return withoutMarks(() => html`<section class="subsection${BLOCK}"><h3>${title}</h3>${raw(unwrapMarks(runPart(fn).__html))}</section>`);
}

// subnav(items, current): items is [[href, label], ...]; current is the href
// of the page being shown.
export function subnav(items, current) {
  return html`<nav class="subnav" aria-label="Section">${items.map(([href, label]) =>
    html`<a href="${href}"${href === current ? raw(' aria-current="page"') : ''}>${label}</a>`)}</nav>`;
}

// tabs(items, current): status tabs. items is [[key, label, count, href], ...];
// count and href are optional (no count shows no number; no href makes a plain
// "?tab=key" style link only when the caller gives one). current is the key.
export function tabs(items, current) {
  return html`<nav class="tabs" aria-label="Filter">${items.map(([key, label, count, href]) =>
    html`<a href="${href ?? '#'}"${key === current ? raw(' aria-current="page"') : ''}>${String(href).startsWith('/career/analytics') ? app(label) : label}${count === undefined || count === null ? '' : html` <span class="tab-count">${count}</span>`}</a>`)}</nav>`;
}

// details(summary, body, { open }): a folded box that works without JavaScript.
export function details(summary, body, { open = false } = {}) {
  const openAttr = open ? raw(' open') : '';
  if (!blockTitle(summary)) return html`<details class="fold"${openAttr}><summary>${summary}</summary>${body}</details>`;
  return withoutMarks(() => html`<details class="fold${BLOCK}"${openAttr}><summary>${summary}</summary>${raw(unwrapMarks(render(body)))}</details>`);
}

// sortHeader(label, key, state, query, path): a column header that links to
// the same list sorted by key. state is { sort, dir }. Clicking the current
// column flips the direction; a new column starts ascending. Page goes back
// to 1; every other query value is kept.
export function sortHeader(label, key, state, query = {}, path = '') {
  const active = state.sort === key;
  const next = active && state.dir === 'asc' ? 'desc' : 'asc';
  const href = `${path}${buildQuery(query, { sort: key, dir: next, page: null })}`;
  const arrow = active ? (state.dir === 'asc' ? ' \u25B2' : ' \u25BC') : '';
  const aria = active ? ` aria-sort="${state.dir === 'asc' ? 'ascending' : 'descending'}"` : '';
  return html`<a class="sort${active ? ' sort-active' : ''}" href="${href}"${raw(aria)}>${label}${arrow}</a>`;
}

// pager(info, query, path): "Showing 51 to 100 of 812", first, previous, next,
// last, and the page size choice. info comes from paginate(). Every link keeps
// the other query values.
export function pager(info, query = {}, path = '') {
  const link = (changes) => `${path}${buildQuery(query, changes)}`;
  const nav = (label, page, enabled) => enabled
    ? html`<a href="${link({ page: page === 1 ? null : page })}">${label}</a>`
    : html`<span class="disabled">${label}</span>`;
  const sizes = PAGE_SIZES.map((n) => n === info.size
    ? html`<strong>${n}</strong>`
    : html`<a href="${link({ size: n === DEFAULT_SIZE ? null : n, page: null })}">${n}</a>`);
  const text = info.total === 0 ? 'Showing 0 of 0' : `Showing ${info.from} to ${info.to} of ${info.total}`;
  return html`<div class="pager"><span class="pager-count">${text}</span> ${nav('First', 1, info.page > 1)} ${nav('Previous', info.page - 1, info.page > 1)} ${nav('Next', info.page + 1, info.page < info.pages)} ${nav('Last', info.pages, info.page < info.pages)} <span class="pager-size">Per page: ${sizes}</span></div>`;
}

// strip(items): summary cards. items is [[label, value], ...]; each becomes a
// .strip-item holding the number (value) and its label.
export function strip(items) {
  return html`<div class="strip">${items.map(([label, value]) =>
    html`<div class="strip-item"><span class="strip-value">${value}</span> <span class="strip-label">${label}</span></div>`)}</div>`;
}
// Hand drawn icons live in icons.mjs.

export function icon(name) {
  return raw(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] ?? ''}</svg>`);
}

export const CAREER_MENU = MENU;

// A finished piece of page, changed as text by a rewrite that only adds marks of its own (safe-headings.mjs).
export const mapHtml = (safe, change) => new SafeHtml(KEY, change(safe.__html));
