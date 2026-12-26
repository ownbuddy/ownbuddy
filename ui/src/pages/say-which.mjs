// "Say it in one sentence": which job is meant. Takes what matchJobs gives. The choices are links, so there is no second
// AI run and no name or sentence in an address.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader } from '../components.mjs';
import { confirmHref, youSaid } from './say-check.mjs';

const hidden = (text) => html`<span class="private">${text}</span>`;

const rows = (list, runId, keep) => html`<ul class="list-card">${list.map((j) => html`<li class="list-row"><div class="row-main"><p class="row-title">${hidden(j.company)}</p><p class="note">${hidden(`${j.role} #${j.num}`)} · ${j.status}</p></div><a class="btn btn-secondary" href="${confirmHref(runId, { ...keep, job: j.num })}">Choose<span class="visually-hidden"> ${j.company}, ${j.role}, number ${j.num}</span></a></li>`)}</ul>`;

// A form sent with GET drops the query of its address, so the choices go as hidden fields.
const allJobs = (open, runId, keep) => (open.length ? html`<form class="action-form" method="get" action="${confirmHref(runId)}">${Object.entries(keep).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<label for="alljobs">All open jobs</label><select id="alljobs" name="job" required class="private"><option value="">Choose a job</option>${open.map((j) => html`<option value="${j.num}">${j.company}, ${j.role} #${j.num}</option>`)}</select><button type="submit" class="btn btn-secondary">Use this job</button></form>` : '');

const isOpen = (job, open) => open.some((o) => o.num === job.num);

// data: { state: 'which'|'none'|'unsaid', jobs, close, open (from matchJobs), company (as heard), said, runId, csrf, back,
//   keep (the choices made so far: every way on carries them) }
export function whichPage({ state, jobs = [], close = [], open = [], company = '', said, runId, csrf, back, keep = {}, reminders = true }) {
  // Another job is being picked: the job and the interview chosen under the old one no longer count.
  const { job, change, ...kept } = keep;
  // Only closed jobs of that name is the same as no open job: they are listed with their status, and the way out is offered.
  const notFound = state === 'none' || (state === 'which' && !jobs.some((j) => isOpen(j, open)));
  const lost = notFound || state === 'unsaid';
  const title = notFound ? html`No open job called ${hidden(`“${company}”`)}` : 'Which job is it for?';
  const listed = state === 'none' ? close : jobs;
  const body = html`<div class="say-page">${pageHeader({ title, back })}${youSaid(said)}
${state === 'none' && close.length ? html`<p>Did you mean one of these?</p>` : ''}${listed.length ? rows(listed, runId, kept) : ''}
${lost ? html`${allJobs(open, runId, kept)}${reminders ? html`<p><a class="btn btn-secondary" href="${confirmHref(runId, { ...kept, as: 'reminder' })}">Save as a reminder instead</a></p>` : ''}` : ''}
<form method="post" action="/tasks/skip/${runId}">${csrfInput(csrf)}<button type="submit" class="btn btn-quiet" name="stay" value="1">Cancel</button></form></div>`;
  return { title: notFound ? 'No open job' : 'Which job is it for?', body };
}
