// /sign-in: what the one Claude sign in is doing. The page refreshes itself; loading it never starts anything.
import { html, raw } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { BUSY } from '../run/signin.mjs';
import { canRetry, signInButton } from './sign-in-box.mjs';

const ENDED = {
  idle: 'Press the button. Your browser opens, and you sign in there.',
  failed: 'The sign in did not work. Please try again.',
  cancelled: 'You stopped the sign in.',
  timeout: 'The sign in took too long and was stopped. If no browser window opened, check that this computer has a web browser, then try again.',
  'needs-code': 'Claude could not finish the sign in by itself, because no browser window could be opened from here. Check that this computer has a web browser, then try again.',
  missing: 'Claude Code is not installed on this computer. Open Getting ready first.',
};

const post = (ctx, action, label, cls, runId = '') => html`<form method="post" action="/career/do/${action}" class="row-form">${csrfInput(ctx.csrf)}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const refresh = raw('<meta http-equiv="refresh" content="3">');
const done = html`<a class="btn btn-secondary" href="/getting-ready">Back to Getting ready</a>`;

function body(ctx) {
  const s = ctx.signIn?.get() ?? { phase: 'idle', runId: '' };
  if (BUSY.includes(s.phase)) {
    return html`${refresh}<section class="card" role="status"><p>Finish the sign in in the browser window that just opened.</p><p class="note">This page checks by itself. If no browser window opened, press Cancel and try again.</p>${post(ctx, 'signin-cancel', 'Cancel', 'btn-secondary')}</section>`;
  }
  if (s.phase !== 'done') return html`<section class="card" role="status"><p>${ENDED[s.phase] ?? ENDED.failed}</p>${s.phase === 'missing' ? done : signInButton(ctx, s.runId)}</section>`;
  const check = s.checkId ? ctx.runs?.get(s.checkId) : null;
  if (check && (check.status === 'queued' || check.status === 'running')) return html`${refresh}<section class="card" role="status"><p>You signed in. Checking that Claude answers.</p></section>`;
  if (check && check.status !== 'done') return html`<section class="card" role="status"><p>You signed in, but Claude did not answer the test. Try the check again on Getting ready.</p>${done}</section>`;
  const old = s.runId ? ctx.runs?.get(s.runId) : null;
  const again = canRetry(old);
  return html`<section class="card" role="status"><p>You are signed in to Claude.</p>${again ? html`<p>${old.label || 'Your task'} did not finish before.</p>${post(ctx, 'signin-retry', 'Try again', 'btn-primary', old.id)}` : done}</section>`;
}

export async function render(ctx) {
  return { title: 'Sign in to Claude', body: html`${pageHeader({ title: 'Sign in to Claude' })}${body(ctx)}` };
}
