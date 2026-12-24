// "Can job portals read your CV?": the ATS readability check of this application's CV, in plain words.
// Deterministic and read-only: it reads the CV's HTML and changes nothing.
import { app, html } from '../html.mjs';
import { readFile } from '../files.mjs';
import { auditAts } from '../run/scripts.mjs';
import { cvHtmlFile } from '../data/cv-studio-load.mjs';

// What each finding means for the founder, and what to do. The checker's own text is technical.
const PLAIN = {
  'text-layer': app('There is very little text a portal can select. The CV may be a picture of text, which portals cannot read.'),
  'section-headings': app('Some usual headings (Experience, Education, Skills) are missing, so a portal may not know where each part starts.'),
  'email-in-header-footer': app('Your email is only in the page header or footer. Many portals skip those, so they may not find it.'),
  'email-missing': app('No email address was found in the CV.'),
  'phone-missing': app('No phone number was found. It is optional, but many portal forms expect one.'),
  'layout-tables': app('The layout uses tables. Portals can read table cells in the wrong order.'),
  'multi-column': app('The layout has more than one column. A single column is read most reliably.'),
  'absolute-positioning': app('Some parts are placed at fixed spots on the page, which can scramble the reading order.'),
  'images-text-baked': app('Some text seems to be inside images. Portals cannot read text in a picture.'),
  'images-non-photo': app('The CV has images other than a photo. Make sure no words are inside them.'),
  fonts: 'It uses a less common font. Arial, Calibri or Helvetica are the safest.',
  charset: 'The file does not say it uses UTF-8, so letters like ü or é may come out wrong.',
  'hidden-text': app('Some text may be hidden. Portals and recruiters treat hidden keywords as a warning sign.'),
};
const LEVEL = { critical: ['Must fix', 'tag-danger'], warning: ['Worth fixing', 'tag-warning'], info: ['Good to know', 'tag-info'] };

// Two findings the checker makes on our own CV design that do not hurt a portal: an unusual font that is only a fallback
// after a safe first font, and display:none rules that only hide empty boxes (":empty"). They are left out of the list.
const firstFonts = (text) => [...text.matchAll(/font-family\s*:\s*([^;}{]+)/gi)]
  .map((m) => m[1].split(',')[0].trim().replace(/^['"]|['"]$/g, '').toLowerCase());
const onlyFallback = (issue, text) => {
  const named = [...issue.message.matchAll(/(?:^|,\s*|:\s*)([a-z][a-z0-9 ]+?)(?=,|\.\s)/gi)].map((m) => m[1].trim().toLowerCase());
  const first = new Set(firstFonts(text));
  return named.length > 0 && named.every((n) => !first.has(n));
};
const onlyEmptyHidden = (text) => {
  const rules = [...text.matchAll(/([^{}]*)\{[^{}]*display\s*:\s*none[^{}]*\}/gi)].map((m) => m[1].trim());
  const inline = /style\s*=\s*["'][^"']*display\s*:\s*none/i.test(text) || /visibility\s*:\s*hidden|font-size\s*:\s*0|opacity\s*:\s*0[;\s}]/i.test(text);
  return !inline && rules.length > 0 && rules.every((sel) => sel.split(',').every((x) => /:empty\s*$/.test(x.trim())));
};
const falseAlarm = (issue, text) => (issue.id === 'fonts' && onlyFallback(issue, text)) || (issue.id === 'hidden-text' && onlyEmptyHidden(text));

export function atsResult(dataDir, row) {
  const file = cvHtmlFile(dataDir, row);
  if (!file) return { state: 'no-cv' };
  const read = readFile(file);
  if (read.state === 'too-big') return { state: 'too-big' };
  if (read.state !== 'ok') return { state: 'no-cv' };
  try {
    const result = auditAts(read.text);
    return { state: 'ok', result: { ...result, issues: result.issues.filter((i) => !falseAlarm(i, read.text)) } };
  } catch { return { state: 'failed' }; }
}

export function atsCard(dataDir, row) {
  const r = atsResult(dataDir, row);
  const head = html`<h2>Can job portals read your CV?</h2>`;
  if (r.state === 'no-cv') return html`<section class="card" id="ats">${head}<p class="note">Make a CV for this job first. Then this shows whether job portals can read it.</p></section>`;
  if (r.state === 'too-big') return html`<section class="card" id="ats">${head}<p class="note">This CV file is too big to check. A normal CV is far smaller, so make the CV again.</p></section>`;
  if (r.state === 'failed') return html`<section class="card" id="ats">${head}<p class="note">The check could not read this CV.</p></section>`;
  const { score, grade, issues } = r.result;
  const order = { critical: 0, warning: 1, info: 2 };
  const list = [...issues].sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3));
  const verdict = list.some((i) => i.severity === 'critical') ? 'A portal may miss important parts of this CV.'
    : score >= 90 ? 'Job portals should read this CV without trouble.' : 'Job portals should read it, with small risks below.';
  const items = list.length ? html`<ul class="ats-issues">${list.map((i) => {
    const [label, cls] = LEVEL[i.severity] ?? LEVEL.info;
    return html`<li><span class="tag ${cls}">${label}</span> ${PLAIN[i.id] ?? i.message}</li>`;
  })}</ul>` : html`<p>Nothing to fix.${score < 100 ? ' A few points come off for small things in the design that do not change how a portal reads it.' : ''}</p>`;
  return html`<section class="card" id="ats">${head}<p class="meter-value">${score} of 100</p><p>${verdict}</p>${items}
<p class="note">Checks the layout, headings, contact details, fonts and hidden text of the CV this job uses. Nothing here edits your CV.</p></section>`;
}
