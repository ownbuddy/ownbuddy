// Career PDF lookup. Read only. The request never names a file: a PDF is found
// from a report number, first in {DATA}/career/data/pdf-index.tsv, else among the
// names in {DATA}/career/output. A path is returned only when it is a plain .pdf
// file whose real path stays inside the real output folder.
import { join, sep } from 'node:path';
import { realpathSync, statSync, readdirSync } from 'node:fs';
import { readText } from '../files.mjs';

export const PDF_NAME = /^[\w.-]+\.pdf$/;
const KINDS = ['cv', 'cover'];
// A refused, too long draft (name.overflow.pdf, name.overflow-2.pdf). It is never shown as the CV or attached to a form.
const DRAFT = /\.overflow(?:-\d+)?\.pdf$/i;

const careerDir = (dataDir) => join(dataDir, 'career');

function realOutput(dataDir) {
  try {
    return realpathSync(join(careerDir(dataDir), 'output'));
  } catch {
    return null;
  }
}

const SEGMENT = /^[\w.-]+$/;
const MAX_FOLDERS = 4;

// rel is a file name, or folders and a file name joined with "/". Returns
// { name, path } (name is the last part, path is the real path) or null.
function checked(outDir, rel) {
  if (typeof rel !== 'string') return null;
  const parts = rel.split('/');
  const name = parts.pop();
  if (parts.length > MAX_FOLDERS || !PDF_NAME.test(name) || DRAFT.test(name) || name.startsWith('.') || name.includes('..')) return null;
  if (parts.some((s) => s === '.' || s === '..' || !SEGMENT.test(s))) return null;
  try {
    const real = realpathSync(join(outDir, ...parts, name));
    if (!real.startsWith(outDir + sep) || !real.endsWith('.pdf')) return null;
    if (!statSync(real).isFile()) return null;
    return { name, path: real, mtime: statSync(real).mtimeMs };
  } catch {
    return null;
  }
}

// The index holds paths like output/cv-x.pdf or output/send/acme/cv-x.pdf. Only
// output/ plus up to 4 plain folders plus a file name is accepted (checked() tests each part).
function indexName(cell) {
  const p = String(cell ?? '').trim().replaceAll('\\', '/');
  const m = /^(?:\.\/)?output\/(.+)$/.exec(p);
  return m ? m[1] : null;
}

const strip = (n) => String(n).replace(/^0+(?=\d)/, '');

function fromIndex(dataDir, outDir, num) {
  const text = readText(join(careerDir(dataDir), 'data', 'pdf-index.tsv'));
  const found = { cv: null, cover: null };
  if (!text) return found;
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split('\t');
    if (!/^\d{1,6}$/.test((f[0] ?? '').trim()) || strip(f[0].trim()) !== strip(num)) continue;
    const kind = (f[5] ?? '').trim() === 'cover' ? 'cover' : (f[5] ?? '').trim() && (f[5] ?? '').trim() !== 'cv' ? null : 'cv';
    if (!kind) continue;
    const hit = checked(outDir, indexName(f[1]));
    if (hit) found[kind] = hit; // a later row wins; a refused row never replaces a good one
  }
  return found;
}

// The report number must stand alone as a token of 3 or more digits (a date part
// such as 09 or 12 never counts).
function carriesNumber(name, num) {
  const tokens = name.replace(/\.pdf$/, '').split(/[-_.]/);
  return tokens.some((t) => /^\d{3,}$/.test(t) && strip(t) === strip(num));
}
const isCover = (name) => name.toLowerCase().split(/[-_.]/).includes('cover');

function fromNames(outDir, num, want) {
  let names;
  try {
    names = readdirSync(outDir);
  } catch {
    return {};
  }
  const best = {};
  for (const name of names) {
    if (!PDF_NAME.test(name) || !carriesNumber(name, num)) continue;
    const kind = isCover(name) ? 'cover' : 'cv';
    if (!want.includes(kind)) continue;
    const hit = checked(outDir, name);
    if (!hit) continue;
    const cur = best[kind];
    if (!cur || hit.mtime > cur.mtime || (hit.mtime === cur.mtime && hit.name > cur.name)) best[kind] = hit;
  }
  return best;
}

// Returns { cv, cover }, each { name, path } or null. num is the report number.
export function findPdfs(dataDir, num) {
  const out = { cv: null, cover: null };
  if (!/^\d{1,6}$/.test(String(num))) return out;
  const outDir = realOutput(dataDir);
  if (!outDir) return out;
  const idx = fromIndex(dataDir, outDir, String(num));
  const missing = KINDS.filter((k) => !idx[k]);
  const names = missing.length ? fromNames(outDir, String(num), missing) : {};
  for (const k of KINDS) {
    const h = idx[k] ?? names[k] ?? null;
    out[k] = h ? { name: h.name, path: h.path } : null;
  }
  return out;
}

// Returns { name, path } or null. kind is 'cv' or 'cover'.
export function findPdf(dataDir, num, kind) {
  return KINDS.includes(kind) ? findPdfs(dataDir, num)[kind] : null;
}

// The PDFs of a tracker row. Files are named by the REPORT number, never the tracker
// number, so this looks up row.reportNum. No report number (or a duplicate tracker
// number, when all rows are given) means no PDF.
export function pdfsForRow(dataDir, row, rows = null) {
  const none = { cv: null, cover: null };
  if (!row || row.dup || !Number.isInteger(row.reportNum)) return none;
  if (rows && row.num !== null && rows.filter((r) => r.num === row.num).length > 1) return none;
  return findPdfs(dataDir, row.reportNum);
}

// The PDF route: tracker number to its one row, then to its report number. Duplicate
// or unknown tracker numbers give null.
export function findPdfForNumber(dataDir, rows, num, kind) {
  const same = (rows ?? []).filter((r) => r.num === num);
  if (same.length !== 1) return null;
  const rn = same[0].reportNum;
  return Number.isInteger(rn) ? findPdf(dataDir, rn, kind) : null;
}

export const hasAnyPdf = (dataDir, row, rows = null) => { const p = pdfsForRow(dataDir, row, rows); return !!(p.cv || p.cover); };
