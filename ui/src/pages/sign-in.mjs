// /sign-in: what the one Claude sign in is doing. The page refreshes itself; loading it never starts anything.
// /sign-in/codex: the same for Codex, "page not found" while Codex is not in the registry. It asks for no password and no code.
// A first sign in to Codex starts on /sign-in/codex/set-up (codex-set-up.mjs), not here.
import { html, raw } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { BUSY } from '../run/signin.mjs';
import { canRetry, codexSignInButton, signInButton } from './sign-in-box.mjs';
import { NO_ANSWER, OFFLINE } from './settings-ai.mjs';
import { codexState, savedChoice } from '../data/codex-state.mjs';
import { retryParts } from './named-ai.mjs';

const ENDED = {
  idle: 'Press the button. Your browser opens, and you sign in there.',
  failed: 'The sign in did not work. Please try again.',
  cancelled: 'You stopped the sign in.',
  timeout: 'The sign in took too long and was stopped. If no browser window opened, check that this computer has a web browser, then try again.',
  'needs-code': 'Claude could not finish the sign in by itself, because no browser window could be opened from here. Check that this computer has a web browser, then try again.',
  missing: 'Claude Code is not installed on this computer. Open Getting ready first.',
};

const post = (ctx, action, label, cls, runId = '', field = '') => html`<form method="post" action="/career/do/${action}" class="row-form">${csrfInput(ctx.csrf)}${field}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const refresh = raw('<meta http-equiv="refresh" content="3">');
const done = html`<a class="btn btn-secondary" href="/getting-ready">Back to Getting ready</a>`;

const OPEN = { codex: ['Codex', '/sign-in/codex'], copilot: ['Copilot', '/sign-in/copilot'] };
function otherOpen(ai) {
  const [name, href] = OPEN[ai] ?? ['Claude', '/sign-in'];
  return html`<section class="card" role="status"><p>A sign in to ${name} is open.</p><a class="btn btn-secondary" href="${href}">Finish the sign in</a></section>`;
}

function body(ctx) {
  let s = ctx.signIn?.get() ?? { phase: 'idle', runId: '' };
  if (s.ai) { // the state is Codex's or Copilot's
    if (BUSY.includes(s.phase)) return otherOpen(s.ai);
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
  const retry = canRetry(old) ? retryParts(ctx, old) : null;
  return html`<section class="card" role="status"><p>You are signed in to Claude.</p>${retry ? html`<p>${old.label || 'Your task'} did not finish before.</p>${post(ctx, 'signin-retry', 'Try again', 'btn-primary', old.id, retry.field)}${retry.note}` : done}</section>`;
}

export async function render(ctx) {
  return { title: 'Sign in to Claude', body: html`${pageHeader({ title: 'Sign in to Claude' })}${body(ctx)}` };
}

// Ownbuddy has its own Codex folder, so the command for Terminal names it. The person's own Codex is not touched. There is no
// command to sign in there: a sign in is only made in a new empty folder (../run/codex-home.mjs), never in the one runs can write.
const LOGOUT = html`<p class="note">Ownbuddy has no sign out button. To sign out of Codex in Ownbuddy, run this in Terminal. Your own Codex stays signed in.</p><p><code>CODEX_HOME="$HOME/Library/Application Support/Ownbuddy/codex" codex logout</code></p>`;
const CODEX_ENDED = {
  failed: 'The sign in did not work. Nothing was changed, and Claude works as before.',
  'api-key': 'Codex is signed in with an API key, so each answer would cost money. Ownbuddy does not use that. Sign in with your ChatGPT account.',
  cancelled: 'You stopped the sign in.',
  timeout: 'The sign in took too long and was stopped. If no browser window opened, check that this computer has a web browser, then try again.',
  missing: 'Codex is not installed on this computer.',
  unsigned: 'This Codex is not signed by OpenAI, or was changed, so Ownbuddy did not start it.',
};
const toSettings = (label, cls = 'btn-secondary', href = '/settings#ai') => html`<a class="btn ${cls}" href="${href}">${label}</a>`;

// After a sign in that worked: what the test showed, and what to do next.
function codexSignedIn(ctx, s) {
  const check = s.checkId ? ctx.runs?.get(s.checkId) : null;
  if (check && (check.status === 'queued' || check.status === 'running')) return html`${refresh}<section class="card" role="status"><p>You signed in. Checking that Codex answers.</p></section>`;
  const { state } = codexState(ctx);
  const old = s.runId ? ctx.runs?.get(s.runId) : null;
  const retry = canRetry(old) ? retryParts(ctx, old) : null;
  const again = retry ? html`<p>${old.label || 'Your task'} did not finish before.</p>${post(ctx, 'signin-retry', 'Try again', 'btn-primary', old.id, retry.field)}${retry.note}` : '';
  let said;
  if (state === 'ready') {
    const set = savedChoice(ctx.dataDir).set;
    said = html`<div class="notice notice-success"><p>You are signed in, and Codex answered the test.</p></div><p>${set ? 'Your choice of AI is unchanged.' : 'Claude still does all your tasks. Choose now what Codex should do.'}</p>${again}<div class="ai-acts">${toSettings('Choose what Codex does', again ? 'btn-secondary' : 'btn-primary')}${toSettings('Later', 'btn-quiet', '/settings')}</div>`;
  } else {
    said = html`<div class="notice notice-danger"><p>${state === 'no-answer' ? NO_ANSWER : state === 'offline' ? OFFLINE : 'You are signed in, but the test of Codex did not pass. Settings says why.'}</p></div>${again}<div class="ai-acts">${toSettings('Open Settings')}</div>`;
  }
  return html`<section class="card" role="status">${said}${LOGOUT}</section>`;
}

function codexBody(ctx) {
  let s = ctx.signIn.get();
  if (s.ai !== 'codex') { // the state is Claude's or Copilot's
    if (BUSY.includes(s.phase)) return otherOpen(s.ai);
    s = { phase: 'idle', runId: '' };
  }
  if (BUSY.includes(s.phase)) {
    return html`${refresh}<section class="card" role="status"><p>Finish the sign in in the browser window that just opened.</p><p class="note">This page checks by itself. If no window opened, press Cancel and try again.</p>${post(ctx, 'codex-signin-cancel', 'Cancel', 'btn-secondary')}</section>`;
  }
  if (s.phase === 'done') return codexSignedIn(ctx, s);
  if (s.phase === 'idle') return html`<section class="card"><p>Read what is good to know first. The sign in starts from there.</p><a class="btn btn-primary" href="/sign-in/codex/set-up">Good to know first</a></section>`;
  const tryAgain = s.phase === 'missing' || s.phase === 'unsigned' ? '' : post(ctx, 'codex-signin-start', 'Try again', 'btn-primary', s.runId);
  return html`<section class="card" role="status"><div class="notice notice-danger"><p>${CODEX_ENDED[s.phase] ?? CODEX_ENDED.failed}</p></div><div class="ai-acts">${tryAgain}${toSettings('Back to Settings', 'btn-quiet')}</div></section>`;
}

export async function renderCodex(ctx) {
  return { title: 'Sign in to Codex', body: html`${pageHeader({ title: 'Sign in to Codex' })}${codexBody(ctx)}` };
}
