// Small pieces shared by the pages of a pasted job list (paste.mjs and the views it draws): the score ring and its word,
// a small post form, the gradient header and the four step journey bar. No inline styles: every size or colour is a class.
import { html, icon } from '../html.mjs';
import { csrfInput } from '../http.mjs';

export const PAGE = (id) => `/career/paste/${id}`;
export const score1 = (v) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.max(0, Math.min(5, Number(v))) : null);

// The word that always goes with a score, so colour is never the only signal.
export const wordOf = (v) => (v >= 4.4 ? 'Strong' : v >= 4.0 ? 'Good' : v >= 3.0 ? 'Close' : 'Low');
export const bandOf = (v) => (v >= 4.0 ? 'hi' : v >= 3.0 ? 'mid' : 'lo');

// ring(value, { big, label, say }): a ring filled to value out of 5 (class ring-sNN, NN = tenths) with the word under it.
export function ring(value, { big = false, label = '', say = 'Score' } = {}) {
  const v = score1(value);
  if (v === null) return '';
  const t = v.toFixed(1);
  const step = String(Math.round(v * 10)).padStart(2, '0');
  return html`<div class="rate${big ? ' big' : ''}"><div class="ring ring-${bandOf(v)} ring-s${step}" role="img" aria-label="${say} ${t} out of 5"><b>${t}</b></div><small>${label || wordOf(v)}</small></div>`;
}

// A sub score bar width, in steps of 5 percent (class bw-NN).
export const barStep = (v) => String(Math.round(((score1(v) ?? 0) / 5) * 20) * 5);

export function postForm(action, csrf, inner, cls = 'pp-form') {
  return html`<form method="post" action="/career/do/${action}" class="${cls}">${csrfInput(csrf)}${inner}</form>`;
}
export const hid = (k, v) => html`<input type="hidden" name="${k}" value="${v}">`;

const STEPS = [['Paste', 'Give Claude your list.'], ['Read', 'Claude reads and scores each job.'], ['Review and raise scores', 'You check the matches and answer a few questions.'], ['Apply', 'Claude prepares each application. You press Submit.']];
const STATE = { done: ['Done', '\u2713'], work: ['Working', ''], need: ['Needs you', '!'], wait: ['Waiting', ''] };

// states: four of done | work | need | wait. Across on wide screens, top to bottom on phones (the CSS decides).
export function journey(states) {
  return html`<section class="card pp-steps" aria-label="Progress"><ol class="stepper">${STEPS.map(([n, s], i) => {
    const k = states[i];
    const [word, mark] = STATE[k];
    return html`<li class="st-${k}"${k === 'need' || k === 'work' ? html` aria-current="step"` : ''}><span class="st-ic" aria-hidden="true">${k === 'wait' ? String(i + 1) : k === 'work' ? html`<i></i>` : mark}</span><span class="st-name">${n}</span><span class="st-sent">${s}</span><span class="st-word">${word}</span></li>`;
  })}</ol></section>`;
}

// hero({ title, line, chips, tasks }): the gradient header with the breadcrumb, the Tasks pill, the one line status and chips.
export function hero({ title, line, chips = [], tasks = 0 }) {
  const n = Math.max(0, Number(tasks) || 0);
  return html`<header class="pp-hero"><div class="pp-top"><nav class="pp-crumb" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">&rsaquo;</span> <a href="/career">Job hunt</a></nav>
<a class="pp-tasks" href="/tasks">${icon('runs')} ${n ? `Tasks: ${n} need attention` : 'Tasks'}</a></div>
<h1>${title}</h1><p class="pp-line">${line}</p>${chips.length ? html`<ul class="pp-chips">${chips.map((c) => html`<li>${c}</li>`)}</ul>` : ''}</header>`;
}
