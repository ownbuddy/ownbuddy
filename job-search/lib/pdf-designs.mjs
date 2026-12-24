// lib/pdf-designs.mjs: which design made each CV PDF.
// generate-pdf.mjs is the only place that makes a CV PDF, so it writes the record.
// File: pdf-designs.tsv beside pdf-index.tsv (data/pdf-designs.tsv of the career data).
// Append only; the last line for a PDF path wins. pdf-index.tsv is not touched
// because other programs read its columns by position.
//
// Columns: pdf, design, source, colour, text_size, spacing, paper, photo, date
//   pdf        path as in pdf-index.tsv (relative to the workspace, forward slashes)
//   design     design name, or - when the CSS matched no design or two of them
//   source     own | built-in | -
//   colour     a preset name, own, normal, or -
//   text_size  small | normal | large, or -
//   spacing    compact | normal | roomy, or -
//   paper      a4 | letter
//   photo      yes | no
//   date       YYYY-MM-DD

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { loadYaml } from './yaml-document.mjs';
import { designOfHtml } from './cv-design.mjs';
import { lookFrom } from './cv-look.mjs';
import { withPipelineLock } from '../pipeline-lock.mjs';

export const PDF_DESIGNS_HEADER = '# pdf\tdesign\tsource\tcolour\ttext_size\tspacing\tpaper\tphoto\tdate - written by generate-pdf.mjs, do not edit';
export const PDF_DESIGNS_FIELDS = ['pdf', 'design', 'source', 'colour', 'text_size', 'spacing', 'paper', 'photo', 'date'];

export function pdfDesignsPathFor(pdfIndexPath) {
  return join(dirname(pdfIndexPath), 'pdf-designs.tsv');
}

const cell = (v) => String(v ?? '-').replace(/[\t\r\n]+/g, ' ').trim() || '-';

function lookOf(profilePath) {
  try {
    return lookFrom(loadYaml(readFileSync(profilePath, 'utf-8')) || {});
  } catch {
    return null;
  }
}

/**
 * The line for one CV, without writing it.
 * @param {{html: string, pdf: string, paper: string, date: string, profilePath?: string, dir?: string, userDir?: string}} o
 *   html: the CV HTML as it was handed to the renderer (no look block needed; it is ignored).
 */
export function designRecordFor({ html, pdf, paper, date, profilePath, dir, userDir }) {
  const found = designOfHtml(html, { dir, userDir });
  const look = profilePath ? lookOf(profilePath) : null;
  return {
    pdf,
    design: found.recorded ? found.name : null,
    source: found.recorded ? (found.own ? 'own' : 'built-in') : null,
    colour: look?.colour ?? null,
    text_size: look?.textSize ?? null,
    spacing: look?.spacing ?? null,
    paper,
    photo: /class\s*=\s*["'][^"']*\bcv-photo\b/i.test(html) ? 'yes' : 'no',
    date,
  };
}

/** Append one line. Locked, so two renders at once lose no line. */
export async function appendPdfDesign(file, record) {
  mkdirSync(dirname(file), { recursive: true });
  const line = PDF_DESIGNS_FIELDS.map((k) => cell(record[k])).join('\t') + '\n';
  await withPipelineLock(file, () => {
    const head = existsSync(file) ? '' : PDF_DESIGNS_HEADER + '\n';
    appendFileSync(file, head + line);
  });
}

/** Read the file: Map from pdf path to its last record. A missing file is an empty map. */
export function readPdfDesigns(file) {
  const map = new Map();
  let text;
  try {
    text = readFileSync(file, 'utf-8');
  } catch {
    return map;
  }
  for (const raw of text.split('\n')) {
    if (!raw || raw.startsWith('#')) continue;
    const parts = raw.split('\t');
    if (parts.length < PDF_DESIGNS_FIELDS.length) continue;
    const rec = Object.fromEntries(PDF_DESIGNS_FIELDS.map((k, i) => [k, parts[i] === '-' ? null : parts[i]]));
    map.set(rec.pdf, rec);
  }
  return map;
}
