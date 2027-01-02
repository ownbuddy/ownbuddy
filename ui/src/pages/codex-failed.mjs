// When Codex, Copilot or Ollama cannot go on: the box of a run that was not signed in, was stopped or got no answer, and the page
// for a photo or PDF they cannot read. "Use Claude this time" is the only way another AI ever gets the task, and it is a press of its own.
import { signInBox, codexSignInButton, copilotSignInButton, copilotSignedOut } from './sign-in-box.mjs';
import { API_KEY, BLOCKED, SIGNED_OUT } from '../run/providers/codex.mjs';
import * as COPILOT from '../run/providers/copilot-words.mjs';
import { areaOf } from '../run/ai-choice.mjs';
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { pageHeader, notice } from '../components.mjs';
import { retryParts } from './named-ai.mjs';
import { aiWords } from '../ai-words.mjs';
import { here, sayHere } from '../phone/words.mjs';

// A run whose task Claude may take over: one of Codex, Copilot or Ollama that failed, outside Job hunt.
export const claudeMayTake = (run) => ['codex', 'copilot', 'ollama'].includes(run?.ai) && run.status === 'failed' && !['career', undefined].includes(areaOf(run.kind, run.params));

const press = (ctx, action, label, cls = 'btn-secondary', fields = {}, field = '') => html`<form method="post" action="${action}" class="row-form">${csrfInput(ctx.csrf)}${field}${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const useClaude = (ctx, run) => press(ctx, `/tasks/claude/${run.id}`, 'Use Claude this time');

// In place of signInBox on the result pages. retry: the page has no Try again of its own; noAgain: nor one anywhere below.
export function failedBox(ctx, run, otherwise = '', { retry = false, noAgain = false } = {}) {
  const signedOut = run?.error === SIGNED_OUT || run?.error === API_KEY;
  if (run?.ai === 'ollama' && claudeMayTake(run)) return ollamaBox(ctx, run, { retry, noAgain });
  if (run?.ai === 'copilot' && claudeMayTake(run)) return copilotBox(ctx, run, { retry, noAgain });
  if (!claudeMayTake(run) || !(signedOut || run.error === BLOCKED)) return signInBox(ctx, run, otherwise);
  if (signedOut) {
    return html`<div class="notice notice-danger" role="alert"><div><p><strong>${sayHere('Codex needs you to sign in again.')}</strong></p><p>${run.error === API_KEY ? here(API_KEY) : 'This was not sent. Its text is kept here.'}</p>
<div class="row-actions">${codexSignInButton(ctx, run.id)}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.${retry || noAgain ? '' : here(' After you sign in, you can press Try again.')}</p></div></div>`;
  }
  const again = retry ? retryParts(ctx, run) : { field: '', note: '' };
  return html`<div class="notice notice-danger" role="alert"><div><p><strong>Ownbuddy stopped Codex.</strong></p><p>Codex tried to use a tool, and it may only answer from the text. Its answer was thrown away, and nothing was changed.</p>
<div class="row-actions">${retry ? press(ctx, `/tasks/retry/${run.id}`, 'Try again', 'btn-primary', { stay: '1' }, again.field) : ''}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.</p>${again.note}</div></div>`;
}

// Ollama says itself what is wrong, in plain words. Where Settings can put it right, the way there comes first.
const IN_SETTINGS = /^(No Ollama model is chosen|The model "|Ollama needs an update)/;
function ollamaBox(ctx, run, { retry, noAgain }) {
  const again = retry ? retryParts(ctx, run) : { field: '', note: '' };
  return html`<div class="notice notice-danger" role="alert"><div><p><strong>Ollama could not do this.</strong></p><p>${here(run.error)}</p>
<div class="row-actions">${IN_SETTINGS.test(run.error) ? html`<a class="btn btn-primary" href="/settings/ollama">Set up Ollama</a>` : ''}${retry ? press(ctx, `/tasks/retry/${run.id}`, 'Try again', 'btn-secondary', { stay: '1' }, again.field) : ''}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.${retry || noAgain ? '' : ' You can also press Try again.'}</p>${again.note}</div></div>`;
}

// Every Copilot failure offers Claude. The sentence is Ownbuddy's own: the adapter never passes on what Copilot wrote.
function copilotBox(ctx, run, { retry, noAgain }) {
  const signedOut = copilotSignedOut(run);
  const again = retry && !signedOut ? retryParts(ctx, run) : { field: '', note: '' };
  const title = signedOut ? 'Copilot needs you to sign in again.' : run.error === COPILOT.STOPPED ? 'Ownbuddy stopped Copilot.' : 'Copilot could not do this.';
  const first = signedOut ? copilotSignInButton(ctx, run.id) : retry ? press(ctx, `/tasks/retry/${run.id}`, 'Try again', 'btn-primary', { stay: '1' }, again.field) : '';
  const then = retry || noAgain ? '' : signedOut ? here(' After you sign in, you can press Try again.') : ' You can also press Try again.';
  return html`<div class="notice notice-danger" role="alert"><div><p><strong>${here(title)}</strong></p><p>${run.error === COPILOT.SIGNED_OUT ? 'This was not sent. Its text is kept here.' : signedOut ? 'GitHub did not accept the sign in. Its text is kept here.' : here(run.error)}</p>
<div class="row-actions">${first}${useClaude(ctx, run)}</div><p class="note">With Claude, the text goes to Anthropic.${then}</p>${again.note}</div></div>`;
}

// Above an Ask box that also takes files: what the chosen AI cannot read, and what works. why: the refusal of an upload, or ''.
export const filesNote = (ai, why) => (why && ai.beta ? `Photos and PDFs need Claude. Text that you paste or type works with ${{ codex: 'Codex', copilot: 'Copilot', ollama: 'Ollama' }[ai.id]}.` : why);

// The AI that would refuse this upload because it cannot read it, as its words, or null.
export const cannotRead = (runs, kind, params) => { const r = runs.check?.(kind, params); return ['codex', 'copilot', 'ollama'].includes(r?.ai?.id) && r.error ? aiWords(r.ai.id) : null; };

// The page instead of an upload: nothing was kept. action: where the two buttons lead, with the typed words.
export function cannotPage(ctx, { title, action, fields, ai }) {
  return { title, body: html`${pageHeader({ title })}<section class="card">${notice(html`<strong>${ai.name} cannot read photos or PDFs.</strong> Nothing was uploaded or sent.`, 'info')}
<div class="row-actions">${press(ctx, action, html`Paste the text for ${ai.name}`, 'btn-primary', fields)}${press(ctx, action, 'Use Claude this time', 'btn-secondary', { ...fields, once: 'claude' })}</div>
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
