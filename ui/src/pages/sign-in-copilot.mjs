// /sign-in/copilot: what a Copilot sign in is doing, "page not found" while Copilot is not in the registry. It asks for no
// password and no code. A first sign in starts on /sign-in/copilot/set-up (copilot-set-up.mjs), not here.
// While the sign in waits, GitHub's checked address is a link that the person presses. It is drawn only for a browser on
// this Mac, and the page is never kept by the browser (no-store, as every page).
import { html, raw } from '../html.mjs';
import { pageHeader } from '../components.mjs';
import { csrfInput } from '../http.mjs';
import { BUSY } from '../run/signin.mjs';
import { canRetry } from './sign-in-box.mjs';
import { retryParts } from './named-ai.mjs';
import { copilotState } from '../data/copilot-state.mjs';
import { savedChoice } from '../data/codex-state.mjs';
import { NO_SPACE, NOT_EXCLUDED } from '../run/providers/copilot-words.mjs';
import { AT_LIMIT, NO_ANSWER, NO_LOCK, OFFLINE, signOutPart, TOO_NEW, tooOld, UNSIGNED } from './settings-copilot.mjs';

const refresh = raw('<meta http-equiv="refresh" content="3">');
const post = (ctx, action, label, cls, runId = '', field = '') => html`<form method="post" action="/career/do/${action}" class="row-form">${csrfInput(ctx.csrf)}${field}${runId ? html`<input type="hidden" name="runId" value="${runId}">` : ''}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const toSettings = (label, cls = 'btn-secondary', href = '/settings#ai') => html`<a class="btn ${cls}" href="${href}">${label}</a>`;
const ENDED = {
  failed: 'The sign in did not work. Nothing was changed, and Claude works as before.',
  cancelled: 'You stopped the sign in.',
  timeout: 'The sign in took too long and was stopped. If no browser window opened, check that this computer has a web browser, then try again.',
  missing: 'Copilot is not installed on this computer.',
  unsigned: UNSIGNED,
  old: tooOld,
  new: TOO_NEW,
  'no-lock': NO_LOCK,
  space: NO_SPACE,
  backup: NOT_EXCLUDED,
};
const CANNOT_HELP = ['missing', 'unsigned', 'old', 'new', 'no-lock']; // trying again would end the same way
const TEST_SAID = { 'no-answer': NO_ANSWER, limit: AT_LIMIT, offline: OFFLINE };

// After a sign in that worked: what the test showed, and what to do next.
function signedIn(ctx, s) {
  const check = s.checkId ? ctx.runs?.get(s.checkId) : null;
  if (check && (check.status === 'queued' || check.status === 'running')) return html`${refresh}<section class="card" role="status"><p>You signed in. Checking that Copilot answers.</p></section>`;
  const { state, signedIn: kept } = copilotState(ctx);
  const old = s.runId ? ctx.runs?.get(s.runId) : null;
  const retry = canRetry(old) ? retryParts(ctx, old) : null;
  const again = retry ? html`<p>${old.label || 'Your task'} did not finish before.</p>${post(ctx, 'signin-retry', 'Try again', 'btn-primary', old.id, retry.field)}${retry.note}` : '';
  let said;
  if (state === 'ready') {
    const set = savedChoice(ctx.dataDir).set;
    said = html`<div class="notice notice-success"><p>You are signed in, and Copilot answered the test.</p></div><p>${set ? 'Your choice of AI is unchanged.' : 'Claude still does all your tasks. Choose now what Copilot should do.'}</p>${again}<div class="ai-acts">${toSettings('Choose what Copilot does', again ? 'btn-secondary' : 'btn-primary')}${toSettings('Later', 'btn-quiet', '/settings')}</div>`;
  } else {
    said = html`<div class="notice notice-danger"><p>${TEST_SAID[state] ?? 'You are signed in, but the test of Copilot did not pass. Settings says why.'}</p></div>${again}<div class="ai-acts">${toSettings('Open Settings')}</div>`;
  }
  return html`<section class="card" role="status">${said}${kept ? signOutPart(ctx) : ''}</section>`;
}

function waiting(ctx, s) {
  if (s.phase === 'confirming') return html`${refresh}<section class="card" role="status"><p>You signed in. Checking that Copilot answers.</p></section>`;
  const address = ctx.signIn.copilotAddress();
  let inner = html`<p>Ownbuddy is getting GitHub’s page ready.</p><p class="note">This page checks by itself.</p>`;
  if (address) {
    inner = ctx.local
      ? html`<p>Open GitHub’s page, and sign in there. Then come back to this page.</p><p><a class="btn btn-primary" href="${address}" target="_blank" rel="noreferrer noopener">Open GitHub to sign in</a></p><p class="note">This page checks by itself. It works only on this Mac. If it does not work, press Cancel and try again.</p>`
      : html`<p>A sign in to Copilot is open. It can only be finished in a browser on this Mac.</p>`;
  }
  return html`${refresh}<section class="card" role="status">${inner}${post(ctx, 'copilot-signin-cancel', 'Cancel', 'btn-secondary')}</section>`;
}

function body(ctx) {
  let s = ctx.signIn.get();
  if (s.ai !== 'copilot') { // the state is another AI's
    if (BUSY.includes(s.phase)) return html`<section class="card" role="status"><p>A sign in to ${s.ai === 'codex' ? 'Codex' : 'Claude'} is open.</p><a class="btn btn-secondary" href="${s.ai === 'codex' ? '/sign-in/codex' : '/sign-in'}">Finish the sign in</a></section>`;
    s = { phase: 'idle', runId: '' };
  }
  if (BUSY.includes(s.phase)) return waiting(ctx, s);
  if (s.phase === 'done') return signedIn(ctx, s);
  if (s.phase === 'idle') return html`<section class="card"><p>Read what is good to know first. The sign in starts from there.</p><a class="btn btn-primary" href="/sign-in/copilot/set-up">Good to know first</a></section>`;
  const tryAgain = CANNOT_HELP.includes(s.phase) ? '' : post(ctx, 'copilot-signin-start', 'Try again', 'btn-primary', s.runId);
  const why = ENDED[s.phase] ?? ENDED.failed;
  return html`<section class="card" role="status"><div class="notice notice-danger"><div>${typeof why === 'string' ? html`<p>${why}</p>` : why}</div></div><div class="ai-acts">${tryAgain}${toSettings('Back to Settings', 'btn-quiet')}</div></section>`;
}

export async function render(ctx) {
  return { title: 'Sign in to Copilot', body: html`${pageHeader({ title: 'Sign in to Copilot' })}${body(ctx)}` };
}
