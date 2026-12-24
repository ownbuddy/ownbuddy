// Loading one tailored CV for an application (read only): cv.md, the report keywords and the tailored HTML.
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { readFile, readText } from '../files.mjs';
import { findReport } from './reports.mjs';
import { findPdfs } from './pdfs.mjs';
import { htmlText, parseBlocks, renderBlocks } from './cv-html.mjs';
import { buildStudioDoc, emptyEdits, parseEdits, resolveStudio } from './cv-studio.mjs';

const SUMMARY_HEADING = /^(professional\s+)?(summary|profile|about( me)?)$/i;
const EXPERIENCE_HEADING = /experience|employment|work history|career/i;
const BULLET = /^\s*[-*+]\s+(.*)$/;
const plain = (t) => String(t).replace(/\*\*|__|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();

// The parts of cv.md the Studio compares with: the summary paragraph and the bullets of each experience entry.
export function parseBaseCv(md) {
  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n');
  const entries = [];
  let section = '';
  let current = null;
  let summary = null;
  let summaryLines = null;
  for (const line of lines) {
    const h2 = /^##\s+(.+?)\s*#*$/.exec(line);
    if (h2) {
      section = plain(h2[1]);
      current = null;
      if (summaryLines && summaryLines.length) summary = plain(summaryLines.join(' '));
      summaryLines = SUMMARY_HEADING.test(section) ? [] : null;
      continue;
    }
    if (summaryLines) {
      if (line.trim()) summaryLines.push(line.trim());
      else if (summaryLines.length) { summary = plain(summaryLines.join(' ')); summaryLines = null; }
      continue;
    }
    if (!EXPERIENCE_HEADING.test(section)) continue;
    const h3 = /^###\s+(.+?)\s*#*$/.exec(line) ?? /^\*\*([^*]+)\*\*/.exec(line.trim());
    if (h3 && !BULLET.test(line)) {
      current = { company: plain(h3[1]).split(/\s[|–—-]\s|\s\|\s|,/)[0].trim(), bullets: [] };
      entries.push(current);
      continue;
    }
    const b = BULLET.exec(line);
    if (b && current) current.bullets.push(plain(b[1]));
  }
  if (summaryLines && summaryLines.length) summary = plain(summaryLines.join(' '));
  return { summary, entries };
}

const KEYWORD_HEADING = /^#{2,4}\s+.*(keywords?|nøgleord|nøkkelord|trefwoorden|palabras clave|mots-cl|parole chiave|słowa kluczowe|ключевые слова|关键词|關鍵字|키워드)/i;

// The keyword list a report carries under its keywords heading (bullets or comma lists).
export function reportKeywords(reportText) {
  const out = [];
  let inBlock = false;
  for (const raw of String(reportText ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (KEYWORD_HEADING.test(line) && !/\bcoverage\b/i.test(line)) { inBlock = true; continue; } // "Keyword Coverage" is a check, not a list
    if (!inBlock) continue;
    if (/^#{1,3}\s/.test(line)) break;
    if (!line || /^```/.test(line) || /^(-\s*){3,}$/.test(line) || /^\(.*\)$/.test(line)) continue;
    for (const part of line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').split(/[,;|•·]| - /)) {
      const kw = part.replace(/^`+|`+$/g, '').replace(/[.:]+$/, '').trim();
      if (kw && kw.length <= 60 && !out.some((k) => k.toLowerCase() === kw.toLowerCase())) out.push(kw);
    }
  }
  return out.slice(0, 80);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function keywordFinder(keywords) {
  const res = keywords.map((k) => [k, new RegExp(`(?<![\\p{L}\\p{N}])${esc(k)}(?![\\p{L}\\p{N}])`, 'iu')]);
  return (text) => res.filter(([, re]) => re.test(String(text))).map(([k]) => k);
}

function containedFile(path, dir) {
  try {
    if (lstatSync(path).isSymbolicLink()) return false;
    const real = realpathSync(path);
    return real.startsWith(dir + sep) && statSync(real).isFile();
  } catch { return false; }
}

const strip = (n) => String(n).replace(/^0+(?=\d)/, '');
const carries = (name, num) => name.replace(/\.html$/i, '').split(/[-_.]/).some((t) => /^\d{3,}$/.test(t) && strip(t) === strip(num));

// The tailored HTML of a report: the sibling of its CV PDF, else the newest output HTML that carries the report number,
// else the HTML of the newest finished CV run for that report (CVs made before the HTML was kept beside the PDF, such as
// the ones Apply for me made). An edited copy is never a source.
function findTailoredHtml(dataDir, reportNum) {
  let dir = null;
  try { dir = realpathSync(join(dataDir, 'career', 'output')); } catch { dir = null; }
  const cv = dir ? findPdfs(dataDir, reportNum).cv : null;
  if (cv) {
    const sib = cv.path.replace(/\.pdf$/i, '.html').replace(/-edited\.html$/i, '.html');
    if (containedFile(sib, dir)) return sib;
  }
  let names = [];
  try { names = dir ? readdirSync(dir) : []; } catch { names = []; }
  const hits = names
    .filter((f) => /^[\w.-]+\.html$/i.test(f) && !/-edited\.html$/i.test(f) && !/-ats\.html$/i.test(f) && carries(f, reportNum))
    .map((f) => join(dir, f)).filter((p) => containedFile(p, dir))
    .map((p) => ({ p, t: statSync(p).mtimeMs })).sort((a, b) => b.t - a.t || (a.p < b.p ? -1 : 1));
  // A CV PDF with no HTML beside it was made later than any saved HTML can be trusted for: only a newer HTML counts,
  // then the run that made that PDF.
  const pdfAt = cv ? mtimeOf(cv.path) : 0;
  const newer = hits.find((h) => h.t >= pdfAt);
  return newer ? newer.p : runHtml(dataDir, reportNum, cv ? pdfAt : Infinity) ?? (hits.length ? hits[0].p : null);
}
// The HTML a CV PDF was made from (an edited copy when the PDF is the edited one), else the tailored HTML, or null.
export function cvHtmlFile(dataDir, row) {
  if (!row?.reportNum) return null;
  let dir = null;
  try { dir = realpathSync(join(dataDir, 'career', 'output')); } catch { dir = null; }
  const cv = dir ? findPdfs(dataDir, row.reportNum).cv : null;
  const own = cv ? cv.path.replace(/\.pdf$/i, '.html') : null;
  return own && containedFile(own, dir) ? own : findTailoredHtml(dataDir, row.reportNum);
}
const mtimeOf = (p) => { try { return statSync(p).mtimeMs; } catch { return 0; } };

const RUN = /^\d{8}-\d{6}-[0-9a-f]{8}$/;
// The cv.html of the newest finished "pdf" run whose report is reportNum and that ended before the CV PDF was made
// (a later run whose PDF was refused or never made does not count), or null. Run folders are named by time.
function runHtml(dataDir, reportNum, before) {
  let runsDir;
  try { runsDir = realpathSync(join(dataDir, 'ui-state', 'runs')); } catch { return null; }
  let ids;
  try { ids = readdirSync(runsDir).filter((f) => RUN.test(f)).sort().reverse(); } catch { return null; }
  for (const id of ids) {
    let meta = null;
    try { meta = JSON.parse(readText(join(runsDir, id, 'meta.json')) ?? 'null'); } catch { meta = null; }
    if (meta?.kind !== 'pdf' || meta.status !== 'done' || strip(meta.params?.report ?? '') !== strip(reportNum)) continue;
    if (Number.isFinite(before) && !(Date.parse(meta.endedAt) <= before)) continue;
    const file = join(runsDir, id, 'cv.html');
    if (containedFile(file, runsDir)) return file;
  }
  return null;
}

export const editsName = (n) => `cv-studio-${n}.json`;
const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

// Loads everything the page needs. { ok: false, reason } when there is no report, no tailored CV or a layout we cannot read.
export function loadStudio(dataDir, row) {
  const rep = findReport(dataDir, row);
  if (rep.state !== 'ok') return { ok: false, reason: 'no-report' };
  const reportNum = String(row.reportNum).padStart(3, '0');
  const file = findTailoredHtml(dataDir, row.reportNum);
  if (!file) return { ok: false, reason: 'no-tailored-cv' };
  const read = readFile(file);
  if (read.state !== 'ok') return { ok: false, reason: 'no-tailored-cv' };
  const html = read.text;
  const tree = parseBlocks(html);
  if (!tree.sections.some((s) => s.items.some((i) => i.bullets.length))) return { ok: false, reason: 'unreadable-layout' };

  const keywords = reportKeywords(rep.text);
  const keywordsIn = keywordFinder(keywords);
  const cv = readText(join(dataDir, 'career', 'cv.md')) ?? '';
  const base = parseBaseCv(cv);

  const bulletIds = tree.sections.flatMap((s) => s.items.flatMap((i) => i.bullets.map((b) => b.id)));
  const itemIds = tree.sections.flatMap((s) => s.items.map((i) => i.id));
  const items = new Map(tree.sections.flatMap((s) => s.items.map((i) => [i.id, i])));
  const itemText = (itemId) => {
    const item = items.get(itemId);
    let out = html.slice(item.start, item.end);
    for (const b of [...item.bullets].reverse()) out = out.slice(0, b.start - item.start) + out.slice(b.end - item.start);
    return htmlText(out);
  };
  let without = renderBlocks(tree, { hidden: new Set([...itemIds, ...bulletIds]), order: {}, text: {} });
  for (let prev = null; without !== prev;) { prev = without; without = without.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ''); }
  const sourceHash = sha(html);
  const doc = buildStudioDoc({ tree, base, keywords, sourceHash, keywordsIn, itemText, fixedText: htmlText(without) });

  let raw = null;
  const saved = readText(join(dataDir, 'ui-state', editsName(row.num)));
  if (saved) { try { raw = JSON.parse(saved); } catch { raw = null; } }
  const { edits, stale } = parseEdits(raw, sourceHash) ?? { edits: emptyEdits(sourceHash), stale: false };
  return { ok: true, reportNum, company: row.company, file: file.split(sep).pop(), tree, doc, edits, stale, keywordsIn, hasBase: base.entries.length > 0 || base.summary !== null, cvText: cv, html };
}

// The HTML to render: the tailored CV with the founder's edits applied.
export function studioHtml(load, edits) {
  const { view, added } = resolveStudio(load.doc, edits);
  return renderBlocks(load.tree, view, { added });
}

// All ids a draft may name, with their parent and siblings (computed here, never taken from a request).
export function idIndex(doc) {
  const map = new Map();
  map.set('root', { kind: 'root', siblings: doc.sections.map((s) => s.id) });
  for (const s of doc.sections) {
    map.set(s.id, { kind: 'section', parent: 'root', siblings: doc.sections.map((x) => x.id) });
    for (const i of s.items) {
      map.set(i.id, { kind: 'item', parent: s.id, siblings: s.items.map((x) => x.id) });
      for (const b of i.bullets) map.set(b.id, { kind: 'bullet', parent: i.id, siblings: i.bullets.map((x) => x.id), bullet: b });
    }
  }
  return map;
}
