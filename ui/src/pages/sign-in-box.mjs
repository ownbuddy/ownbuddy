// The Sign in to Claude button, and the box a failed run shows when Claude is not signed in. The same for a run of Codex.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { runErrorHint } from '../run/stream.mjs';
import { BUSY } from '../run/signin.mjs';
import { API_KEY, SIGNED_OUT } from '../run/providers/codex.mjs';
import { SET_UP_KINDS } from '../run/run-kinds/set-up.mjs'; // not the index: run kinds import pages

export const NOT_SIGNED_IN = 'Claude is not signed in. Press Sign in to Claude, then try again.';
export const isSignedOut = (error) => runErrorHint({ status: 'failed', error })?.kind === 'auth';

export const CODEX_NOT_SIGNED_IN = 'Codex is not signed in with your ChatGPT account. Press Sign in to Codex, then try again.';
const codexSignedOut = (run) => run?.status === 'failed' && (run.error === SIGNED_OUT || run.error === API_KEY);

// Try again after a sign in: only a run that failed for want of it, and never one that needs its own confirm page.
export const canRetry = (run) => run?.status === 'failed' && (run.ai === 'codex' ? codexSignedOut(run) : runErrorHint(run)?.kind === 'auth') && !SET_UP_KINDS.some((k) => k.name === run.kind);

// runId (optional): the failed run the sign in page offers to start again.
// While a sign in is already open, a link to its page (with Cancel) instead of a second button.
export const signInButton = (ctx, runId = '', cls = 'btn-primary') => BUSY.includes(ctx.signIn?.get()?.phase) ? html`<a class="btn ${cls}" href="/sign-in">Finish the sign in</a>` : html`<form method="post" action="/career/do/signin-start" class="row-form">${csrfInput(ctx.csrf)}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">Sign in to Claude</button></form>`;

export function codexSignInButton(ctx, runId = '', cls = 'btn-primary') {
  const s = ctx.signIn?.get();
  if (BUSY.includes(s?.phase)) return html`<a class="btn ${cls}" href="${s.ai === 'codex' ? '/sign-in/codex' : '/sign-in'}">Finish the sign in</a>`;
  return html`<form method="post" action="/career/do/codex-signin-start" class="row-form">${csrfInput(ctx.csrf)}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">Sign in to Codex</button></form>`;
}

// The box for a run that failed for want of a sign in; for any other run, what the page shows otherwise.
export function signInBox(ctx, run, otherwise = '') {
  if (run?.ai === 'codex') return codexSignedOut(run) ? html`<div class="notice notice-danger" role="alert"><div><p>${CODEX_NOT_SIGNED_IN}</p>${codexSignInButton(ctx, run.id)}</div></div>` : otherwise;
  if (run?.ai === 'ollama' || runErrorHint(run)?.kind !== 'auth') return otherwise; // Ollama has no sign in
  return html`<div class="notice notice-danger" role="alert"><div><p>${NOT_SIGNED_IN}</p>${signInButton(ctx, run.id)}</div></div>`;
}
