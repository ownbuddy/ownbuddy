// A readable before and after for the confirmation page, from the dry run answer of a ui-write script.
// The script answers JSON with before and after: either two texts or two objects with the same keys.
import { html } from '../html.mjs';
import { plainFiles } from '../data/plain-files.mjs';

const MAX_TEXT = 2500; // long enough for every value that is taken out of an older profile
const MAX_ITEMS = 12;
const LABEL = /^[A-Za-z][\w .-]{0,40}$/;

// Words from a camelCase or snake_case key: "exitNarrative" becomes "Exit narrative".
const words = (k) => { const t = String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

function plain(v) {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (typeof v === 'string') return v.length > MAX_TEXT ? `${v.slice(0, MAX_TEXT)} ...` : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return plain(v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n'));
  return plain(JSON.stringify(v));
}

// { before, after } as { rows: [{ label, before, after }] } or null when the answer has neither.
export function parseBeforeAfter(stdout) {
  let d;
  try { d = JSON.parse(stdout); } catch { return null; }
  if (!d || typeof d !== 'object' || !('before' in d) || !('after' in d)) return null;
  const { before, after } = d;
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (isObj(before) || isObj(after)) {
    const keys = [...new Set([...Object.keys(isObj(before) ? before : {}), ...Object.keys(isObj(after) ? after : {})])].filter((k) => LABEL.test(k)).slice(0, MAX_ITEMS);
    // A section such as { candidate: { phone } } is shown as its own fields, never as raw data.
    const inner = keys.filter((k) => (isObj(before?.[k]) || isObj(after?.[k])) && [before?.[k], after?.[k]].every((v) => v === undefined || v === null || isObj(v)));
    if (inner.length) {
      const flat = (o) => Object.assign({}, ...keys.map((k) => (inner.includes(k) ? o?.[k] ?? {} : { [k]: o?.[k] })));
      return parseBeforeAfter(JSON.stringify({ before: flat(before), after: flat(after) }));
    }
    const rows = keys.map((k) => ({ label: words(k), before: plain(before?.[k]), after: plain(after?.[k]) })).filter((r) => r.before !== r.after);
    return rows.length ? { rows } : null;
  }
  const row = { label: 'Value', before: plain(before), after: plain(after) };
  return row.before === row.after ? null : { rows: [row] };
}

export function beforeAfterBlock(change) {
  return html`<section class="change-compare"><h2>What changes</h2>${change.rows.map((r) => html`<div class="compare-row"><p class="eyebrow">${r.label}</p><div class="compare-pair"><div class="compare-side"><p class="note">Before</p><p class="compare-text">${plainFiles(r.before)}</p></div><div class="compare-side"><p class="note">After</p><p class="compare-text">${r.after}</p></div></div></div>`)}</section>`;
}
