// Why a CV or cover letter PDF was refused, in a form the app can act on. Pure text reading, plus the
// clean up of the too-long draft this render left. Used by ui-write save-cv-pdf and save-cover-pdf.
//
// fix.kind: 'pages' (too long) or 'content' (a check refused the words). Both can be corrected by
// writing the document again, so the one click job does that by itself. No fix: a technical failure.
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const PAGES = /(?:CV|Cover letter) is (\d{1,3}) pages?; the allowed maximum is (\d{1,3}) pages?/;
const CONTENT = /fact check failed|voice check|section order|locked section|chronolog|newest first|do not contain these claims/i;
const FAILED = /(?:PDF generation failed|Fact check failed)[^]*/;

/** @returns {{ error: string, fix?: { kind: string, pages?: number, max?: number, detail: string } }} */
export function refusalOf(output, { what = 'CV', fallback = 'The PDF could not be made' } = {}) {
  const text = String(output ?? '').trim();
  const pages = PAGES.exec(text);
  if (pages) {
    const [n, max] = [Number(pages[1]), Number(pages[2])];
    const error = `The ${what} came out at ${n} pages, and at most ${max} ${max === 1 ? 'is' : 'are'} allowed, so no PDF was made.`;
    return { error, fix: { kind: 'pages', pages: n, max, detail: error } };
  }
  const why = (FAILED.exec(text)?.[0] ?? text.split('\n').slice(-3).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 900);
  if (!why) return { error: fallback };
  return CONTENT.test(why) ? { error: why, fix: { kind: 'content', detail: why } } : { error: why };
}

const overflowIn = (dir, stem) => { try { return readdirSync(dir).filter((f) => f.startsWith(`${stem}.overflow`) && f.endsWith('.pdf')); } catch { return []; } };

/** Remembers the drafts that are there now; the returned function removes only the ones made since. */
export function overflowCleaner(dir, stem) {
  const before = new Set(overflowIn(dir, stem));
  return () => { for (const f of overflowIn(dir, stem)) if (!before.has(f)) rmSync(join(dir, f), { force: true }); };
}
