// Inbox reader: the Pending lines of career data/pipeline.md plus first seen dates from data/scan-history.tsv.
// Read only. Reads {DATA}/career only. Every pattern here is anchored or a plain scan, so the cost is linear.
import { careerFile, attempt } from '../files.mjs';
import { findDate, daysBetween } from '../dates.mjs';

export const MAX_CELL = 500;

// Heading names (folded: no accents, lower case) that start the Pending part. Any other "##" heading ends it.
// Same names as the pipeline section helper of the scanner.
const PENDING = new Set([
  'pending', 'pendientes', 'pendentes', 'offen', 'en attente', 'in attesa', 'in afwachting', 'afventer',
  'venter', 'oczekujące', 'oczekujace', 'bekleyenler', 'menunggu', 'ожидающие', 'очікуючі', 'लंबित', '대기',
].map((s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')));

const fold = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const cell = (s) => s.replace(CONTROL, ' ').trim().slice(0, MAX_CELL);

const CHECKBOX = /^\s{0,8}- \[([ xX!])\][ \t]+/;
// First cell of a URL first line: a web address, a cached posting reference, or another "scheme:thing" (kept as text, never a link).
const URL_CELL = /^(?:https?|local|ftp|file|javascript|data|mailto):\S+$/i;
const HTTPS = /^https:\/\/[^\s]+$/i;
const LABELS = ['posted', 'trust', 'yrs', 'note', 'rank'];

// Reads "label: value" for the five labels the scanner writes. Returns [label, value] or null.
function labeled(c) {
  const i = c.indexOf(':');
  if (i < 3 || i > 6) return null;
  const label = c.slice(0, i).toLowerCase();
  return LABELS.includes(label) ? [label, c.slice(i + 1).trim()] : null;
}

// Known job board from the web address, else null.
export function sourceFromUrl(url) {
  if (!/^https?:\/\//i.test(url)) return null;
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  const is = (b) => host === b || host.endsWith(`.${b}`);
  if (is('greenhouse.io')) return 'greenhouse';
  if (is('lever.co')) return 'lever';
  if (is('ashbyhq.com')) return 'ashby';
  if (is('myworkdayjobs.com') || is('workday.com')) return 'workday';
  return null;
}

export const SENIORITY = ['head', 'lead', 'principal', 'staff', 'senior', 'junior', 'intern'];
const SENIORITY_WORDS = /(?<![a-z0-9])(head|lead|principal|staff|senior|sr|junior|jr|intern|internship)(?![a-z0-9])/g;
const ALIAS = { sr: 'senior', jr: 'junior', internship: 'intern' };

// The most senior of the words head, lead, principal, staff, senior, junior, intern found in a title, else null.
export function seniorityFromTitle(title) {
  let best = null;
  for (const m of String(title ?? '').slice(0, MAX_CELL).toLowerCase().matchAll(SENIORITY_WORDS)) {
    const w = ALIAS[m[1]] ?? m[1];
    if (best === null || SENIORITY.indexOf(w) < SENIORITY.indexOf(best)) best = w;
  }
  return best;
}

// scan-history.tsv text -> Map(url -> earliest valid first_seen date). Header row and short rows are skipped.
export function firstSeenMap(text) {
  const map = new Map();
  if (!text) return map;
  for (const line of text.split('\n')) {
    const a = line.indexOf('\t');
    if (a < 1) continue;
    const b = line.indexOf('\t', a + 1);
    const url = line.slice(0, a).trim();
    const seen = findDate(line.slice(a + 1, b === -1 ? line.length : b).trim());
    if (!seen || !url) continue;
    const old = map.get(url);
    if (!old || seen < old) map.set(url, seen);
  }
  return map;
}

export const SUMMARY_LEN = 200;
const ANY_URL = /https?:\/\/[^\s|)\]>]+/i;

// First web address anywhere in a line (bare or the target of a markdown link). Trailing . , ; are dropped.
function findUrl(body) {
  const m = ANY_URL.exec(body);
  return m ? m[0].replace(/[.,;]+$/, '').slice(0, 2000) : '';
}

// "Company [tag]" -> { name, tag }. Only a bracket at the very end counts.
function splitTag(c) {
  if (c.endsWith(']')) {
    const i = c.lastIndexOf('[');
    if (i >= 0) return { name: c.slice(0, i).trim(), tag: c.slice(i + 1, -1).trim() };
  }
  return { name: c, tag: '' };
}

// Parses one line. Returns an item, the string 'summary' for a batch summary line, or null (not a posting line).
// Two shapes: URL first (what the scanner writes) and company first (written by hand or by the evaluation mode).
function parseLine(raw, lineNo, seen, today) {
  const box = CHECKBOX.exec(raw);
  if (!box) return null;
  const body = raw.slice(box[0].length);
  if (body.startsWith('~~')) return null; // expired entry
  const cells = body.split('|', 40).map(cell);
  const first = cells[0].split(/\s/, 1)[0];
  const urlFirst = URL_CELL.test(first);
  let url, company, tag = '', role, rest, extra = [];
  if (urlFirst) {
    url = first;
    company = cells[1] ?? '';
    role = cells[2] ?? '';
    rest = cells.slice(3);
  } else {
    if (cells[0] === '' || cells[0].startsWith('#') || cells[0].startsWith('!')) return null;
    if (cells[0].includes('(#') || body.split('|', 1)[0].length > SUMMARY_LEN) return 'summary';
    url = findUrl(body);
    ({ name: company, tag } = splitTag(cells[0]));
    role = cells[1] ?? '';
    rest = cells.slice(2);
    // a cell that holds only the address is not a location
    rest = rest.filter((c) => !(url && c === url));
  }
  const item = {
    line: lineNo, text: raw.slice(0, 2000), exact: urlFirst && cells[0] === first, skipped: box[1] === 'x' || box[1] === 'X', blocked: box[1] === '!', shape: urlFirst ? 'url' : 'company',
    url, link: HTTPS.test(url) ? url : null,
    company, tag, role, location: '', compensation: '',
    posted: null, note: '', source: sourceFromUrl(url), firstSeen: url ? seen.get(url) ?? null : null,
  };
  let pos = 0;
  for (const c of rest) {
    const l = labeled(c);
    if (l) {
      if (l[0] === 'posted') item.posted = findDate(l[1]);
      else if (l[0] === 'note') item.note = l[1];
    } else if (pos === 0) { item.location = c; pos++; }
    else if (pos === 1 && urlFirst) { item.compensation = c; pos++; }
    else if (c) extra.push(c);
  }
  item.extra = extra;
  if (item.blocked && !item.note) {
    // "- [!] URL — Error: login required": the words after the address are the note
    const tail = urlFirst && cells.length === 1 ? cells[0].slice(first.length).replace(/^[\s\-\u2013\u2014:]+/, '') : '';
    item.note = tail || extra.join(' | ');
  }
  item.date = item.posted ?? item.firstSeen;
  item.age = today && item.date ? daysBetween(item.date, today) : null;
  item.seniority = seniorityFromTitle(item.role);
  return item;
}

// True when a Skip or Restore button may act on this line: a "- [ ]" or "- [x]" line whose first cell is exactly
// a web address, and that address is on no other checkbox line of the file (the script finds lines by address).
export function canAct(item) {
  return !item.blocked && item.shape === 'url' && item.exact === true && !item.repeated && !item.dup && /^https?:\/\//i.test(item.url);
}

// Returns { state: 'ok' | 'missing' | 'too-big', items, summaries, historyTooBig }. summaries counts batch summary lines (skipped).
// items: Pending lines in file order: "- [ ]" open, "- [x]" (skipped: true) and "- [!]" (blocked: true, the scanner could not open it). A repeat of an earlier URL has dup: true.
export function readInbox(dataDir, today = null) {
  const pipe = attempt(() => careerFile(dataDir, 'pipeline.md'));
  if (pipe.error) return { state: 'too-big', items: [], summaries: 0, historyTooBig: false };
  if (pipe.value === null) return { state: 'missing', items: [], summaries: 0, historyTooBig: false };
  const hist = attempt(() => careerFile(dataDir, 'scan-history.tsv'));
  const seen = firstSeenMap(hist.value);
  const items = [];
  const urls = new Set();
  const firstCells = new Map(); // address -> how many checkbox lines of the whole file start with it
  let summaries = 0;
  let inPending = false;
  const lines = pipe.value.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
    if (raw.startsWith('##')) {
      const m = /^##[ \t]+([^\r\n]*)$/.exec(raw);
      inPending = m !== null && PENDING.has(fold(m[1]));
      continue;
    }
    const box = CHECKBOX.exec(raw);
    if (box) {
      const tok = raw.slice(box[0].length).split('|', 1)[0].trim().split(/\s/, 1)[0];
      if (URL_CELL.test(tok)) firstCells.set(tok, (firstCells.get(tok) ?? 0) + 1);
    }
    if (!inPending) continue;
    const item = parseLine(raw, i + 1, seen, today);
    if (item === 'summary') { summaries++; continue; }
    if (!item) continue;
    item.dup = item.url !== '' && urls.has(item.url);
    if (item.url) urls.add(item.url);
    items.push(item);
  }
  for (const i of items) i.repeated = i.url !== '' && (firstCells.get(i.url) ?? 0) > 1;
  return { state: 'ok', items, summaries, historyTooBig: hist.error !== null };
}
