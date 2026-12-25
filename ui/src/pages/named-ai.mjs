// The AI a page named when it was drawn goes with its form (the field "named-ai"), and nothing is sent when the task
// would now get another one. A form without the field named Claude, so pages with Claude alone stay as they are.
import { aiWords, aiOfRun, betaBadge } from '../ai-words.mjs';
import { html, badge } from '../html.mjs';
import { csrfInput, CSRF_FIELD } from '../http.mjs';
import { pageHeader } from '../components.mjs';

export const NAMED = 'named-ai';
export const aiField = (a) => (a.id === 'claude' ? '' : html`<input type="hidden" name="${NAMED}" value="${a.id}">`);

export class AiChanged extends Error {
  constructor(id, fields, { back, file }) { super('The AI for this task changed.'); Object.assign(this, { id, fields, back, file }); }
}

const idNow = (runs, kind, params, from) => { const r = runs?.check?.(kind, params, from); return r?.ai && !r.error ? r.ai.id : ''; };
// An AI without words of its own is named ''.
export const namedOther = (runs, fields, kind, params, from) => { const now = idNow(runs, kind, params, from); return !!now && (fields.get(NAMED) ?? 'claude') !== aiWords(now).id; };

// Before a task is started from a form. back: the page the form stands on. file: a file came with it, which is not kept.
export function checkNamed(runs, fields, kind, params, { from, back, file = false } = {}) {
  if (namedOther(runs, fields, kind, params, from)) throw new AiChanged(idNow(runs, kind, params, from), fields, { back, file });
}

const WORDS = ['text', 'question', 'answer', 'goal'];
const hidden = (name, value) => html`<input type="hidden" name="${name}" value="${value}">`;

// The page instead: the typed words kept, the AI it would be now, and a button that sends them to it.
export function changedPage(csrf, action, { id, fields, back, file }) {
  const a = aiWords(id);
  const rest = [...fields].filter(([k]) => k !== CSRF_FIELD && k !== NAMED);
  const typed = (k, v) => WORDS.includes(k) && String(v).trim() && !(k === 'text' && rest.some(([n]) => n === 'person'));
  const words = rest.map(([k, v]) => (typed(k, v) ? html`<label>Your words <textarea name="${k}" rows="4">${v}</textarea></label>` : hidden(k, v)));
  const send = !file && html`<button type="submit" class="btn btn-primary">Send to ${a.name}</button>`;
  return { title: 'The AI changed', body: html`${pageHeader({ title: 'The AI changed' })}<section class="card"><div class="notice notice-info" role="status"><div><p><strong>This task now goes to ${a.name}.</strong>${betaBadge(a)} Nothing was sent.</p><p>With ${a.name}, what you send goes to ${a.receiver}.${file ? ' The file was not kept. Pick it again.' : ''}</p></div></div>
<form method="post" action="${action}" class="stack-form">${csrfInput(csrf)}${aiField(a)}${words}<div class="row-actions">${send || ''}<a class="btn ${file ? 'btn-primary' : 'btn-quiet'}" href="${back}">${file ? 'Pick the file again' : 'Do not send'}</a></div></form></section>` };
}

// Try again: the AI it will really use goes with the button, and is said when it is not the one that failed.
export function retryParts(ctx, run) {
  const r = ctx?.runs?.check?.(run.kind, run.params, { after: run.id });
  if (!r?.ai || r.error) return { field: '', note: '' };
  const a = aiWords(r.ai.id);
  return { field: aiField(a), note: a === aiOfRun(run) ? '' : html`<p class="note">Try again now uses ${a.name}${a.beta ? html` ${badge('Beta', 'warn')}` : ''}. What it sends goes to ${a.receiver}.</p>` };
}
