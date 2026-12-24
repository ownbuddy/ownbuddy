// The one cell decision shared by html table() and markdown tables (see mask.mjs for the matchers).
// Pay row: the first cell has a pay word (a money amount alone does not make a pay row), unless the first
// column is a name column. Money column: digit cells are hidden, except date-like ones. Name columns
// (company, role, title) ignore pay words.

import { hasTrigger, isDateLike, isMoneyHeader, isNameHeader } from './mask.mjs';

// A pay word is present (money patterns all need a digit, so digits are dropped first).
export const hasPayWordIn = (t) => hasTrigger(String(t ?? '').replace(/\d+/g, ''));

// headerTexts: the visible text of each header. Returns [{ name, money }] for each column.
export function columnKinds(headerTexts) {
  return headerTexts.map((h) => {
    const name = isNameHeader(h);
    return { name, money: !name && isMoneyHeader(h), source: /^\s*source\s*$/i.test(String(h ?? '')) };
  });
}

export function isPayRow(label, kinds) {
  return !kinds[0]?.name && hasPayWordIn(label);
}

// text: the visible text of one cell. True when the whole cell must be hidden.
export function hideCell(text, kind, payRow) {
  if (String(text ?? '').trim() === '') return false;
  return payRow || Boolean(kind?.source) || Boolean(kind?.money && /\d/.test(text) && !isDateLike(text));
}
