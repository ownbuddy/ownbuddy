// The task card: one Claude task in plain words, the same on /tasks and on each tab.
// Every action is a real POST form, so the card works without JavaScript.
import { appLine } from '../look/words.mjs';
import { titleOf, HELPER_PAGES } from '../data/asks.mjs';
import { oneLine } from '../text.mjs';
import { plainFiles } from '../data/plain-files.mjs';
import { signInButton, codexSignInButton, copilotSignInButton, copilotSignedOut } from './sign-in-box.mjs';
import { html, details } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { reportHref } from '../page-type.mjs';
import { labelOf } from '../shell.mjs';
import { stateOf, tabOf } from '../tasks/tasks.mjs';
import { retryParts } from './named-ai.mjs';
import { API_KEY, SIGNED_OUT } from '../run/providers/codex.mjs';
import { here, taskName } from '../phone/words.mjs';

export const STATE_WORDS = Object.freeze({
  waiting: ['Waiting', 'tag-neutral'], working: ['Working', 'tag-info'], 'needs-you': ['Needs you', 'tag-warning'],
  done: ['Done', 'tag-success'], failed: ['Failed', 'tag-danger'], stopped: ['Stopped', 'tag-neutral'],
});

export function timeUsed(run, now = new Date()) {
  if (!run?.startedAt) return '';
  const ms = new Date(run.endedAt || now).getTime() - new Date(run.startedAt).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
}

const postBtn = (ctx, action, id, label, cls, goal, field = '') => html`<form method="post" action="/tasks/${action}/${id}">${csrfInput(ctx.csrf)}${field}<button type="submit" class="btn btn-sm ${cls}" aria-label="${label}: ${goal}">${label}</button></form>`;

const topicOf = (run) => (/^[a-z0-9][a-z0-9-]{0,60}$/.test(String(run.params?.topic ?? '')) ? run.params.topic : '');
const RESULT_HREF = {
  'setup-claude': () => '/getting-ready', backup: () => '/settings/backups', restore: () => '/restore', 'reminder-draft': (r) => `/tasks/confirm/${r.id}`, 'interview-draft': (r) => `/tasks/confirm/${r.id}`, 'people-ask': (r) => `/people/ask/${r.id}`, 'expense-ask': (r) => `/expenses/ask/${r.id}`, 'learn-ask': (r) => `/learn/ask/${r.id}`,
  assistant: (r) => (/^[\w-]{1,64}$/.test(String(r.params?.chatId ?? '')) ? `/career/assistant/${r.params.chatId}` : `/career/runs/${r.id}`), 'letter-read': (r) => `/letters/review/${r.id}`, 'ollama-check': () => '/settings/ollama', 'pitch-research': (r) => `/career/pitch?research=${r.id}`, 'pitch-write': (r) => `/career/pitch?pitch=${r.id}`, 'project-read': (r) => `/career/skills?project=${r.id}#project-result`, 'training-check': (r) => `/career/skills?training=${r.id}#training-result`, 'company-ideas': (r) => `/career/scan?tab=companies&run=${r.id}`, 'search-advice': (r) => `/career/analytics?view=advice&run=${r.id}`, 'profile-update': (r) => `/career/settings?profileRun=${r.id}#profile-claude`, 'letter-ask': (r) => `/letters/answer/${r.id}`,
  'notes-ask': (r) => (topicOf(r) ? `/notes/${topicOf(r)}/answer/${r.id}` : '/notes'), 'notes-sum': (r) => (topicOf(r) ? `/notes/${topicOf(r)}/summary/${r.id}` : '/notes'),
  ...Object.fromEntries(Object.entries(HELPER_PAGES).map(([page, kind]) => [kind, (r) => (/^\d{1,6}$/.test(String(r.params?.n ?? '')) ? `/career/applications/${Number(r.params.n)}/${page}/${r.id}` : '/career/applications')])),
};
export const resultHref = (run) => (RESULT_HREF[run.kind] ?? ((r) => `/career/runs/${r.id}`))(run);
export const reviewHref = (run) => (['reminder-draft', 'interview-draft', 'people-ask', 'expense-ask', 'learn-ask', 'letter-read', 'notes-sum', ...Object.values(HELPER_PAGES)].includes(run.kind) ? resultHref(run) : `/career/runs/${run.id}`);

// taskCard(run, ctx): ctx = { csrf, decisions, steps: ['...'], hint: { text } | null, now }.
export function taskCard(run, ctx = {}) {
  const state = stateOf(run, ctx.decisions);
  const byHand = state === 'done' && run.status !== 'done';
  const [word, tagCls] = byHand ? ['Done by hand', STATE_WORDS.done[1]] : STATE_WORDS[state];
  const goal = oneLine(appLine(plainFiles(taskName(run, titleOf(run)))));
  const tab = tabOf(run);
  const steps = (ctx.steps ?? []).filter(Boolean).slice(-3).map(oneLine);
  const used = timeUsed(run, ctx.now);
  let actions = '';
  let meta = '';
  const again = state === 'failed' || state === 'stopped' || state === 'done' ? retryParts(ctx, run) : { field: '', note: '' };
  const codexOut = run.ai === 'codex' && (run.error === SIGNED_OUT || run.error === API_KEY);
  // Copilot's sentences are its own: a hint about Claude is never shown for it, nor Claude's sign in button.
  const copilot = run.ai === 'copilot';
  const hint = copilot && ctx.hint?.kind !== 'interrupted' ? null : ctx.hint;
  // While files are put back every other press is refused: the one Stop is on its own page.
  if (run.kind === 'restore' && (state === 'waiting' || state === 'working')) actions = html`<a class="btn btn-sm btn-secondary" href="/restore">Open to stop</a>`;
  else if (state === 'waiting') { meta = `Number ${run.position || 1} in line`; actions = postBtn(ctx, 'cancel', run.id, 'Cancel', 'btn-quiet', goal); }
  else if (state === 'working') actions = postBtn(ctx, 'cancel', run.id, 'Stop', 'btn-secondary', goal);
  else if (state === 'needs-you') actions = html`<a class="btn btn-sm btn-primary" href="${reviewHref(run)}">Review</a>${postBtn(ctx, 'skip', run.id, 'Skip', 'btn-quiet', goal)}`;
  else if (state === 'done') actions = html`<a class="btn btn-sm btn-secondary" href="${resultHref(run)}">Open result</a>`;
  else if (state === 'failed') {
    meta = here(hint?.text || appLine(plainFiles(run.error || 'Something went wrong.')));
    actions = html`${copilotSignedOut(run) ? copilotSignInButton(ctx, run.id, 'btn-sm btn-primary') : hint?.kind === 'auth' ? signInButton(ctx, run.id, 'btn-sm btn-primary') : codexOut ? codexSignInButton(ctx, run.id, 'btn-sm btn-primary') : ''}${postBtn(ctx, 'retry', run.id, 'Try again', 'btn-primary', goal, again.field)}${run.kind === 'letter-read' ? html`<a class="btn btn-sm btn-secondary" href="/letters/new">Add by hand</a>` : ''}<a class="btn btn-sm btn-quiet" href="${reportHref(ctx.page ?? '/tasks')}">Report a problem</a>`;
  }
  else actions = postBtn(ctx, 'retry', run.id, 'Run again', 'btn-secondary', goal, again.field);
  return html`<article class="card task-card mod-${tab}" data-state="${state}">
<div class="card-head"><h3 class="task-goal private">${goal}</h3><span class="tag ${tagCls}">${word}</span></div>
<p class="row-meta"><span class="tag task-tab">${labelOf(tab)}</span>${used ? html` · Time used: ${used}` : ''}</p>
${run.message && state !== 'failed' && !byHand ? html`<p class="task-message">${oneLine(appLine(run.message))}</p>` : ''}
${steps.length ? html`<ol class="task-steps">${steps.map((s) => html`<li>${s}</li>`)}</ol>` : ''}
${meta ? html`<p class="row-meta">${oneLine(meta)}</p>` : ''}
<div class="row-actions">${actions}</div>${state === 'done' ? '' : again.note}
${details('Details', html`<p class="row-meta">Started: ${run.startedAt || 'not yet'}. Task id: ${run.id}.</p>`)}
</article>`;
}
