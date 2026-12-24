// The cover letter as plain paragraphs, from the cover run's payload. Used by the check page and for a form that asks
// for the letter as text. Null when it cannot be read.
const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const LETTER_ORDER = ['greeting', 'opening', 'profile_intro'];

export function letterParagraphs(ctx, runId) {
  if (typeof runId !== 'string' || typeof ctx.runs?.readFile !== 'function') return null;
  let payload;
  try { payload = JSON.parse(ctx.runs.readFile(runId, 'cover-payload.json') ?? 'null'); } catch { return null; }
  const l = payload?.letter;
  if (!l || typeof l !== 'object') return null;
  const out = LETTER_ORDER.map((k) => str(l[k], 3000));
  if (Array.isArray(l.achievements)) for (const a of l.achievements.slice(0, 12)) out.push(`${str(a?.lead, 500)} ${str(a?.impact, 1000)}`.trim());
  out.push(str(l.problems_section, 3000), str(l.closing, 3000), str(l.language_closing, 3000));
  const name = str(payload?.candidate?.name, 200);
  if (name) out.push(name);
  const text = out.map((p) => p.trim()).filter(Boolean);
  return text.length ? text : null;
}

// Does this question ask for the cover letter? (the same words as the form helper's isCoverLabel)
export const isLetterLabel = (label) => /cover(ing)?\s*letter|motivation(al)?\s*letter|anschreiben|motivationsschreiben|lettre\s+de\s+motivation|carta\s+de\s+presentaci[óo]n/iu.test(String(label ?? ''));

// A text box for the letter itself: a short label that is not a question about it.
export const isLetterBox = (label) => isLetterLabel(label) && !/\?|\bnot\b/i.test(label) && String(label).trim().split(/\s+/).length <= 8;
