// Mask mode for markdown (see mask.mjs): units that mention pay or hold a money amount are wrapped once;
// other text only gets value marks (email, phone, IBAN). With masked = true nothing is marked (the text
// sits inside a pay section that is already one mark). Inputs are text already reduced by prep() in md.mjs.

import { escapeHtml as esc } from './html.mjs';
import { hasTrigger, sentences, valueRanges, wrap } from './mask.mjs';

const escapeHtml = (s) => esc(s ?? '');
export const BOLD = /\*\*(.+?)\*\*/g;
export const CODE = /`[^`]*`/g;
export const plainOf = (s) => s.replace(BOLD, '$1').replace(CODE, (c) => c.slice(1, -1));

// Escaped text with email, phone and IBAN marked.
function valueMarked(text, masked) {
  // emails need @, phones and IBANs need a digit: skip the matchers (the slow part) for other text
  if (masked || !/[\d@]/.test(text)) return escapeHtml(text);
  let html = '';
  let p = 0;
  for (const [a, b] of valueRanges(text)) {
    html += escapeHtml(text.slice(p, a)) + wrap(escapeHtml(text.slice(a, b)));
    p = b;
  }
  return html + escapeHtml(text.slice(p));
}

// Inline HTML of text already passed through prep(): bold and code, with value marks.
export function renderInline(s, masked) {
  return s
    .split(/(`[^`]*`)/)
    .map((part) => {
      if (/^`[^`]*`$/.test(part)) return `<code>${valueMarked(part.slice(1, -1), masked)}</code>`;
      return part.split(/(\*\*.+?\*\*)/).map((t) => {
        const m = /^\*\*(.+)\*\*$/.exec(t);
        return m && !t.slice(2, -2).includes('**') ? `<strong>${valueMarked(m[1], masked)}</strong>` : valueMarked(t, masked);
      }).join('');
    })
    .join('');
}

// One unit (a list item, cell, heading, sentence): wrapped once if it triggers, else value marks only.
export function unitHtml(s, { masked = false, payWords = true, force = false } = {}) {
  if (masked) return renderInline(s, true);
  if (force || hasTrigger(plainOf(s), { payWords })) return wrap(renderInline(s, true));
  return renderInline(s, false);
}

// True when a bold or code span of the joined text covers a place where s has a line break.
function crossesBreak(s, joined) {
  const breaks = [];
  for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) breaks.push(i);
  for (const m of [...joined.matchAll(BOLD), ...joined.matchAll(CODE)]) {
    if (breaks.some((b) => b > m.index && b < m.index + m[0].length)) return true;
  }
  return false;
}

// Paragraph text: each sentence is a unit. A sentence that would cut through bold or code makes the
// whole paragraph one unit.
export function paragraphHtml(s, masked) {
  // Old rule: the lines of a paragraph are joined with a space before bold and code are read. If any bold or
  // code span crosses a line break, the whole paragraph is one unit (and reads as one line).
  const joined = s.replace(/\n/g, ' ');
  if (masked) return renderInline(joined, true);
  if (joined !== s && crossesBreak(s, joined)) return unitHtml(joined);
  const ranges = sentences(s);
  if (ranges.length > 1) {
    const spans = [...s.matchAll(BOLD), ...s.matchAll(CODE)].map((m) => [m.index, m.index + m[0].length]);
    for (let i = 1; i < ranges.length; i++) {
      const [, end] = ranges[i - 1];
      const [start] = ranges[i];
      if (spans.some(([a, b]) => a < start && b > end)) return unitHtml(s.replace(/\n/g, ' '));
    }
  }
  let html = '';
  let pos = 0;
  for (const [a, b] of ranges) {
    html += pos === 0 && a === 0 ? '' : (s.slice(pos, a).includes('\n') ? ' ' : escapeHtml(s.slice(pos, a)));
    html += unitHtml(s.slice(a, b));
    pos = b;
  }
  return html + escapeHtml(s.slice(pos).replace(/\n/g, ' '));
}

