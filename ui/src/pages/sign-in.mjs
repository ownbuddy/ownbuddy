// /sign-in: what the one Claude sign in is doing. The page refreshes itself; loading it never starts anything.
// /sign-in/codex: the same for Codex, "not found" while Codex is not in the registry. It asks for no password and no code.
import { html, raw } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { BUSY } from '../run/signin.mjs';
import { canRetry, codexSignInButton, signInButton } from './sign-in-box.mjs';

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
  let s = ctx.signIn?.get() ?? { phase: 'idle', runId: '' };
  if (s.ai) { // the state is Codex's
    if (BUSY.includes(s.phase)) return html`<section class="card" role="status"><p>A sign in to Codex is open.</p><a class="btn btn-secondary" href="/sign-in/codex">Finish the sign in</a></section>`;
    s = { phase: 'idle', runId: '' };
  }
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

// Ownbuddy has its own Codex folder, so the command for Terminal names it. The person's own Codex is not touched. There is no
// command to sign in there: a sign in is only made in a new empty folder (../run/codex-home.mjs), never in the one runs can write.
const LOGOUT = html`<p class="note">Ownbuddy has no sign out button. To sign out of Codex in Ownbuddy, run this in Terminal. Your own Codex stays signed in.</p><p><code>CODEX_HOME="$HOME/Library/Application Support/Ownbuddy/codex" codex logout</code></p>`;
const CODEX_ENDED = {
  idle: 'Press the button. Your browser opens, and you sign in there with your ChatGPT account.',
  failed: 'The sign in did not work. Please try again.',
  'api-key': 'Codex is signed in with an API key, so each answer would cost money. Ownbuddy does not use that. Sign in with your ChatGPT account.',
  cancelled: 'You stopped the sign in.',
  timeout: 'The sign in took too long and was stopped. If no browser window opened, check that this computer has a web browser, then try again.',
  missing: 'Codex is not installed on this computer.',
  unsigned: 'This Codex is not signed by OpenAI, or was changed, so Ownbuddy did not start it.',
};

function codexBody(ctx) {
  let s = ctx.signIn.get();
  if (!s.ai) { // the state is Claude's
    if (BUSY.includes(s.phase)) return html`<section class="card" role="status"><p>A sign in to Claude is open.</p><a class="btn btn-secondary" href="/sign-in">Finish the sign in</a></section>`;
    s = { phase: 'idle', runId: '' };
  }
  if (BUSY.includes(s.phase)) {
    return html`${refresh}<section class="card" role="status"><p>Finish the sign in in the browser window that just opened.</p><p class="note">This page checks by itself. If no browser window opened, press Cancel and try again.</p>${post(ctx, 'codex-signin-cancel', 'Cancel', 'btn-secondary')}</section>`;
  }
  if (s.phase === 'done') {
    const old = s.runId ? ctx.runs?.get(s.runId) : null;
    return html`<section class="card" role="status"><p>You are signed in to Codex.</p>${canRetry(old) ? html`<p>${old.label || 'Your task'} did not finish before.</p>${post(ctx, 'signin-retry', 'Try again', 'btn-primary', old.id)}` : ''}${LOGOUT}</section>`;
  }
  return html`<section class="card" role="status"><p>${CODEX_ENDED[s.phase] ?? CODEX_ENDED.failed}</p>${s.phase === 'missing' || s.phase === 'unsigned' ? '' : codexSignInButton(ctx, s.runId)}</section>`;
}

export async function renderCodex(ctx) {
  if (!ctx.signIn?.hasCodex) return { status: 404, title: 'Not found', body: html`<h1>Not found</h1>` };
  return { title: 'Sign in to Codex', body: html`${pageHeader({ title: 'Sign in to Codex' })}${codexBody(ctx)}` };
}
