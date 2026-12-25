// When Codex cannot go on: the box of a run that was not signed in or was stopped, and the page for a photo or PDF it
// cannot read. "Use Claude this time" is the only way another AI ever gets the task, and it is a press of its own.
import { signInBox, codexSignInButton } from './sign-in-box.mjs';
import { API_KEY, BLOCKED, SIGNED_OUT } from '../run/providers/codex.mjs';
import { areaOf } from '../run/ai-choice.mjs';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { retryParts } from './named-ai.mjs';

// A run whose task Claude may take over: one of Codex that failed, outside Job hunt.
export const claudeMayTake = (run) => run?.ai === 'codex' && run.status === 'failed' && !['career', undefined].includes(areaOf(run.kind, run.params));

const press = (ctx, action, label, cls = 'btn-secondary', fields = {}, field = '') => html`<form method="post" action="${action}" class="row-form">${csrfInput(ctx.csrf)}${field}${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const useClaude = (ctx, run) => press(ctx, `/tasks/claude/${run.id}`, 'Use Claude this time');

// In place of signInBox on the result pages. retry: the page has no Try again of its own; noAgain: nor one anywhere below.
export function failedBox(ctx, run, otherwise = '', { retry = false, noAgain = false } = {}) {
  const signedOut = run?.error === SIGNED_OUT || run?.error === API_KEY;
  if (!claudeMayTake(run) || !(signedOut || run.error === BLOCKED)) return signInBox(ctx, run, otherwise);
  if (signedOut) {
    return html`<div class="notice notice-danger" role="alert"><div><p><strong>Codex needs you to sign in again.</strong></p><p>${run.error === API_KEY ? API_KEY : 'This was not sent. Its text is kept here.'}</p>
<div class="row-actions">${codexSignInButton(ctx, run.id)}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.${retry || noAgain ? '' : ' After you sign in, you can press Try again.'}</p></div></div>`;
  }
  const again = retry ? retryParts(ctx, run) : { field: '', note: '' };
  return html`<div class="notice notice-danger" role="alert"><div><p><strong>Ownbuddy stopped Codex.</strong></p><p>Codex tried to use a tool, and it may only answer from the text. Its answer was thrown away, and nothing was changed.</p>
<div class="row-actions">${retry ? press(ctx, `/tasks/retry/${run.id}`, 'Try again', 'btn-primary', { stay: '1' }, again.field) : ''}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.</p>${again.note}</div></div>`;
}

// Would this upload be refused because Codex cannot read it?
export const codexCannot = (runs, kind, params) => { const r = runs.check?.(kind, params); return r?.ai?.id === 'codex' && !!r.error; };

// The page instead of an upload: nothing was kept. action: where the two buttons lead, with the typed words.
export function cannotPage(ctx, { title, action, fields }) {
  return { title, body: html`${pageHeader({ title })}<section class="card">${notice(html`<strong>Codex cannot read photos or PDFs.</strong> Nothing was uploaded or sent.`, 'info')}
<div class="row-actions">${press(ctx, action, 'Paste the text for Codex', 'btn-primary', fields)}${press(ctx, action, 'Use Claude this time', 'btn-secondary', { ...fields, once: 'claude' })}</div>
<p class="note">With Claude, what is in the file goes to Anthropic.</p></section>` };
}
// The press on that page: the form again, the typed words kept. Without Claude set up, "Use Claude" leads to Getting ready.
export function pickAgain(ready, kind, f, text) {
  const once = f.get('once') === 'claude';
  if (once && !ready(kind, { text: 'x' }, { ai: 'claude' })) return '/getting-ready';
  return { again: { once, text, mode: f.get('mode') === 'owed' ? 'owed' : '' } };
}
// Above a form in its "Claude this time" state.
export const onceNote = html`${notice('Pick the photo or file again. This one time, what you send goes to Claude, and so to Anthropic.', 'info')}<input type="hidden" name="once" value="claude">`;
