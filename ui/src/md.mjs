// Small markdown helpers for the subset our own files use. No dependencies.
// renderMarkdown returns safe HTML made with raw() from html.mjs.

import { theirs, unmarked } from './look/theirs.mjs';
import { escapeHtml as esc, raw } from './html.mjs';
import { markText, wrap } from './mask.mjs';
import { columnKinds, hideCell, isPayRow, hasPayWordIn } from './mask-cell.mjs';
import { plainOf, unitHtml, paragraphHtml } from './md-mask.mjs';

const escapeHtml = (s) => esc(s ?? '');

// A closing run of # counts only after a space, so "C#" keeps its #.
const HEADING_RE = /^(#{1,6})[ \t]+(.*)$/;
const FENCE = /^\s*(```|~~~)/;

// Returns [hashes, title] or null. The closing run of # is cut in code, not in the pattern.
function headingOf(line) {
  const m = HEADING_RE.exec(line);
  if (!m) return null;
  const t = m[2].trimEnd();
  let k = t.length;
  while (k > 0 && t[k - 1] === '#') k--;
  const title = k < t.length && k > 0 && /[ \t]/.test(t[k - 1]) ? t.slice(0, k).trimEnd() : t;
  return [m[0], m[1], title];
}

function lines(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
}

// Replace links with their text and images with their alt text, left to right.
// No regex backtracking: each "[" is looked at once, and the "]" search is reused.
// A link target may hold one level of nested brackets, like the old pattern.
export function stripLinks(s) {
  const str = String(s ?? '');
  let out = '';
  let last = 0; // text before this index is already copied
  let close = -2; // cached position of the next "]" (-1 means none left)
  for (let i = 0; i < str.length; i++) {
    if (str[i] !== '[') continue;
    if (close !== -1 && close < i) close = str.indexOf(']', i + 1);
    if (close === -1) break;
    if (str[close + 1] !== '(') continue;
    let depth = 1;
    let j = close + 2;
    for (; j < str.length; j++) {
      const c = str[j];
      if (c === '(') { if (depth === 2) break; depth = 2; }
      else if (c === ')') { depth--; if (depth === 0) break; }
    }
    if (depth !== 0 || j >= str.length) continue;
    const bang = i > last && str[i - 1] === '!';
    out += str.slice(last, bang ? i - 1 : i) + str.slice(i + 1, close);
    last = j + 1;
    i = j;
  }
  return out + str.slice(last);
}

// The one shared clean helper: link targets, images, bold and code marks removed, trimmed.
export function clean(s) {
  return stripLinks(s)
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .trim();
}

// Split into sections by heading. Text before the first heading has level 0, title ''.
// Returns [{ level, title, body }] where body is the text under the heading up to the next heading.
export function sections(text) {
  const out = [{ level: 0, title: '', body: [] }];
  let fenced = false;
  for (const line of lines(text)) {
    if (FENCE.test(line)) fenced = !fenced;
    const m = !fenced && headingOf(line);
    if (m) out.push({ level: m[1].length, title: m[2], body: [] });
    else out[out.length - 1].body.push(line);
  }
  return out
    .map((s) => ({ ...s, body: trimChars(s.body.join('\n'), '\n') }))
    .filter((s) => s.level > 0 || s.body !== '');
}

// First section whose title matches (case-insensitive, marks stripped), or null.
export function section(text, title) {
  const want = clean(title).toLowerCase();
  return sections(text).find((s) => s.level > 0 && clean(s.title).toLowerCase() === want) ?? null;
}

// A level-2 (or other level) section plus the deeper subsections right after it.
// Returns { title, body, children: [{ level, title, body }] } or null.
export function sectionGroup(text, title, level = 2) {
  const all = sections(text);
  const want = clean(title).toLowerCase();
  const i = all.findIndex((x) => x.level === level && clean(x.title).toLowerCase() === want);
  if (i < 0) return null;
  const children = [];
  for (let k = i + 1; k < all.length && all[k].level > level; k++) children.push(all[k]);
  return { title: all[i].title, body: all[i].body, children };
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let code = false; // inside a `code span`: a pipe there does not split the cell
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
    else if (s[i] === '`') {
      if (code || s.indexOf('`', i + 1) !== -1) code = !code;
      cur += s[i];
    }
    else if (s[i] === '|' && !code) { cells.push(cur.trim()); cur = ''; }
    else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

const isRow = (l) => l.trim().startsWith('|') || /[^\\]\|/.test(l);
// A table separator line: cells of dashes with optional colons, split on pipes (no pattern next to spaces).
function isSep(l) {
  if (!l.includes('-') || !l.includes('|')) return false;
  let s = l.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').every((c) => /^:?-+:?$/.test(c.trim()));
}

// The text of a bullet or numbered item line, or null. The line is trimmed first, so the
// patterns need no \s* beside .+ (that shape is slow on long runs of spaces).
const BULLET = /^[-*+]\s+(.+)$/;
const NUMBERED = /^\d{1,9}[.)]\s+(.+)$/;
export const bulletText = (line) => (BULLET.exec(line.trim()) ?? [])[1] ?? null;
export const numberedText = (line) => (NUMBERED.exec(line.trim()) ?? [])[1] ?? null;

// Cut a character set off both ends of a string, in one pass (a trailing pattern is slow on long runs).
export function trimChars(s, chars) {
  let a = 0;
  let b = s.length;
  while (a < b && chars.includes(s[a])) a++;
  while (b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
}

// Every table in the text: [{ heading, headers, rows }]. Rows are objects keyed by header name.
// A missing cell is '', an extra cell is dropped. heading = nearest heading above the table ('' if none).
export function tables(text) {
  const ls = lines(text);
  const out = [];
  let heading = '';
  let fenced = false;
  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const h = headingOf(line);
    if (h) { heading = h[2]; continue; }
    if (isRow(line) && i + 1 < ls.length && isSep(ls[i + 1])) {
      const headers = splitRow(line);
      const rows = [];
      i += 2;
      while (i < ls.length && ls[i].trim() !== '' && isRow(ls[i])) {
        const cells = splitRow(ls[i]);
        const row = {};
        headers.forEach((name, k) => { row[name] = cells[k] ?? ''; });
        rows.push(row);
        i++;
      }
      i--;
      out.push({ heading, headers, rows });
    }
  }
  return out;
}

// A table row with its keys trimmed and lower-cased, so headers match in any case.
export function lowerKeys(row) {
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v]));
}

// Text of every bullet item ("-", "*" or "+"), marks kept. Nested items are included, indentation dropped.
export function bullets(text) {
  const out = [];
  for (const line of lines(text)) {
    const t = bulletText(line);
    if (t !== null) out.push(t);
  }
  return out;
}

// Mask mode (see mask.mjs): units that mention pay or hold a money amount are wrapped once; other
// text only gets value marks (email, phone, IBAN). Inside a pay section (masked = true) nothing is marked.
// Links and images reduced to their text, code spans kept as they are.
function prep(raw) {
  return String(raw ?? '')
    .split(/(`[^`]*`)/)
    .map((part) => (/^`[^`]*`$/.test(part) ? part : stripLinks(part)))
    .join('');
}

// Safe subset: headings, paragraphs, bullet and numbered lists, fenced code, tables, bold, inline code.
export function renderMarkdown(text, { headingOffset = 0 } = {}) {
  const ls = lines(unmarked(String(text ?? ''))); // a mark already in the text is never trusted
  const out = [];
  let para = [];
  let list = [];
  let listTag = 'ul';
  let block = null; // { level, out } while inside a pay-word heading section
  const sink = () => (block ? block.out : out);
  const masked = () => block !== null;
  const closeBlock = () => {
    if (!block) return;
    const inner = block.out.join('\n');
    block = null;
    out.push(wrap(inner, { block: true }));
  };
  const flush = () => {
    if (para.length) sink().push(`<p>${paragraphHtml(prep(para.join('\n')), masked())}</p>`);
    if (list.length) {
      sink().push(`<${listTag}>${list.map((b) => `<li>${unitHtml(prep(b), { masked: masked() })}</li>`).join('')}</${listTag}>`);
    }
    para = []; list = [];
  };
  for (let i = 0; i < ls.length; i++) {
    const line = ls[i];
    const f = FENCE.exec(line);
    if (f) {
      flush();
      const code = [];
      i++;
      while (i < ls.length && !ls[i].trim().startsWith(f[1])) { code.push(ls[i]); i++; }
      const body = code.join('\n');
      sink().push(`<pre><code>${masked() ? escapeHtml(body) : markText(body, escapeHtml)}</code></pre>`);
      continue;
    }
    if (line.trim() === '') { flush(); continue; }
    const h = headingOf(line);
    if (h) {
      flush();
      if (block && h[1].length <= block.level) closeBlock();
      const lv = Math.min(6, h[1].length + Math.max(0, headingOffset | 0));
      const title = prep(h[2]);
      if (!block && hasPayWordIn(plainOf(title))) block = { level: h[1].length, out: [] };
      sink().push(`<h${lv}>${unitHtml(title, { masked: masked() })}</h${lv}>`);
      continue;
    }
    const b = bulletText(line);
    const n = b === null ? numberedText(line) : null;
    if (b !== null || n !== null) {
      const tag = b !== null ? 'ul' : 'ol';
      if (para.length || (list.length && tag !== listTag)) flush();
      listTag = tag;
      list.push(b ?? n);
      continue;
    }
    if (isRow(line) && i + 1 < ls.length && isSep(ls[i + 1])) {
      flush();
      const headers = splitRow(line);
      const m = masked();
      const kinds = columnKinds(headers.map((c) => plainOf(prep(c))));
      const cellHtml = (c, opts) => `${unitHtml(prep(c), { masked: m, ...opts })}`;
      let html = `<div class="table-wrap"><table><thead><tr>${headers.map((c, k) => `<th>${cellHtml(c, { payWords: !kinds[k].name })}</th>`).join('')}</tr></thead><tbody>`;
      i += 2;
      while (i < ls.length && ls[i].trim() !== '' && isRow(ls[i])) {
        const cells = splitRow(ls[i]);
        const payRow = isPayRow(plainOf(prep(cells[0] ?? '')), kinds);
        html += `<tr>${headers.map((_, k) => {
          const c = cells[k] ?? '';
          const hide = hideCell(plainOf(prep(c)), kinds[k], payRow);
          return `<td>${cellHtml(c, { payWords: !kinds[k].name, force: hide })}</td>`;
        }).join('')}</tr>`;
        i++;
      }
      i--;
      sink().push(html + '</tbody></table></div>');
      continue;
    }
    if (list.length) flush();
    para.push(line.trim());
  }
  flush();
  closeBlock();
  return raw(theirs(out.join('\n')));
}
