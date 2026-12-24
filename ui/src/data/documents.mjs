// Documents: the PDFs in {DATA}/career/output (top level only), with kind, date and report number
// from data/pdf-index.tsv when it names them. Read only. Copy of the old dashboard's documents.ts.
// A request names a document by a short id (a hash of the file name), never by a path.
import { createHash } from 'node:crypto';
import { join, sep } from 'node:path';
import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { readText } from '../files.mjs';
import { PDF_NAME } from './pdfs.mjs';
import { readPdfDesigns, recordFor, designLine } from './pdf-designs.mjs';

export const DOC_ID = /^[0-9a-f]{16}$/;
export const idOf = (filename) => createHash('sha1').update(filename).digest('hex').slice(0, 16);

function outputDir(dataDir) {
  try { return realpathSync(join(dataDir, 'career', 'output')); } catch { return null; }
}

function manifest(dataDir, outDir) {
  const rows = new Map(); // file name -> { reportId, format, date, kind }
  const text = readText(join(dataDir, 'career', 'data', 'pdf-index.tsv'));
  if (!text) return rows;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const c = line.split('\t');
    const p = String(c[1] ?? '').trim().replaceAll('\\', '/');
    const m = /^(?:\.\/)?output\/([^/]+)$/.exec(p); // only direct children of output/
    if (!m || !PDF_NAME.test(m[1])) continue;
    const raw = String(c[5] ?? '').trim().toLowerCase();
    rows.set(m[1], { reportId: String(c[0] ?? '').trim(), format: String(c[3] ?? '').trim(), date: String(c[4] ?? '').trim(), kind: raw === 'cover' ? 'cover' : raw === 'cv' || raw === '' ? 'cv' : 'unknown' });
  }
  return rows;
}

// [{ id, filename, kind, date, reportId, format, mtimeMs, size }], newest first.
export function listDocuments(dataDir) {
  const out = outputDir(dataDir);
  if (!out) return [];
  let names;
  try { names = readdirSync(out); } catch { return []; }
  const rows = manifest(dataDir, out);
  const designs = readPdfDesigns(dataDir);
  const docs = [];
  for (const filename of names) {
    if (!PDF_NAME.test(filename) || filename.startsWith('.')) continue;
    const abs = join(out, filename);
    try {
      const l = lstatSync(abs);
      if (!l.isFile() || l.isSymbolicLink()) continue; // symbolic links are never listed
      const real = realpathSync(abs);
      if (!real.startsWith(out + sep)) continue;
      const row = rows.get(filename);
      let kind = row?.kind ?? 'unknown';
      if (kind === 'unknown') {
        const n = filename.toLowerCase().replace(/\.pdf$/, '');
        if (n.startsWith('cv-')) kind = 'cv';
        else if (/^cover([-_]|$)/.test(n) || /[-_]cover$/.test(n)) kind = 'cover';
      }
      const design = kind === 'cv' ? designLine(recordFor(designs, real)) : null;
      docs.push({ id: idOf(filename), design, filename, kind, date: row?.date || null, reportId: row?.reportId || null, format: row?.format || null, mtimeMs: l.mtimeMs, size: l.size });
    } catch { /* skipped */ }
  }
  return docs.sort((a, b) => b.mtimeMs - a.mtimeMs || a.filename.localeCompare(b.filename));
}

const MAX_BYTES = 25 * 1024 * 1024;

// The path of a listed document by its id, or null. The file is looked up in the list, so the id never becomes a path.
export function findDocument(dataDir, id) {
  if (!DOC_ID.test(String(id))) return null;
  const doc = listDocuments(dataDir).find((d) => d.id === id);
  const out = outputDir(dataDir);
  if (!doc || !out || doc.size > MAX_BYTES) return null;
  try {
    const real = realpathSync(join(out, doc.filename));
    if (!real.startsWith(out + sep) || !statSync(real).isFile()) return null;
    return { ...doc, path: real };
  } catch { return null; }
}
