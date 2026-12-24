// Apply for me (route /career/one-click): the box that starts a job, and the jobs so far, so a stopped or waiting one
// is easy to find again. Read only: starting and every later step go through the actions of the progress page.
import { app, html, name, badge } from '../html.mjs';
import { careerPage } from '../shell.mjs';
import { pageHeader, emptyState, notice } from '../components.mjs';
import { oneClickForm } from './career-ai-forms.mjs';

const PATH = '/career/one-click';
const SHOWN = 20;
const WORDS = {
  running: ['Running', 'neutral', 'Open'], waiting: ['Waiting for you', 'warn', 'Continue'], stopped: ['Stopped', 'bad', 'Open and try again'],
  filled: ['Form filled, you submit', 'warn', 'Continue'], skipped: ['Skipped', 'neutral', 'Open'], done: ['Applied', 'good', 'Open'],
};
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max).trim() : '');
const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

function row(job) {
  const [word, kind, label] = WORDS[job.status] ?? ['Unknown', 'neutral', 'Open'];
  const company = str(job.company) || host(job.employerUrl || job.url) || 'Job without a name';
  const meta = [str(job.createdAt, 10), typeof job.score === 'number' ? `Score ${job.score.toFixed(1)} out of 5` : ''].filter(Boolean).join(' · ');
  return html`<li class="list-row"><div class="row-main"><p class="row-title"><a href="${PATH}/${job.id}">${name(company)}</a> <span class="muted">${name(str(job.title))}</span> ${badge(word, kind)}</p>${meta ? html`<p class="row-meta">${meta}</p>` : ''}</div><div class="row-actions"><a class="btn btn-sm btn-secondary" href="${PATH}/${job.id}" aria-label="${label}: ${company}">${label}</a></div></li>`;
}

export function render(ctx) {
  let jobs = [];
  let active = null;
  let failed = typeof ctx.oneClick?.list !== 'function';
  try { if (!failed) { jobs = ctx.oneClick.list(); active = ctx.oneClick.active(); } } catch { failed = true; }
  return careerPage(PATH, {
    title: app('Apply for me'),
    header: pageHeader({ title: app('Apply for me') }),
    body: html`${oneClickForm({ csrf: ctx.csrf, back: PATH, job: active, lists: (() => { try { return ctx.paste?.run?.list?.() ?? []; } catch { return []; } })(), heading: !active ? 'Start a new job' : active.status === 'waiting' ? 'Waiting for you' : 'Running now' })}
<section class="section"><h2>Jobs so far</h2>${failed ? notice('The list of jobs could not be read right now.')
    : jobs.length === 0 ? emptyState({ title: 'No jobs yet', text: 'Paste a job link above to start the first one.' })
      : html`<ul class="list-card">${jobs.slice(0, SHOWN).map(row)}</ul>${jobs.length > SHOWN ? html`<p class="note">The newest ${SHOWN} of ${jobs.length} are shown.</p>` : ''}`}</section>`,
  });
}
