// Draft cover letter page: the newest letter in a box to change, copy or make into a PDF, then the four questions.
// Claude only drafts; a PDF is made only through the confirm page. Nothing is sent from here.
import { app, html, name, details } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, buttonLink, initialsBadge } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { checkOfRun, latestLetter } from '../data/cover-letter.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { readTracker } from '../data/tracker.mjs';
import { renderMarkdown } from '../md.mjs';
import { coverForm, researchForm } from './career-ai-forms.mjs';

const PATH = '/career/applications';
// A cover run of this application that is still waiting or writing.
const activeRun = (ctx, row) => (ctx.runs?.list ? ctx.runs.list() : []).find((r) => r.kind === 'cover' && (r.status === 'queued' || r.status === 'running') && String(r.params?.report) === String(Number(row.reportNum)));

// What the CV does not show, when the last "Make a PDF" of exactly this text found something.
function notShown(ctx, d) {
  const check = checkOfRun(ctx, d.id);
  if (!check?.unsupported.length || check.letter !== d.letter) return '';
  return html`<div id="not-in-cv" role="alert"><h3>No PDF yet. Your CV does not show these:</h3><ul>${check.unsupported.map((c) => html`<li>${c}</li>`)}</ul>
<div class="row-actions row-actions-start"><a class="btn btn-primary" href="#letter-text">Change the letter</a><button type="submit" class="btn btn-secondary" formaction="/career/do/cover-pdf-confirmed">These are true, make the PDF</button></div></div>`;
}

function letterCard(ctx, row, d) {
  const lines = Math.min(30, Math.max(12, d.letter.split('\n').reduce((n, l) => n + 1 + Math.floor(l.length / 80), 0)));
  return html`<section class="card prep-card msg-card"><h2>Your letter</h2>
<form method="post" action="/career/do/cover-pdf" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="n" value="${String(row.num)}"><input type="hidden" name="runId" value="${d.id}">
${notShown(ctx, d)}
<label for="letter-text">You can change the text here.</label>
<textarea id="letter-text" name="letter" class="msg-draft" rows="${String(lines)}">${d.letter}</textarea>
<div class="row-actions row-actions-start"><button type="button" class="btn btn-primary copy" data-copy="letter-text" hidden>Copy letter</button><button type="submit" class="btn btn-secondary">Make a PDF of this letter</button></div>
</form><script src="/static/copy.js" defer></script></section>
${d.before.length ? html`<section class="card"><h2>Before you send</h2><ul>${d.before.map((b) => html`<li>${plainFiles(b)}</li>`)}</ul></section>` : ''}
${details('How Claude wrote this', html`<div class="md">${renderMarkdown(plainFiles(d.how), { headingOffset: 2 })}</div><p>${buttonLink(`/career/runs/${d.id}`, 'Open the run')}</p>`)}`;
}

export async function render(ctx) {
  const row = (readTracker(ctx.dataDir) ?? []).find((r) => r.num === ctx.params?.num && !r.dup);
  if (!row) return careerPage(PATH, { title: 'Draft cover letter', header: pageHeader({ title: 'Draft cover letter', back: [PATH, app('Pipeline')] }), body: html`<p class="empty">There is no application with that number.</p>`, path: `${PATH}/${ctx.params?.num}/cover-draft` });
  const base = `${PATH}/${row.num}`;
  const header = pageHeader({ title: html`${initialsBadge(row.company)} Draft cover letter`, sub: html`#${row.num} ${name(row.company)} · ${name(row.role)}`, back: [base, `#${row.num} ${row.company}`] });
  const hasReport = row.reportNum !== null && row.reportNum !== undefined;
  const draft = hasReport ? latestLetter(ctx, row.reportNum) : null;
  const active = hasReport ? activeRun(ctx, row) : null;
  const forms = () => html`${coverForm(row, { csrf: ctx.csrf, back: `${base}/cover-draft` })}${researchForm({ csrf: ctx.csrf, back: `${base}/cover-draft` })}`;
  const body = !hasReport
    ? html`<p class="empty">This application has no evaluation report yet. Evaluate the posting first, then come back.</p>`
    : html`<p class="note">Claude writes a draft for you to read and change. It never sends or attaches anything.</p>
${active ? html`<p class="note" role="status">Claude is writing a draft now. It takes a few minutes. <a href="/career/runs/${active.id}">See how far it is</a></p>` : ''}
${draft ? html`${letterCard(ctx, row, draft)}${details('Write a new draft', forms())}` : html`${active ? '' : html`<p class="note">No draft yet.</p>`}${forms()}`}`;
  return careerPage(PATH, { title: `Draft cover letter: ${row.company}`, header, body, path: `${base}/cover-draft` });
}
