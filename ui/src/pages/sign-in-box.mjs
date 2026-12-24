// The Sign in to Claude button, and the box a failed run shows when Claude is not signed in.
import { html } from '../html.mjs';
import { csrfInput } from '../http.mjs';
import { runErrorHint } from '../run/stream.mjs';
import { BUSY } from '../run/signin.mjs';
import { SET_UP_KINDS } from '../run/run-kinds/set-up.mjs'; // not the index: run kinds import pages

export const NOT_SIGNED_IN = 'Claude is not signed in. Press Sign in to Claude, then try again.';
export const isSignedOut = (error) => runErrorHint({ status: 'failed', error })?.kind === 'auth';

// Try again after a sign in: only a run that failed for want of it, and never one that needs its own confirm page.
export const canRetry = (run) => run?.status === 'failed' && runErrorHint(run)?.kind === 'auth' && !SET_UP_KINDS.some((k) => k.name === run.kind);

// runId (optional): the failed run the sign in page offers to start again.
// While a sign in is already open, a link to its page (with Cancel) instead of a second button.
export const signInButton = (ctx, runId = '', cls = 'btn-primary') => BUSY.includes(ctx.signIn?.get()?.phase) ? html`<a class="btn ${cls}" href="/sign-in">Finish the sign in</a>` : html`<form method="post" action="/career/do/signin-start" class="row-form">${csrfInput(ctx.csrf)}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">Sign in to Claude</button></form>`;

// The box for a run that failed for want of a sign in; for any other run, what the page shows otherwise.
export function signInBox(ctx, run, otherwise = '') {
  if (runErrorHint(run)?.kind !== 'auth') return otherwise;
  return html`<div class="notice notice-danger" role="alert"><div><p>${NOT_SIGNED_IN}</p>${signInButton(ctx, run.id)}</div></div>`;
}
