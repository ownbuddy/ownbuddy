import { app, html, raw, icon } from './html.mjs';
import { appStatus } from './look/words.mjs';

// Shared visual pieces. Every value is escaped by html``; every colour is a
// CSS class (the CSP forbids inline style attributes).

const STATUSES = ['evaluated', 'speculative', 'applied', 'responded', 'assessment', 'interview', 'offer', 'hired', 'rejected', 'discarded', 'skip'];

// Letters and digits only, per word. Two or more words: first character of the
// first two. One word: its first two characters. Nothing usable: "?".
export function initials(name) {
  const words = String(name ?? '').split(/\s+/)
    .map((w) => Array.from(w.replace(/[^\p{L}\p{N}]/gu, '')))
    .filter((w) => w.length > 0);
  if (words.length === 0) return '?';
  const out = words.length >= 2 ? words[0][0] + words[1][0] : words[0].slice(0, 2).join('');
  return out.toUpperCase();
}

export function avatarClass(name) {
  let h = 0;
  for (const ch of String(name ?? '').trim().toLowerCase()) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return `av-${h % 8}`;
}

export function initialsBadge(name, size = 'sm') {
  const big = size === 'lg' ? ' avatar-lg' : '';
  return html`<span class="avatar ${avatarClass(name)}${big}" aria-hidden="true">${initials(name)}</span>`;
}

// Score: the number with an underline bar of five ticks. 4.0 and above good, 3.0 to 3.99 mid, below 3.0 low.
// The text is cut (not rounded) to one decimal so it never disagrees with the class. Screen readers hear
// "4.1 out of 5"; the ticks are decoration (rounded, so 4.1 fills four).
export function scoreBadge(score) {
  const n = score === null || score === undefined || score === '' || typeof score === 'boolean'
    ? NaN : parseFloat(score);
  if (!Number.isFinite(n)) return html`<span class="score score-none">Not scored</span>`;
  const kind = n >= 4 ? 'good' : n >= 3 ? 'mid' : 'low';
  const text = (Math.floor(n * 10 + 1e-9) / 10).toFixed(1);
  const on = Math.max(0, Math.min(5, Math.round(n)));
  const ticks = [0, 1, 2, 3, 4].map((i) => (i < on ? raw('<i class="on"></i>') : raw('<i></i>')));
  return html`<span class="score score-${kind}"><span class="num">${text}</span><span class="ticks" aria-hidden="true">${ticks}</span><span class="sr-only"> out of 5</span></span>`;
}

export function statusClass(status) {
  const key = String(status ?? '').trim().toLowerCase();
  return STATUSES.includes(key) ? `st-${key}` : 'st-other';
}

export function statusDot(status, word) {
  const text = String(word ?? status ?? '').trim();
  // the new look rewords a stored status; a word handed in by the app stays the app's
  const shown = !text ? 'Unknown' : word instanceof String ? app(text) : word == null ? appStatus(text) : text;
  return html`<span class="status ${statusClass(status)}"><span class="dot"></span>${shown}</span>`;
}

// pageHeader({ title, sub, actions, back }): title row; actions is safe HTML.
// The one page header whose words are passed in by a file that cannot say they are the app's own.
const OWN_SUB = 'How your search is going, from your tracker and reports';

export function pageHeader({ title, sub, actions, back } = {}) {
  if (sub === OWN_SUB) [title, sub] = [app(title), app(sub)];
  return html`<header class="page-head">${back ? html`<a class="back" href="${back[0]}">${icon('back')} ${back[1]}</a>` : ''}<div class="page-head-text"><h1>${title}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : ''}</div>${actions ? html`<div class="page-actions">${actions}</div>` : ''}</header>`;
}

const KINDS = ['primary', 'secondary', 'quiet', 'danger'];

export function buttonLink(href, label, { kind = 'secondary', newTab = false } = {}) {
  const k = KINDS.includes(kind) ? kind : 'secondary';
  const target = newTab ? raw(' target="_blank" rel="noopener noreferrer"') : '';
  return html`<a class="btn btn-${k}" href="${href}"${target}>${label}</a>`;
}

// copyBlock(id, label, text): copy.js un-hides the button; without it the text can be selected.
export function copyBlock(id, label, text) {
  const safeId = String(id).replace(/[^\w-]/g, '');
  return html`<div class="copy-block"><span class="copy-label">${label}</span><pre id="${safeId}" class="copy-value">${text}</pre><button type="button" class="btn btn-sm btn-quiet copy" data-copy="${safeId}" hidden>Copy</button></div>`;
}

// emptyState({ title, text, href, label }): a friendly note with an optional next-step button.
export function emptyState({ title, text = '', href, label } = {}) {
  return html`<div class="empty-state"><p class="empty-title">${title}</p>${text ? html`<p class="empty-text">${text}</p>` : ''}${href && label ? buttonLink(href, label) : ''}</div>`;
}

// notice(text, kind): a coloured note. kind is warning (default), success, info or danger.
export function notice(content, kind = 'warning') {
  const k = ['success', 'info', 'danger'].includes(kind) ? ` notice-${kind}` : '';
  return html`<div class="notice${k}" role="note">${content}</div>`;
}
