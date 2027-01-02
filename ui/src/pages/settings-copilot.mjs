// The Copilot row of the AI card on the Settings page, and the sentences the sign in pages share with it.
import { html, raw, badge } from '../html.mjs';
import { csrfInput } from '../http.mjs';

export const UNTRIED = 'Not yet tried with a real GitHub Copilot account.';
export const NO_ANSWER = 'You are signed in, but Copilot did not answer the test. Your account may not be allowed to use Copilot in Terminal.';
export const AT_LIMIT = 'Copilot says you have reached a limit. Try again later, or look at your plan on github.com.';
export const OFFLINE = 'Copilot could not reach the internet. Check the connection, then test again.';
export const NO_LOCK = 'Ownbuddy cannot make sure that Copilot sees only the text for its task on this computer. So Copilot stays off. Claude works as before.';
export const UNSIGNED = 'This Copilot is not signed by GitHub, or was changed, so Ownbuddy did not start it.';
export const TOO_NEW = 'This Copilot is newer than Ownbuddy has tested, so it stays off for now. Update Ownbuddy, or use Claude.';
export const STORED = '~/Library/Application Support/Ownbuddy/copilot/config.json';

const post = (ctx, action, label, cls) => html`<form method="post" action="/career/do/${action}" class="row-form">${csrfInput(ctx.csrf)}<button type="submit" class="btn ${cls}">${label}</button></form>`;
const link = (href, label, cls = 'btn-secondary') => html`<a class="btn ${cls}" href="${href}">${label}</a>`;
const acts = (...buttons) => html`<div class="ai-acts">${buttons}</div>`;
const command = (text) => html`<p><code>${text}</code></p>`;
const test = (ctx, label, cls = 'btn-secondary') => post(ctx, 'copilot-check', label, cls);
const bad = (inner) => html`<div class="notice notice-danger" role="status"><div>${inner}</div></div>`;
const failed = (words) => bad(html`<p>${words}</p><p>Claude works as before.</p>`);
const again = link('/settings#ai', 'Check again');
export const tooOld = html`<p>This Copilot is too old for Ownbuddy. Open Terminal and run:</p>${command('npm install -g @github/copilot@latest')}<p>If you installed it with Homebrew:</p>${command('brew upgrade --cask copilot-cli')}`;

// The sign out button, with what it does and does not do.
export const signOutPart = (ctx) => html`<p class="note">Signing out here deletes the sign in file from Ownbuddy’s folder on this Mac. Copilot tasks that are running or waiting are stopped. Signing out here does not withdraw the permission at GitHub. To do that, on github.com open Settings, Applications, Authorized OAuth Apps, GitHub Copilot CLI, and press Revoke. That may sign out your own Copilot too.</p>${post(ctx, 'copilot-sign-out', 'Sign out of Copilot in Ownbuddy', 'btn-quiet')}`;

const HOW = html`<details class="fold"><summary>How to get it</summary><ol>
<li>Ownbuddy needs the GitHub Copilot program for Terminal. Terminal is the app on your Mac where you type commands. This is not the Copilot that comes with Windows or Microsoft 365.</li>
<li>Open Terminal: press Command and Space together, type Terminal and press Return. Paste this line and press Return: <code>npm install -g @github/copilot</code></li>
<li>npm comes with Node.js, which Ownbuddy needs too, so it should be there already. If Terminal answers “command not found”, install Node.js from nodejs.org, open a new Terminal window and paste the line again.</li>
<li>Or, if you use Homebrew, a tool that installs programs on a Mac: <code>brew install --cask copilot-cli</code></li>
<li>When it has finished, come back here and press Check again.</li></ol>
<p class="note">Ownbuddy was tried with Copilot 1.0.128, installed with npm, without a GitHub account.</p></details>`;

const SET_UP = '/sign-in/copilot/set-up';
// state -> [badge word, badge kind, what stands under the row]
const STATES = {
  testing: () => ['Testing', 'neutral', html`${raw('<meta http-equiv="refresh" content="3">')}<p role="status">Ownbuddy is testing Copilot. This page checks by itself.</p>`],
  signing: () => ['Signing in', 'neutral', html`<p>A sign in is open. Finish it in your browser.</p>${acts(link('/sign-in/copilot', 'Finish the sign in', 'btn-primary'))}`],
  missing: () => ['Not installed', 'neutral', html`${HOW}${acts(again)}`],
  start: (ctx, s) => ['Not set up', 'neutral', html`${s.last === 'signed-out' ? html`<p>Copilot is not signed in for Ownbuddy.</p>` : ''}${acts(link(SET_UP, 'Set up Copilot'))}`],
  untested: (ctx) => ['Not tested', 'neutral', html`<p>You are signed in. Test Copilot once before you choose it. The test uses a little of your plan.</p>${acts(test(ctx, 'Test Copilot'))}`],
  ready: (ctx) => ['Signed in', 'good', acts(test(ctx, 'Test Copilot'))],
  'no-answer': (ctx) => ['No answer', 'bad', html`${failed(NO_ANSWER)}${acts(test(ctx, 'Test again'), link(SET_UP, 'Sign in with another account', 'btn-quiet'))}`],
  limit: (ctx) => ['Limit reached', 'bad', html`${failed(AT_LIMIT)}${acts(test(ctx, 'Test again'))}`],
  offline: (ctx) => ['No internet', 'bad', html`${failed(OFFLINE)}${acts(test(ctx, 'Test again'))}`],
  stopped: (ctx) => ['Stopped', 'bad', html`${bad(html`<p><strong>Ownbuddy stopped Copilot.</strong></p><p>Copilot tried to use a tool, and it may only answer from the text. Its answer was thrown away, and nothing was changed.</p>`)}${acts(test(ctx, 'Test again'))}`],
  old: () => ['Too old', 'bad', html`${tooOld}${acts(again)}`],
  new: (ctx) => ['Too new', 'bad', html`<p>${TOO_NEW}</p>${acts(link('#updates', 'Check for an Ownbuddy update'), link('/settings#ai', 'Check again', 'btn-quiet'))}`],
  'no-lock': (ctx) => ['Off', 'bad', html`<p>${NO_LOCK}</p>${acts(test(ctx, 'Check again'))}`],
  refused: (ctx, s) => ['Off', 'bad', html`<p>${s.detail}</p>${acts(test(ctx, 'Check again'))}`],
};

const row = (label, kind, line, more) => html`<li class="mod-row ai-row"><div class="mod-text"><strong>GitHub Copilot</strong> ${badge('Beta', 'warn')} ${badge(label, kind)}<p class="note">${line}</p>${more}</div></li>`;

export function copilotRow(ctx, s) {
  const [label, kind, more] = STATES[s.state](ctx, s);
  const out = s.signedIn && !['testing', 'signing'].includes(s.state) ? html`<details class="fold"><summary>Sign out</summary>${signOutPart(ctx)}</details>` : '';
  return row(label, kind, `An AI from GitHub, which is part of Microsoft. GitHub has a free plan with limited use. ${UNTRIED}`, html`${more}${out}`);
}

// Off a Mac, where Copilot is not in the registry: the row alone, with nothing to press.
export const macOnlyRow = () => row('Mac only', 'neutral', 'An AI from GitHub, which is part of Microsoft. Ownbuddy can use it only on a Mac for now.', '');
