// CV page (/career/cv): edit cv.md, see it rendered, and import a CV from pasted text or an .md or .txt file (a Claude run whose result is a proposal).
// Saving goes through the confirmation page and the cv-save change; an empty CV is refused. No JavaScript.
import { html, section, empty, details } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { trackerStep } from '../next-step.mjs';
import { pageHeader, notice } from '../components.mjs';
import { NEED_TEXT } from '../data/score-ready.mjs';
import { csrfInput } from '../http.mjs';
import { careerFile } from '../files.mjs';
import { renderMarkdown } from '../md.mjs';
import { cvReadiness } from '../data/setup.mjs';
import { screenName } from '../data/design.mjs';
import { cvGapsSection } from './career-cv-gaps.mjs';

const BACK = '/career/cv';

// The card about the chosen design. A failed read shows nothing, never an error.
export async function designCard(ctx) {
  let d = null;
  try { d = ctx.designs ? await ctx.designs.read() : null; } catch { d = null; }
  if (!d || !d.ok) return '';
  if (!d.usable) return html`<section class="card design-card"><p>Your chosen design cannot be used, so no new CV can be made.</p><p><a class="btn btn-secondary" href="/career/design">Choose a design</a></p></section>`;
  const name = d.inUse ? d.inUse.screenName : screenName(d.chosen ?? 'standard');
  return html`<section class="card design-card"><p>Your CVs use the <strong>${name}</strong> design.</p><p><a class="btn btn-secondary" href="/career/design">Change the design</a></p></section>`;
}

export const editor = (ctx, text, ready) => section('Edit your CV', () => html`${text && ready.hint ? html`<p class="note">${ready.hint}</p>` : ''}
<form method="post" action="/career/do/cv-save" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${BACK}">
<label for="cv-text">Text of your CV. A line that starts with # is a heading, a line that starts with - is a bullet point.</label><textarea id="cv-text" name="text" rows="24" spellcheck="false" required>${text}</textarea>
<button type="submit" class="btn btn-primary">Review the change</button></form>
<p class="note">${ready.words} words. A copy of the CV from before is kept after every save.</p>`);

export const importer = (ctx, title) => section(title, () => html`
<p>Open your CV, copy all of its text and paste it here. Claude tidies it up and shows you the result. Nothing is saved until you approve. The text is sent to Anthropic and uses your own Claude plan.</p>
<form method="post" action="/career/do/run-start" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="cv-ingest"><input type="hidden" name="back" value="${BACK}">
<label for="cv-paste">Pasted CV text</label><textarea id="cv-paste" name="text" rows="10" required></textarea>
<button type="submit" class="btn btn-primary">Review the import</button></form>
<form method="post" action="/career/do/cv-upload" enctype="multipart/form-data" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="back" value="${BACK}">
<label for="cv-file">Or upload your CV as a PDF, a Word file or a plain text file (up to 10 MB)</label><input type="file" id="cv-file" name="file" accept=".pdf,.docx,.md,.markdown,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown" required>
<p class="note">A PDF is sent to Claude as it is. From a Word or text file only the text is sent.</p>
<button type="submit" class="btn btn-secondary">Review the import</button></form>`);

export async function render(ctx) {
  const cv = careerFile(ctx.dataDir, 'cv.md');
  const text = typeof cv === 'string' ? cv : '';
  const ready = cvReadiness(text);
  const gaps = text ? await cvGapsSection(ctx).catch(() => '') : ''; // no CV yet: there is nothing to compare
  return careerPage('/career/cv', {
    title: 'CV',
    next: trackerStep(ctx),
    header: pageHeader({ title: 'CV', sub: 'Your CV is the source for every evaluation and every tailored CV.' }),
    body: text ? html`${gaps}${await designCard(ctx)}${editor(ctx, text, ready)}
${section('How it reads', () => html`<div class="cv-preview report">${renderMarkdown(text, { headingOffset: 1 })}</div>`)}
${importer(ctx, 'Replace it with another CV')}` : html`${ctx.query?.get('need') === 'cv' ? html`<div data-keep-job>${notice(NEED_TEXT.cv, 'warning')}</div>` : empty('There is no CV yet.')}${importer(ctx, 'Add your CV')}${details('Or write it yourself', editor(ctx, text, ready))}${await designCard(ctx)}`,
  });
}
