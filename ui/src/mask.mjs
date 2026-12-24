// Mask mode matcher: finds pay words, job-change phrases, money amounts, emails, phone numbers and IBANs in text,
// and wraps them in the marker that the page CSS hides when mask mode is on. Pure: no imports.
// Every pattern uses bounded quantifiers and no nested repeats, so hostile text stays linear.

const L = '\\p{L}\\p{N}_';
const PAY_WORDS = [
  'salary', 'salaries', 'bonus', 'bonuses', 'sign-on', 'compensation', 'comp', 'pay', 'raise',
  'equity', 'stock', 'rsu', 'rsus', 'share options', 'commission', 'package', 'offer amount',
  'gehalt', 'vergütung', 'verguetung', 'wage', 'wages', 'lohn', 'prämie', 'prämien', 'praemie', 'brutto',
  'netto', 'weihnachtsgeld', 'urlaubsgeld', 'ote', 'earn', 'earns', 'earning', 'earnings',
].map((w) => w.replace(/[-\s]/g, (c) => (c === '-' ? '-' : '\\s{1,3}')));
const PAY_RE = new RegExp(`(?<![${L}])(?:${PAY_WORDS.join('|')})(?![${L}])`, 'iu');
// German compounds: ends in gehalt/vergütung (Jahresgehalt) or starts with Gehalt/Bonus (Gehaltsvorstellung).
const COMPOUND_RE = new RegExp(
  `(?<![${L}])(?:\\p{L}{0,30}(?:gehalt|verg(?:ü|ue)tung)|(?:gehalt|bonus|verg(?:ü|ue)tung)\\p{L}{1,30})(?![${L}])`, 'iu');
// "Gross 85000", "85000 gross", and an amount followed by "per year", "p.a.", "a year".
const GROSS_RE = new RegExp(`(?<![${L}])gross\\s{0,2}[€$£]?\\s{0,2}\\d|\\d\\s{0,2}gross(?![${L}])`, 'iu');
const PER_YEAR = new RegExp(
  `(?<![\\p{L}\\p{N}.,])\\d[\\d.,]{0,14}\\s{0,2}[km]?\\s{0,2}(?:per\\s{1,3}(?:year|annum)|p\\.\\s?a\\b|a\\s{1,3}year|annually|yearly)`, 'iu');
// Job-change phrases (resigning, notice, contract signing, offer accept or decline). Hidden like pay words.
const JOB_CHANGE_WORDS = [
  'resign(?:s|ed|ing|ation)?', 'hand\\s{1,3}in\\s{1,3}(?:my|the|our|his|her|their)\\s{1,3}notice', 'notice\\s{1,3}period',
  '(?:ge)?k(?:ü|ue)ndig\\p{L}{0,20}', 'aufhebungsvertrag\\p{L}{0,6}', 'arbeitsvertrag\\p{L}{0,6}',
  'contract\\s{1,3}signing', 'sign\\s{1,3}the\\s{1,3}contract', 'signed\\s{1,3}contract', 'contract\\s{1,3}(?:is\\s{1,3})?signed',
  'offer\\s{1,3}letter', 'accept\\s{1,3}the\\s{1,3}offer', 'offer\\s{1,3}accepted', 'decline\\s{1,3}the\\s{1,3}offer',
  'decline\\s{1,3}email', 'declined\\s{1,3}the\\s{1,3}offer', 'counter[\\s-]{0,2}offer', 'gegenangebot\\p{L}{0,6}',
  'leaving\\s{1,3}date', 'last\\s{1,3}working\\s{1,3}day', 'letzter\\s{1,3}arbeitstag',
];
const JOB_CHANGE_RE = new RegExp(`(?<![${L}])(?:${JOB_CHANGE_WORDS.join('|')})(?![${L}])`, 'iu');
const INCREASE_RE = new RegExp(`(?<![${L}])increase(?![${L}])`, 'iu');

const CUR_WORD = `(?:EUR|USD|GBP|CHF)(?![\\p{L}])`;
// M1: a currency sign, code or word right before or after an amount (optional k or m).
const M1_BEFORE = new RegExp(`(?:€|\\$|£|(?<![\\p{L}])${CUR_WORD})\\s{0,2}\\d`, 'iu');
const M1_AFTER = new RegExp(
  `(?<![\\p{L}\\p{N}.,])\\d[\\d.,]{0,14}(?:[.,]-)?\\s{0,2}[kmt]?\\s{0,2}(?:€|\\$|£|${CUR_WORD}|(?:euros?|dollars?)(?![\\p{L}]))`, 'iu');
// M2: a bare k amount (1 to 4 digits plus k), not followed by a letter. Covers ranges like 95-100k.
const M2 = /(?<![\p{L}\p{N}.,])\d{1,4}(?:[.,]\d{1,2})?(?:\s?(?:k|mio|mn|million|thousand)|m)(?![\p{L}\p{N}])/iu;
// M3: a percent near a pay word or "increase".
const PERCENT = /(?<![\d.,])\d{1,3}(?:[.,]\d{1,2})?\s?%/gu;
const PERCENT_WINDOW = 40;

const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,4}/gu;
const PHONE = /(?<![\p{L}\p{N}+])\+?\d[\d ()./-]{6,24}\d/gu;
const IBAN = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}(?![\p{L}\p{N}])/gu;

const DATE_LIKE = /^\s*(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?)\s*$/u;
const DATE_START = /^(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})/u;
const NAME_HEADER = /^[\s*_]*(?:company|role|title|position|job)(?:\s{1,3}(?:name|title))?[\s*_:]*$/iu;
const CURRENCY_HEADER = new RegExp(`[€$£]|(?<![${L}])(?:EUR|USD|GBP|CHF|euros?|dollars?|amount)(?![${L}])`, 'iu');

const hasPayWord = (text) => PAY_RE.test(text) || COMPOUND_RE.test(text) || GROSS_RE.test(text) || JOB_CHANGE_RE.test(text);

function percentTrigger(text) {
  if (!text.includes('%')) return false;
  for (const m of text.matchAll(PERCENT)) {
    const from = Math.max(0, m.index - PERCENT_WINDOW);
    const near = text.slice(from, m.index + m[0].length + PERCENT_WINDOW);
    if (hasPayWord(near) || INCREASE_RE.test(near)) return true;
  }
  return false;
}

function hasMoney(text) {
  return M1_BEFORE.test(text) || M1_AFTER.test(text) || M2.test(text) || PER_YEAR.test(text) || percentTrigger(text);
}

// True when the text has a pay word (unless payWords is false) or a money amount.
export function hasTrigger(text, { payWords = true } = {}) {
  const t = String(text ?? '');
  if (!t) return false;
  return (payWords && hasPayWord(t)) || hasMoney(t);
}

export function isNameHeader(text) { return NAME_HEADER.test(String(text ?? '')); }

// A header or row label that says its cells hold money: a pay word, a currency or "amount".
export function isMoneyHeader(text) {
  const t = String(text ?? '');
  return hasPayWord(t) || CURRENCY_HEADER.test(t);
}

export function isDateLike(text) { return DATE_LIKE.test(String(text ?? '')); }

// Trimmed [start, end] ranges of each sentence. A sentence ends after . ! ? followed by a space or the
// end, after ;, and at a line break.
export function sentences(text) {
  const t = String(text ?? '');
  const out = [];
  let start = 0;
  const push = (end) => {
    let s = start; let e = end;
    while (s < e && /\s/.test(t[s])) s += 1;
    while (e > s && /\s/.test(t[e - 1])) e -= 1;
    if (e > s) out.push([s, e]);
    start = end;
  };
  for (let i = 0; i < t.length; i += 1) {
    const c = t[i];
    if (c === '\n' || c === '\r') push(i);
    else if (c === ';') push(i + 1);
    else if ((c === '.' || c === '!' || c === '?')) {
      let j = i + 1;
      while (j < t.length && (t[j] === '.' || t[j] === '!' || t[j] === '?')) j += 1;
      if (j >= t.length || /\s/.test(t[j])) { push(j); i = j - 1; }
      else i = j - 1;
    }
  }
  push(t.length);
  return out;
}

// Sorted, non-overlapping [start, end] ranges of emails, IBANs and phone numbers.
export function valueRanges(text) {
  const t = String(text ?? '');
  if (!t) return [];
  const found = [];
  if (t.includes('@')) for (const m of t.matchAll(EMAIL)) found.push([m.index, m.index + m[0].length]);
  for (const m of t.matchAll(IBAN)) found.push([m.index, m.index + m[0].length]);
  for (const m of t.matchAll(PHONE)) {
    const s = m[0];
    const digits = s.replace(/\D/g, '').length;
    if (!/^(?:\+|0)/.test(s) || digits < 8 || digits > 15 || isDateLike(s) || DATE_START.test(s)) continue;
    found.push([m.index, m.index + s.length]);
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = [];
  for (const r of found) {
    if (out.length && r[0] < out[out.length - 1][1]) continue;
    out.push(r);
  }
  return out;
}

// The marker around already safe HTML. block = true for a whole section.
export function wrap(html, { block = false } = {}) {
  return block
    ? `<div class="sens sens-b"><div>${html}</div></div>`
    : `<span class="sens"><span>${html}</span></span>`;
}

// Escaped HTML for text. A unit (a sentence, or the whole text) with a pay word or money amount gets one
// mark; in other units only emails, phones and IBANs are marked. Never nests a mark in a mark.
export function markText(text, escape, { unit = 'sentence', payWords = true } = {}) {
  const t = String(text ?? '');
  const units = unit === 'whole' ? (t.trim() ? [[t.search(/\S/), t.trimEnd().length]] : []) : sentences(t);
  let html = '';
  let pos = 0;
  for (const [s, e] of units) {
    html += escape(t.slice(pos, s));
    const part = t.slice(s, e);
    if (hasTrigger(part, { payWords })) {
      html += wrap(escape(part));
    } else {
      let p = 0;
      for (const [a, b] of valueRanges(part)) {
        html += escape(part.slice(p, a)) + wrap(escape(part.slice(a, b)));
        p = b;
      }
      html += escape(part.slice(p));
    }
    pos = e;
  }
  return html + escape(t.slice(pos));
}
