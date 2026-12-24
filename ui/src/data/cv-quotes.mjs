// "Found in your CV": only words that really are in the CV. The report's evidence cell mixes quotes, remarks and
// sometimes words of the job advert, so each quoted piece is looked up in the CV text and the rest is not shown.
import { careerFile } from '../files.mjs';

const flat = (s) => String(s ?? '').toLowerCase().replace(/[*_`#]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
const trimEnds = (s) => s.replace(/^[\s.,;:]+|[\s.,;:]+$/g, '');

export function quotesInCv(evidence, cvText) {
  const cv = flat(cvText);
  const found = [];
  for (const m of String(evidence ?? '').matchAll(/"([^"]+)"|\u201c([^\u201d]+)\u201d/g)) {
    const quote = (m[1] ?? m[2]).trim();
    const pieces = quote.split(/\u2026|\.\.\./).map((p) => trimEnds(flat(p))).filter(Boolean);
    if (pieces.join('').length >= 8 && pieces.every((p) => cv.includes(p))) found.push(quote);
  }
  return found;
}

export function foundInCv(dataDir, evidence) {
  let cv = null;
  try { cv = careerFile(dataDir, 'cv.md'); } catch { cv = null; }
  const found = quotesInCv(evidence, cv ?? '');
  return found.length ? found.map((q) => `"${q}"`).join(' ') : 'Nothing found in your CV.';
}
