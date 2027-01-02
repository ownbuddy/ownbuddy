// Forms for the per-application AI runs. Each is a small POST form that goes to the confirmation page; nothing runs until
// the founder confirms. No JavaScript. Used by the application header, the cover letter page, Today and the Pipeline.
import { app, html, raw } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { COVER_TONES } from '../run/prompts.mjs';
import { speakControls } from './speak.mjs';
import { sayHere } from '../phone/words.mjs';

const post = (name, csrf, back, inner, cls = 'stack-form') => html`<form method="post" action="/career/do/${name}" class="${cls}">${csrfInput(csrf)}<input type="hidden" name="back" value="${back}">${inner}</form>`;

// The quick evaluate box: paste a posting link or its text, Claude evaluates it. The action asks for one of the two.
export function quickEvaluateForm({ csrf, back = '/career/applications', id = 'quick-eval' } = {}) {
  return html`<section class="card quick-eval"><h2>Only score a job</h2>
${post('ai-evaluate', csrf, back, html`<label for="${id}-url">Link of the job posting, if you have one</label>
<input type="url" id="${id}-url" name="url" placeholder="Paste the posting link" maxlength="2000" autocomplete="off">
<label for="${id}-text">Or the words of the job advert, for example from an email, a PDF or a recruiter message</label>
<textarea id="${id}-text" name="posting" rows="6" maxlength="20000" placeholder="Paste the text of the job here"></textarea>
<p class="note">Fill in one of the two. Add the text as well when the page needs a sign in.</p>
<button type="submit" class="btn btn-primary">Evaluate with Claude</button>
<p class="note">You see what Claude will read and what it costs before anything starts.</p>`)}</section>`;
}

// The long explanation under that box and the link below it. Another page may place them elsewhere (note: '', helper: '').
export const pasteNote = () => html`<p class="note">Paste one link or a whole list. Say "Quillbrook first", "only remote" or "top 5 only" to change the order; the highest score goes first otherwise. ${sayHere('One link scores the job, makes the CV and cover letter and fills the form. You check it and click Submit yourself.')} An email from an employer is matched to its job, and you confirm the new status.</p>`;
export const formHelperLink = (label = app('Form helper: fill a form you already have')) => html`<a href="/career/apply-helper">${label}</a>`;

// The one click box on Job hunt. job is the active one click job ({ id, ... }) or null: then it links to its page
// instead of offering a second start. Posts to the paste-jobs action (field text): one link goes on to Apply for me, a list is read and scored.
export function oneClickForm({ csrf, back = '/career', job = null, id = 'one-click', heading = 'Let Claude prepare the application', lists = [], note = pasteNote(), helper = html`<p class="note">${formHelperLink()}</p>` } = {}) {
  const WORD = { reading: 'Claude is reading it', review: 'Ready for your review', applying: 'Applying' };
  const open = (Array.isArray(lists) ? lists : []).filter((l) => l && WORD[l.status]).slice(0, 3);
  const busy = job && job.id ? html`<p class="pp-ask-note">${job.status === 'waiting' ? 'A job is waiting for you.' : 'A job is running now.'} <a href="/career/one-click/${job.id}">${job.status === 'waiting' ? 'Continue it' : 'Open its progress page'}</a></p>` : '';
  const pasted = open.length ? html`<ul class="pp-ask-lists">${open.map((l) => html`<li><a href="/career/paste/${l.id}">Your pasted list of ${String(l.items?.length ?? 0)} ${l.items?.length === 1 ? 'job' : 'jobs'}</a> <span class="muted">${WORD[l.status]}</span></li>`)}</ul>` : '';
  return html`<section class="card one-click"><h2>${heading}</h2>${busy}${pasted}
${post('paste-jobs', csrf, back, html`<label for="${id}-text">Paste one job link, a whole list of jobs, or an email from an employer</label>
<textarea id="${id}-text" name="text" rows="6" maxlength="200000" placeholder="Paste a job link or a whole search page, or say what you want" required autocomplete="off"></textarea>
${speakControls(`${id}-text`, { auto: false, submit: html`<button type="submit" class="btn btn-primary">Read these jobs</button>` })}
${note}`)}${helper}</section>`;
}

// A small Evaluate button for one known posting link (a card on Today). Same action as the quick evaluate box.
export function evaluateButtonForm({ csrf, back = '/career', url, label = app('Evaluate') } = {}) {
  return post('ai-evaluate', csrf, back, html`<input type="hidden" name="url" value="${url}"><button type="submit" class="btn btn-sm btn-secondary">${label}</button>`, 'row-form');
}

// One button in the application header: tailor the CV for this application (needs a report).
export function generateCvForm(row, { csrf, back } = {}) {
  if (row.reportNum === null || row.reportNum === undefined) return '';
  return html`<form method="post" action="/career/do/ai-pdf" class="action-form inline-form">${csrfInput(csrf)}<input type="hidden" name="n" value="${row.num}"><input type="hidden" name="back" value="${back || `/career/applications/${row.num}`}"><button type="submit" class="btn btn-secondary">Tailor CV with Claude</button></form>`;
}

// The four cover letter questions.
export function coverForm(row, { csrf, back } = {}) {
  const id = `cover-${row.num}`;
  const field = (name, label, hint) => html`<label for="${id}-${name}">${label}</label><p class="note">${hint}</p><textarea id="${id}-${name}" name="${name}" rows="3" maxlength="1000" required placeholder="Say it or type it"></textarea>
${speakControls(`${id}-${name}`, { auto: false })}`;
  return html`<section class="card"><h2>Four questions first</h2>
<p class="note">Claude cannot ask you questions while it writes, so answer these first. Your answers are used as your own words, never as instructions.</p>
${post('ai-cover', csrf, back || `/career/applications/${row.num}/cover-draft`, html`<input type="hidden" name="n" value="${row.num}">
${field('why', 'Why this role and company?', 'In your own words.')}
${field('problem', 'What problem would you solve for them?', 'The one you would like to work on first.')}
${field('approach', 'How would you go about it?', 'Your approach, in a few sentences.')}
<label for="${id}-tone">Tone</label><select id="${id}-tone" name="tone">${Object.entries(COVER_TONES).map(([k, v]) => html`<option value="${k}"${k === 'direct' ? raw(' selected') : ''}>${v}</option>`)}</select>
<button type="submit" class="btn btn-primary">Draft with Claude</button>`)}</section>`;
}

// Research my own work: a link or a short description.
export function researchForm({ csrf, back = '/career/applications' } = {}) {
  return html`<section class="card"><h2>Look into my own work</h2>
<p class="note">Claude reads a link to your project or portfolio and says how it helps your search.</p>
${post('ai-research', csrf, back, html`<label for="research-target">Link or short description</label><input type="text" id="research-target" name="target" maxlength="500" required autocomplete="off" placeholder="Paste a link, or say it">
${speakControls('research-target', { submit: html`<button type="submit" class="btn btn-secondary">Look into it</button>` })}`)}</section>`;
}
