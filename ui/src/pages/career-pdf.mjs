// PDF viewer (/career/applications/<n>/pdf/<cv|cover>) and its download variant. ctx.params is { num, kind, download }.
// Contract: returns { status, body (Buffer), filename }; 404 when no file is found.
// The tracker number is mapped to its one row and its report number; the file comes from findPdf (inside output/ only); the request never names a file.
import { readFileSync, statSync } from 'node:fs';
import { findPdfForNumber } from '../data/pdfs.mjs';
import { readTracker } from '../data/tracker.mjs';
import { sentFile } from '../data/sent-record.mjs';

const MAX_BYTES = 25 * 1024 * 1024;
const none = { status: 404, filename: 'document.pdf', body: Buffer.alloc(0) };

// One part of the download name: lower case, accents folded, runs of other characters become one "-", at most 40 characters.
function part(text) {
  const p = String(text ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return p;
}

// Pure. The name a download is saved under: <company>-<role>-cv.pdf or <company>-<role>-cover-letter.pdf.
export function downloadName(row, kind, num) {
  const tail = kind === 'cover' ? 'cover-letter' : 'cv';
  const base = [part(row?.company), part(row?.role)].filter(Boolean).join('-');
  return `${base || `application-${num}`}-${tail}.pdf`;
}

export async function render(ctx) {
  const rows = readTracker(ctx.dataDir);
  const kind = String(ctx.params?.kind ?? '');
  const kept = kind.startsWith('sent-') ? sentFile(ctx.dataDir, ctx.params?.num, kind.slice(5)) : null; // the copy kept at Applied
  const hit = kind.startsWith('sent-') ? (kept ? { path: kept, name: `${kind.slice(5)}-sent.pdf` } : null) : findPdfForNumber(ctx.dataDir, rows, ctx.params?.num, kind);
  if (!hit) return none;
  try {
    if (statSync(hit.path).size > MAX_BYTES) return none;
    const body = readFileSync(hit.path);
    if (body.subarray(0, 5).toString('latin1') !== '%PDF-') return none; // not a real PDF: never served as one
    if (ctx.params?.download) {
      const row = rows.find((r) => r.num === ctx.params.num);
      return { status: 200, filename: downloadName(row, kind.replace('sent-', ''), ctx.params.num), body };
    }
    return { status: 200, filename: hit.name, body };
  } catch {
    return none;
  }
}
