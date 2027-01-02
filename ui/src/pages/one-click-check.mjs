// The check page of the one click apply: shown inside the progress page whenever the job waits with ask "check".
// Nothing is typed into the site before the founder clicks "Fill the form". Everything shown comes from outside
// (the site, Claude, the form) and is escaped. The cover letter and the answers are hidden in mask mode (sens).
import { app, html, raw, sens } from '../html.mjs';
import { notice } from '../components.mjs';
import { letterParagraphs } from '../run/letter-text.mjs';

const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');

function answerItem(a) {
  const label = typeof a?.label === 'string' ? a.label : ''; // whole: the founder sees exactly what will be typed
  const value = typeof a?.value === 'string' ? a.value : '';
  const flagged = a?.flagged === true;
  return html`<li class="${flagged ? 'check-flagged' : ''}"><strong>${label}</strong>
${flagged ? html`<p class="note"><strong>Check this one.</strong> ${str(a?.reason, 300)} Left empty unless you edit it.</p>` : ''}
${sens(html`<p>${value || '(empty)'}</p>`, { block: true })}</li>`;
}

// act(ctx, action, id, label, cls, extra): the button form of the progress page. job.check should be the whole check
// (ctx.oneClick.checkView), not the short copy in the job file; its hash goes back with "Fill the form".
export function checkCard(ctx, job, links, act) {
  const c = job.check && typeof job.check === 'object' ? job.check : {};
  const host = str(c.host, 200) || 'an unknown site';
  const skipped = Boolean(c.coverSkipped); // the engine sends the reason as text, or '' when there is a letter
  const letter = skipped ? null : letterParagraphs(ctx, c.coverRun);
  const answers = Array.isArray(c.answers) ? c.answers : [];
  const open = Array.isArray(c.open) ? c.open.filter((q) => q && typeof q.label === 'string') : [];
  return html`<section class="card check-card"><h2>Check everything before anything is typed</h2>
<p class="note">The form will be filled on this site:</p>
<p class="check-host"><strong>${host}</strong></p>
${str(c.note, 300) ? notice(str(c.note, 300), 'danger') : ''}
${c.newHost === true ? notice(html`<strong>This is a different site from the one you confirmed.</strong> Look at the name above. ${ctx.phone ? '' : raw('Click "Fill the form" only if you trust it.')}`, 'danger') : ''}
<p>Your details, answers, CV and cover letter will be typed and uploaded into ${host}. The site may keep them even if you never submit.</p>
<h3>Cover letter</h3>
${skipped ? html`<p>No cover letter was written for this job. ${str(c.coverSkipped, 200)}</p>`
    : letter ? sens(html`${letter.map((p) => html`<p>${p}</p>`)}`, { block: true })
      : html`<p class="note">The letter text could not be read. Open the letter PDF below.</p>`}
<h3>Documents that will be uploaded</h3>
<p>${links.cv || html`<span class="note">No CV PDF was found.</span>`} ${str(c.cvName, 200) ? html`<span class="note">(${str(c.cvName, 200)})</span>` : ''}
${skipped ? '' : html` ${links.cover || html`<span class="note">No letter PDF was found.</span>`} ${str(c.coverName, 200) ? html`<span class="note">(${str(c.coverName, 200)})</span>` : ''}`}</p>
${!skipped && c.letterPlace === 'text' ? html`<p class="note">This form takes the cover letter as text, so the letter above is typed into it. The letter PDF has no place on this form.</p>` : ''}${!skipped && c.letterPlace === 'none' ? html`<p class="note">This form has no place for a cover letter. It is kept here for you.</p>` : ''}
<h3>Answers (${answers.length})</h3>
${answers.length ? html`<ul class="check-answers">${answers.map(answerItem)}</ul>` : html`<p class="note">There are no drafted answers.</p>`}
${open.length ? html`<h3>Left open for you (${open.length})</h3><p class="note">These questions have no answer yet, for example work rights or moving, which you have not confirmed. They stay empty in the form. Answer them yourself in the window${ctx.phone ? ' on your Mac' : ''}.</p><ul class="check-answers">${open.map((q) => html`<li><strong>${q.label}</strong>${q.required ? html` <span class="note">(required)</span>` : ''}</li>`)}</ul>` : ''}
${ctx.phone ? html`<p>Edit the answers on your Mac.</p>` : html`<p><a href="/career/apply-helper${Number.isInteger(job.n) ? `?n=${job.n}` : ''}">${app('Open the form helper')}</a> to edit the answers, then come back to this page.</p>`}
<div class="action-bar">${act(ctx, 'one-click-approve', job.id, 'Fill the form', 'btn-primary', { hash: str(c.hash, 40) })}${act(ctx, 'one-click-stop', job.id, 'Stop', 'btn-danger')}</div></section>`;
}
