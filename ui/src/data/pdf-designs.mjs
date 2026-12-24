// Which design made each CV PDF. A small tolerant reader of {DATA}/career/data/pdf-designs.tsv (written by the job search
// script; the app imports nothing from it). Read only. A missing, broken or very large file gives "not recorded", never an error.
// Columns: pdf, design, source, colour, text_size, spacing, paper, photo, date. The last line for a path wins.
import { join } from 'node:path';
import { readFile } from '../files.mjs';
import { screenName } from './design.mjs';

export const NOT_RECORDED = 'Design not recorded';
const MAX_LINES = 20000;
const WORD = /^[\w .'-]{1,40}$/;

// The path from "output/" on, with forward slashes. The same key for the record and for a real file path.
export function pdfKey(path) {
  const p = String(path ?? '').trim().replaceAll('\\', '/');
  const at = p.lastIndexOf('/output/');
  if (at >= 0) return p.slice(at + 1);
  return p.startsWith('output/') ? p : p.startsWith('./output/') ? p.slice(2) : null;
}

/** Map from key (output/...) to { design, source, colour, textSize, spacing }. Lines without a design are kept as design null. */
export function readPdfDesigns(dataDir) {
  const map = new Map();
  let r;
  try { r = readFile(join(dataDir, 'career', 'data', 'pdf-designs.tsv')); } catch { return map; }
  if (r.state !== 'ok') return map; // missing, or over 5 MB
  const lines = r.text.split(/\r?\n/);
  for (let i = 0; i < Math.min(lines.length, MAX_LINES); i += 1) {
    const raw = lines[i];
    if (!raw || raw.startsWith('#')) continue;
    const c = raw.split('\t');
    const key = pdfKey(c[0]);
    if (!key || c.length < 6) continue;
    const cell = (n) => { const v = (c[n] ?? '').trim(); return v === '-' || v === '' ? null : v; };
    const design = cell(1);
    map.set(key, { design: design && WORD.test(design) ? design : null, source: cell(2), colour: cell(3), textSize: cell(4), spacing: cell(5) });
  }
  return map;
}

export const recordFor = (map, pdfPath) => { const k = pdfKey(pdfPath); return k ? map.get(k) ?? null : null; };

const part = (v, normal, bad = /[^\w -]/) => (v && v !== normal && v !== '-' && !bad.test(v) ? v : null);

/** "Modern design", or with the adjustments: "Modern design, blue, large text". Never a guess: no record says so. */
export function designLine(rec) {
  if (!rec || !rec.design) return NOT_RECORDED;
  const parts = [`${screenName(rec.design, rec.design)} design`];
  const colour = part(rec.colour, 'normal');
  if (colour) parts.push(colour === 'own' ? 'own colours' : colour);
  const size = part(rec.textSize, 'normal');
  if (size) parts.push(`${size} text`);
  const gap = part(rec.spacing, 'normal');
  if (gap) parts.push(`${gap} spacing`);
  return parts.join(', ');
}

/** The sentence for the Application page. */
export function designSentence(rec) {
  if (!rec || !rec.design) return `${NOT_RECORDED}. This CV was made before designs were recorded.`;
  return `This CV was made with the ${designLine(rec)}.`;
}
