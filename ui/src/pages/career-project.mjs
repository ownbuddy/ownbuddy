// Tell Claude about your skills > Add a project from a link. Start a project-read run (web only, through the confirmation page),
// then check the entry here and add it to the CV with the confirmed action project-add.
import { signInBox } from './sign-in-box.mjs';
import { html, sens } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { speakControls } from './speak.mjs';
import { RUN_ID_RE } from '../state.mjs';
import { careerFile } from '../files.mjs';
import { projectOf, hasProject } from '../actions/project-add.mjs';
import { here } from '../phone/words.mjs';

const PATH = '/career/skills';
const STATUS_WORD = { queued: 'Waiting', running: 'Working', done: 'Done', failed: 'Failed', cancelled: 'Stopped', interrupted: 'Stopped' };

function result(ctx, id) {
  const run = ctx.runs?.get?.(id);
  if (!run || run.kind !== 'project-read') return html`<p class="note">That entry is not known.</p>`;
  if (run.status === 'queued' || run.status === 'running') return html`<p role="status"><span class="tag tag-info">${STATUS_WORD[run.status]}</span> Claude is reading it. It takes a minute or two. You can follow it under Tasks.</p>`;
  if (run.status !== 'done') return signInBox(ctx, run, html`<p class="note">This ended without an entry. ${here(run.error || '')} Nothing was changed.</p>`);
  const p = projectOf(ctx.runs, id);
  if (!p) return html`<p class="note">The entry of this run could not be read. Nothing was changed.</p>`;
  let has = false;
  try { has = hasProject(careerFile(ctx.dataDir, 'cv.md') ?? '', p.name); } catch { has = false; }
  return html`<div class="project-result" id="project-result"><p class="eyebrow">Entry for your CV</p>
<div class="project-preview"><p><strong>${sens(p.name)}</strong>${p.tagline ? html` · ${sens(p.tagline)}` : ''}</p>${p.context ? html`<p class="note">${sens(p.context)}</p>` : ''}
<ul>${p.bullets.map((b) => html`<li>${sens(b)}</li>`)}</ul></div>
<p class="note"><strong>Check every line.</strong> Claude wrote it only from ${p.source ? sens(p.source) : 'what you pasted'}. Add it only if you can stand behind every line in an interview.</p>
${has ? html`<p class="notice notice-info" role="status">${sens(p.name)} is in your CV already.</p>`
    : html`<form method="post" action="/career/do/project-add">${csrfInput(ctx.csrf)}<input type="hidden" name="run" value="${id}"><input type="hidden" name="back" value="${PATH}?project=${id}#project-result">
<div class="row-actions row-actions-start"><button type="submit" class="btn btn-primary">Add to my CV</button></div></form><p class="note">You see the change before it is saved. Your old CV is kept as a backup.</p>`}</div>`;
}

export function projectCard(ctx) {
  const id = ctx.query?.get?.('project');
  const recent = (ctx.runs?.list?.() ?? []).filter((r) => r.kind === 'project-read').slice(0, 5);
  return html`<section class="card" id="project"><h2>Add a project from a link</h2>
<p>Finished a project, a paper or a certificate? Paste its link, or describe it in a few lines. Claude writes a CV entry from it, using only what the source says. You check it before it goes in your CV.</p>
<form method="post" action="/career/do/run-start" class="stack-form">${csrfInput(ctx.csrf)}<input type="hidden" name="kind" value="project-read"><input type="hidden" name="back" value="${PATH}#project">
<label for="project-source">Link or a few lines about it</label><textarea id="project-source" name="source" rows="3" maxlength="2000" required placeholder="Paste the link, or say or type a few lines about it"></textarea>
${speakControls('project-source', { submit: html`<button type="submit" class="btn btn-primary">Write the entry</button>` })}</form>
<p class="note">Only what you paste is sent. No file is read. You see the cost estimate on the next page.</p>
${id && RUN_ID_RE.test(id) ? result(ctx, id) : ''}
${recent.length ? html`<h3>Earlier entries</h3><ul>${recent.map((r) => html`<li><a href="${PATH}?project=${r.id}#project-result">${(r.label || 'Entry').replace(/^Add to my CV · /, '')}</a> <span class="badge badge-neutral">${STATUS_WORD[r.status] ?? r.status}</span></li>`)}</ul>` : ''}
</section>`;
}
