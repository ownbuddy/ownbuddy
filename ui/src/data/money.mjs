// Money basics for the Expenses tab: amounts in integer cents (never floats), the categories with merchant rules and
// monthly budgets, and the home currency. The categories start from the repo's expenses/categories.yml (no personal
// amounts); budgets and new merchant rules are saved to {DATA}/expenses/categories.yml, which then wins.
import { join } from 'node:path';
import { readData } from '../files.mjs';
import { writeData } from './table-write.mjs';
import { nameSlug } from './name-slug.mjs';

export const CURRENCY = /^[A-Z]{3}$/;
// The currencies of the ECB daily reference rates, plus EUR. Others can be used; their rate is typed in by hand.
export const ECB_CURRENCIES = Object.freeze(['EUR', 'USD', 'JPY', 'BGN', 'CZK', 'DKK', 'GBP', 'HUF', 'PLN', 'RON', 'SEK', 'CHF', 'ISK', 'NOK', 'TRY',
  'AUD', 'BRL', 'CAD', 'CNY', 'HKD', 'IDR', 'ILS', 'INR', 'KRW', 'MXN', 'MYR', 'NZD', 'PHP', 'SGD', 'THB', 'ZAR']);
export const COMMON = Object.freeze(['EUR', 'USD', 'GBP', 'CHF', 'INR', 'AED', 'PLN', 'SEK', 'TRY', 'JPY']);

// "12.5" -> 1250, "-3,00" -> -300, "1.234,56" -> 123456, "1,234.56" -> 123456. null when not an amount.
export function parseCents(text) {
  let s = String(text ?? '').trim().replace(/\s|'/g, '').replace(/^\+/, '');
  if (!/^-?[\d.,]{1,20}$/.test(s) || !/\d/.test(s)) return null;
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let whole = s; let frac = '';
  if (last >= 0 && s.length - last - 1 <= 2 && s.length - last - 1 > 0) { whole = s.slice(0, last); frac = s.slice(last + 1); } else if (last === s.length - 1) return null;
  // "1.234.567" and "1,00,000" are grouped; "1.2.3" is a slip of the keyboard, not an amount.
  if (/[.,]/.test(whole) && (!/^[1-9]\d{0,2}([.,])(?:\d{2,3}\1)*\d{3}$/.test(whole) || (frac && s[last] === whole.match(/[.,]/)[0]))) return null;
  whole = whole.replace(/[.,]/g, '');
  if (!/^\d{1,12}$/.test(whole || '0') || !/^\d{0,2}$/.test(frac)) return null;
  const cents = Number(whole || 0) * 100 + Number(frac.padEnd(2, '0') || 0);
  return neg ? -cents : cents;
}
// The strict form saved in transactions.csv: "12.50", "-5", "7.5". Anything else ("1.234", "1,5") is not an amount.
export const csvCents = (text) => { const t = String(text ?? '').trim(); return /^-?\d{1,12}(\.\d{1,2})?$/.test(t) ? parseCents(t) : null; };
// 1250 -> "12.50"; with group: 123456 -> "1,234.56".
export function formatCents(cents, { group = false } = {}) {
  const sign = cents < 0 ? '-' : '';
  const a = Math.abs(Math.round(cents));
  const whole = String(Math.floor(a / 100));
  return `${sign}${group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole}.${String(a % 100).padStart(2, '0')}`;
}
export const money = (cents, cur) => `${formatCents(cents, { group: true })} ${cur}`;
// For tiles and bars: a whole amount without cents, 166200 -> "1,662"; any other amount exactly, 1250 -> "12.50".
export const round = (cents) => (cents % 100 ? formatCents(cents, { group: true }) : String(Math.round(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ','));

// ---- Categories: { key: { label, match: [words], budget: cents|null } } in file order.
export const labelOf = (key) => String(key ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) || 'Uncategorised';
export function parseCategories(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s{2,}([a-z][a-z0-9_]{0,40}):\s*\{(.*)\}\s*(?:#.*)?$/.exec(line);
    if (!m) continue;
    const match = /match:\s*\[([^\]]*)\]/.exec(m[2])?.[1].split(',').map((w) => w.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean) ?? [];
    const b = /budget:\s*(\d{1,9}(?:\.\d{1,2})?)/.exec(m[2])?.[1];
    const own = /^\s*label:\s*"([^"]{1,60})"/.exec(m[2])?.[1]; // a name the key cannot spell (another script)
    out[m[1]] = { label: own ?? labelOf(m[1]), match, budget: b ? parseCents(b) : null };
  }
  return out;
}
const yamlWord = (w) => (/^[\w .&'-]+$/.test(w) && !/^\s|\s$/.test(w) ? w : `"${w.replace(/["\\]/g, '')}"`);
export function serializeCategories(cats) {
  const pad = Math.max(...Object.keys(cats).map((k) => k.length)) + 1;
  return `# Expense categories. "match" lists words found in merchant names (case does not matter).
# "budget" is a monthly limit in the home currency; leave it out for no budget. Written by the Expenses tab.
categories:
${Object.entries(cats).map(([k, c]) => `  ${`${k}:`.padEnd(pad + 1)}{ ${c.label && c.label !== labelOf(k) ? `label: "${c.label.replace(/["\\{}]/g, '')}", ` : ''}match: [${c.match.map(yamlWord).join(', ')}]${c.budget ? `, budget: ${formatCents(c.budget)}` : ''} }`).join('\n')}
`;
}
export function loadCategories(dataDir, rootDir) {
  const mine = readData(join(dataDir, 'expenses', 'categories.yml'));
  const cats = parseCategories(mine ?? (rootDir ? readData(join(rootDir, 'expenses', 'categories.yml')) : null) ?? '');
  if (!Object.keys(cats).length) Object.assign(cats, parseCategories('  other: { match: [] }'));
  if (!cats.other) cats.other = { label: 'Other', match: [], budget: null };
  return cats;
}
// A category a person named, in any script: { key, category }. key is '' when the name has no letter or digit.
export function newCategory(name, words) {
  const label = String(name ?? '').normalize('NFC').replace(/[[\]{}#"':|\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40).replace(/^./, (x) => x.toUpperCase());
  const key = nameSlug(label, 40).replace(/-/g, '_').replace(/^(\d)/, 'c$1').slice(0, 40);
  const match = String(words ?? '').split(',').map((w) => w.trim().toLowerCase().replace(/[[\]{}#"]/g, '')).filter(Boolean).slice(0, 30);
  return { key, category: { label, match, budget: null } };
}
export function saveCategories(dataDir, cats) { writeData(dataDir, ['expenses', 'categories.yml'], serializeCategories(cats)); }

// The category of a merchant by the rules: the longest matching word wins. '' when none matches.
export function categoryFor(cats, merchant) {
  const m = String(merchant ?? '').toLowerCase();
  let best = ''; let len = 0;
  for (const [k, c] of Object.entries(cats)) for (const w of c.match) if (w && m.includes(w) && w.length > len) { best = k; len = w.length; }
  return best;
}
// The key a category text names: a key, or a label like "Eating out". '' when unknown.
export function categoryKey(cats, text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '_');
  return Object.hasOwn(cats, t) ? t : (Object.keys(cats).find((k) => k === t.replace(/[^a-z0-9_]/g, '')) ?? '');
}
// Adds a merchant rule (the merchant name, lower case) to a category, removing it from any other.
export function addRule(cats, key, merchant) {
  const w = String(merchant ?? '').toLowerCase().replace(/[[\]{}#,"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!w || !cats[key]) return false;
  for (const c of Object.values(cats)) c.match = c.match.filter((x) => x !== w);
  cats[key].match.push(w);
  return true;
}

// ---- Settings: { home: 'EUR' }.
export function loadSettings(dataDir) {
  let v = {};
  try { v = JSON.parse(readData(join(dataDir, 'expenses', 'settings.json')) ?? '{}'); } catch { v = {}; }
  return { home: CURRENCY.test(v?.home) ? v.home : 'EUR' };
}
export function saveSettings(dataDir, s) { writeData(dataDir, ['expenses', 'settings.json'], `${JSON.stringify({ home: s.home }, null, 2)}\n`); }
